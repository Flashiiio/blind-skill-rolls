import { MOD, SKILL_IDS, skillSettingKey } from "../../core/constants.js";
import { readSkillEntry } from "../../core/policy/skill-policy.js";
import { L, LF } from "../../core/i18n.js";
import { isDesignatedSettingsWriter, mayWriteWorldSettings, onSettingChange } from "../../core/settings/setting-events.js";
import { settingsMaintained } from "../../core/settings/setting-maintenance.js";
import { dbgDebug, dbgInfo, dbgWarn } from "../../debug/logger.js";
import { MIDI_ID, MIDI_CONFIG_KEY, isMidiActive, isOwnWrite, notifyGm, writeTracked } from "./midi-common.js";
const SKILL_LIST = SKILL_IDS;
const ABILITY_LIST = ["str", "dex", "con", "int", "wis", "cha"];
const SAVE_LIST = ABILITY_LIST;
const SYNC_DEBOUNCE_MS = 800;
const SYNC_LOCK_TIMEOUT_MS = 1000;
const LEGACY_SHOW_SYNC_MESSAGES_KEY = `${MOD}.showSyncMessages`;
let _isSyncing = false;
let _initialSyncDone = false;
// Changes that arrive while a pass holds the lock are replayed after release instead of being dropped.
let _pendingBsrToMidi = false;
let _pendingMidiToBsr = false;
let _midiToBsrRetryUsed = false;
let _syncTimeout = null;
async function deleteLegacyShowSyncMessagesSetting() {
    try {
        if (!isDesignatedSettingsWriter())
            return;
        const worldSettings = game.settings.storage?.get?.("world");
        const legacy = worldSettings?.getSetting?.(LEGACY_SHOW_SYNC_MESSAGES_KEY, null);
        if (!legacy)
            return;
        await legacy.delete();
        dbgDebug("midi-sync | removed legacy BSR showSyncMessages setting");
    }
    catch (e) {
        dbgWarn("midi-sync | legacy showSyncMessages cleanup failed", e);
    }
}
const setTracked = (namespace, key, value) => writeTracked(`${namespace}.${key}`, () => game.settings.set(namespace, key, value));
const bsrToMidiOutstanding = () => _pendingBsrToMidi || _syncTimeout !== null;
function releaseSyncLock() {
    setTimeout(() => {
        _isSyncing = false;
        // BSR settings are authoritative, so a pending BSR → midi pass is replayed first.
        if (_pendingBsrToMidi) {
            _pendingBsrToMidi = false;
            void syncBSRToMidi();
        }
        else if (_pendingMidiToBsr) {
            _pendingMidiToBsr = false;
            void syncMidiToBSR();
        }
    }, SYNC_LOCK_TIMEOUT_MS);
}
async function updateMidiConfig(cfgSettings) {
    if (!isMidiActive() || !mayWriteWorldSettings())
        return false;
    try {
        await setTracked(MIDI_ID, "ConfigSettings", cfgSettings);
        return true;
    }
    catch (e) {
        dbgWarn("midi-sync | failed to update midi-qol settings:", e);
        return false;
    }
}
function sameList(current, wanted) {
    if (!Array.isArray(current) || current.length !== wanted.length)
        return false;
    const have = new Set(current);
    return wanted.every(entry => have.has(entry));
}
function buildBlindSkillList() {
    const areSkillsEnabled = (() => { try {
        return !!game.settings.get(MOD, "enabled");
    }
    catch {
        return false;
    } })();
    if (!areSkillsEnabled)
        return [];
    const list = [];
    for (const sk of SKILL_LIST) {
        if (readSkillEntry(sk, "blind"))
            list.push(sk);
    }
    return list;
}
function buildBlindCheckList() {
    const areChecksEnabled = (() => { try {
        return !!game.settings.get(MOD, "abilityChecksEnabled");
    }
    catch {
        return false;
    } })();
    if (!areChecksEnabled)
        return [];
    const list = [];
    for (const ab of ABILITY_LIST) {
        try {
            if (game.settings.get(MOD, "ability_" + ab))
                list.push(ab);
        }
        catch { /* ignore */ }
    }
    return list;
}
function buildBlindSaveList() {
    const areSavesEnabled = (() => { try {
        return !!game.settings.get(MOD, "savesEnabled");
    }
    catch {
        return false;
    } })();
    if (!areSavesEnabled)
        return [];
    const list = [];
    for (const ab of SAVE_LIST) {
        try {
            if (game.settings.get(MOD, "save_" + ab))
                list.push(ab);
        }
        catch { /* ignore */ }
    }
    return list;
}
/** Write the BSR blind lists to midi-qol. Returns the lists when the write succeeded, otherwise `null`. */
async function pushBlindListsToMidi() {
    // game.settings.get returns the cached object, so a client that may not store the lists must not edit it at all.
    if (!mayWriteWorldSettings())
        return null;
    let cfgSettings;
    try {
        cfgSettings = game.settings.get(MIDI_ID, "ConfigSettings");
    }
    catch (e) {
        dbgWarn("midi-sync | midi-qol ConfigSettings not found:", e);
        return null;
    }
    const lists = { skills: buildBlindSkillList(), checks: buildBlindCheckList(), saves: buildBlindSaveList() };
    const wantSkills = lists.skills.length === SKILL_LIST.length ? ["all"] : lists.skills;
    // No "all" for checks and saves: for that value midi-qol also rolls every tool check and every death save blind,
    // which BSR does not want (death saves follow their own mode). The single entries have the same effect otherwise.
    const wantChecks = lists.checks;
    const wantSaves = lists.saves;
    if (sameList(cfgSettings.rollSkillsBlind, wantSkills) && sameList(cfgSettings.rollChecksBlind, wantChecks)
        && sameList(cfgSettings.rollSavesBlind, wantSaves)) {
        dbgDebug("midi-sync | midi-qol blind lists already match BSR");
        return null;
    }
    const previous = { rollSkillsBlind: cfgSettings.rollSkillsBlind, rollChecksBlind: cfgSettings.rollChecksBlind, rollSavesBlind: cfgSettings.rollSavesBlind };
    cfgSettings.rollSkillsBlind = wantSkills;
    cfgSettings.rollChecksBlind = wantChecks;
    cfgSettings.rollSavesBlind = wantSaves;
    if (await updateMidiConfig(cfgSettings))
        return lists;
    // The write failed: put the cached object back so it matches the stored value and a retry sees the difference again.
    Object.assign(cfgSettings, previous);
    return null;
}
async function performInitialSync() {
    try {
        if (!isMidiActive()) {
            dbgInfo("midi-sync | midi-qol not active – sync disabled");
            return;
        }
        if (!isDesignatedSettingsWriter())
            return;
        if (_isSyncing) {
            _pendingBsrToMidi = true;
            return;
        }
        _isSyncing = true;
        try {
            const lists = await pushBlindListsToMidi();
            if (!lists)
                return;
            dbgInfo(`midi-sync | Initial sync complete: ${lists.skills.length} blind skills, ${lists.checks.length} blind ability checks, ${lists.saves.length} blind saves -> midi-qol`);
            notifyGm(L("BSR.MidiSync.Notification.InitSync"));
        }
        catch (e) {
            dbgWarn("midi-sync | Initial sync error:", e);
        }
        finally {
            releaseSyncLock();
        }
    }
    finally {
        // BSR is authoritative at start-up. Only from here on is a midi-qol change mirrored back into BSR.
        _initialSyncDone = true;
    }
}
async function syncBSRToMidi() {
    if (!isMidiActive())
        return;
    if (_isSyncing) {
        _pendingBsrToMidi = true;
        return;
    }
    _isSyncing = true;
    try {
        const lists = await pushBlindListsToMidi();
        if (!lists)
            return;
        dbgInfo(`midi-sync | Synced ${lists.skills.length} blind skills, ${lists.checks.length} blind ability checks, ${lists.saves.length} blind saves to midi-qol`);
        notifyGm(LF("BSR.MidiSync.Notification.SyncedTo", { count: lists.skills.length + lists.checks.length + lists.saves.length }));
    }
    catch (e) {
        dbgWarn("midi-sync | sync error (BSR → midi):", e);
    }
    finally {
        releaseSyncLock();
    }
}
function expandMidiList(list, all) {
    const entries = Array.isArray(list) ? list : [];
    return entries.includes("all") ? [...all] : entries;
}
/**
 * Mirror one midi-qol blind list into the matching BSR settings; failed updates are collected instead of aborting the pass.
 * `published` is the list BSR currently pushes to midi-qol for this group (empty while the group is disabled).
 */
async function applyMidiList(midiList, ids, prefix, enabledKey, published, errors) {
    if (!mayWriteWorldSettings())
        return 0;
    const wanted = new Set(midiList.filter(id => ids.includes(id)));
    // midi-qol only stores blind entries. A list that still equals what BSR publishes carries no midi-qol side change,
    // so it must neither switch off a private-only group nor clear the stored entries of a disabled group.
    const listChanged = wanted.size !== published.length || published.some(id => !wanted.has(id));
    let changes = 0;
    for (const id of ids) {
        const key = prefix + id;
        const want = wanted.has(id);
        try {
            if (listChanged && game.settings.get(MOD, key) !== want) {
                await setTracked(MOD, key, want);
                changes++;
            }
            // Checked independently of the blind write: an earlier, partly failed pass may have left Blind and Private both set.
            if (want && game.settings.get(MOD, key + "_private")) {
                await setTracked(MOD, key + "_private", false);
                changes++;
            }
        }
        catch (e) {
            errors.push(e);
        }
    }
    if (!listChanged)
        return changes;
    try {
        const enabled = !!game.settings.get(MOD, enabledKey);
        // The master switch also gates Private GM entries, so an empty blind list only disables a group without any.
        const wantEnabled = wanted.size > 0 || (enabled && ids.some(id => !!game.settings.get(MOD, prefix + id + "_private")));
        if (enabled !== wantEnabled) {
            await setTracked(MOD, enabledKey, wantEnabled);
            changes++;
        }
    }
    catch (e) {
        errors.push(e);
    }
    return changes;
}
async function syncMidiToBSR() {
    if (!isMidiActive())
        return;
    // A scheduled BSR → midi pass rewrites these lists from the authoritative BSR settings anyway.
    if (bsrToMidiOutstanding())
        return;
    if (_isSyncing) {
        _pendingMidiToBsr = true;
        return;
    }
    _isSyncing = true;
    let listsHoldAll = false;
    const errors = [];
    try {
        let cfgSettings;
        try {
            cfgSettings = game.settings.get(MIDI_ID, "ConfigSettings");
        }
        catch (e) {
            dbgWarn("midi-sync | Failed to get midi-qol ConfigSettings:", e);
            return;
        }
        listsHoldAll = [cfgSettings.rollChecksBlind, cfgSettings.rollSavesBlind].some(list => Array.isArray(list) && list.includes("all"));
        const midiSkills = expandMidiList(cfgSettings.rollSkillsBlind, SKILL_LIST);
        const midiChecks = expandMidiList(cfgSettings.rollChecksBlind, ABILITY_LIST);
        const midiSaves = expandMidiList(cfgSettings.rollSavesBlind, SAVE_LIST);
        const skillChanges = await applyMidiList(midiSkills, SKILL_LIST, skillSettingKey(""), "enabled", buildBlindSkillList(), errors);
        const checkChanges = await applyMidiList(midiChecks, ABILITY_LIST, "ability_", "abilityChecksEnabled", buildBlindCheckList(), errors);
        const saveChanges = await applyMidiList(midiSaves, SAVE_LIST, "save_", "savesEnabled", buildBlindSaveList(), errors);
        if (skillChanges > 0 || checkChanges > 0 || saveChanges > 0) {
            dbgInfo(`midi-sync | Synced ${midiSkills.length} blind skills, ${midiChecks.length} blind ability checks, ${midiSaves.length} blind saves from midi-qol (${skillChanges + checkChanges + saveChanges} changed)`);
            notifyGm(LF("BSR.MidiSync.Notification.SyncedFrom", { count: midiSkills.length + midiChecks.length + midiSaves.length }));
        }
    }
    catch (e) {
        errors.push(e);
    }
    finally {
        if (errors.length > 0) {
            dbgWarn(`midi-sync | sync (midi → BSR) incomplete: ${errors.length} update(s) failed`, ...errors);
            // Retry once so BSR settings and the midi-qol lists do not stay diverged after a transient failure.
            if (!_midiToBsrRetryUsed) {
                _midiToBsrRetryUsed = true;
                _pendingMidiToBsr = true;
            }
        }
        else {
            _midiToBsrRetryUsed = false;
            // "all" set in midi-qol now stands in BSR as six entries. Write it back as such at once: left alone, it would
            // also make tool checks and death saves blind until the next BSR change or world load.
            if (listsHoldAll)
                _pendingBsrToMidi = true;
        }
        releaseSyncLock();
    }
}
/** Whether a BSR setting feeds the blind lists midi-qol gets: a group's master switch or one of its Blind GM entries. */
function feedsMidiLists(settingName) {
    if (settingName === "enabled" || settingName === "abilityChecksEnabled" || settingName === "savesEnabled")
        return true;
    if (settingName.endsWith("_private"))
        return false;
    const skillPrefix = skillSettingKey("");
    if (settingName.startsWith(skillPrefix))
        return SKILL_LIST.includes(settingName.slice(skillPrefix.length));
    if (settingName.startsWith("save_"))
        return SAVE_LIST.includes(settingName.slice("save_".length));
    if (settingName.startsWith("ability_"))
        return ABILITY_LIST.includes(settingName.slice("ability_".length));
    return false;
}
onSettingChange((key, changedHere) => {
    // The client that made the change syncs it, so exactly one client writes.
    if (!changedHere || isOwnWrite(key))
        return;
    if (key === MIDI_CONFIG_KEY) {
        if (_initialSyncDone)
            void syncMidiToBSR();
        return;
    }
    if (!key.startsWith(`${MOD}.`) || !feedsMidiLists(key.slice(MOD.length + 1)) || !isMidiActive())
        return;
    if (_syncTimeout)
        clearTimeout(_syncTimeout);
    _syncTimeout = setTimeout(async () => { _syncTimeout = null; await syncBSRToMidi(); }, SYNC_DEBOUNCE_MS);
});
Hooks.once("ready", async () => {
    await deleteLegacyShowSyncMessagesSetting();
    // The first sync reads the BSR entries, so it waits until this client has moved them to their current keys.
    await settingsMaintained;
    setTimeout(async () => { await performInitialSync(); }, 500);
});
