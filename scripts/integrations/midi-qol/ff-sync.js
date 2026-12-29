import { MOD } from "../../core/constants.js";
import { FF_GM_TYPES, FF_PLAYER_TYPES, FF_SETTING_KEYS, ALL_BSR_FF_TYPES, getAutoFastForwardGM, getAutoFastForwardPlayer, setAutoFastForward, setAutoFastForwardPlayer } from "../../core/policy/fast-forward-policy.js";
import { L } from "../../core/i18n.js";
import { isDesignatedSettingsWriter, mayWriteWorldSettings, onSettingChange } from "../../core/settings/setting-events.js";
import { settingsMaintained } from "../../core/settings/setting-maintenance.js";
import { dbgInfo, dbgWarn } from "../../debug/logger.js";
import { bsrToMidiArray, midiToBsrSet } from "./ff-api.js";
import { MIDI_ID, MIDI_CONFIG_KEY, isMidiActive, isOwnWrite, notifyGm, writeTracked } from "./midi-common.js";
const INITIAL_SYNC_DELAY_MS = 600;
const SYNC_DEBOUNCE_MS = 800;
const SYNC_LOCK_TIMEOUT_MS = 1000;
const GM_SETTING_ID = Object.fromEntries(FF_GM_TYPES.map(t => [t.key, `${MOD}.${t.settingKey}`]));
const PLAYER_SETTING_ID = Object.fromEntries(FF_PLAYER_TYPES.map(t => [t.key, `${MOD}.${t.settingKey}`]));
let _ffSyncing = false;
let _ffInitDone = false;
// Changes that arrive while a pass holds the lock are replayed after release instead of being dropped.
let _pendingBsrToMidi = false;
let _pendingMidiToBsr = false;
// One debounce timer per direction, so a MidiQOL change cannot replace a scheduled BSR → MidiQOL pass.
let _bsrToMidiTimeout = null;
let _midiToBsrTimeout = null;
const bsrToMidiOutstanding = () => _pendingBsrToMidi || _bsrToMidiTimeout !== null;
function releaseSyncLock() {
    setTimeout(() => {
        _ffSyncing = false;
        // BSR settings are authoritative, so a pending BSR → MidiQOL pass is replayed first.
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
function arraysEqual(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b))
        return false;
    if (a.length !== b.length)
        return false;
    const s1 = [...a].sort();
    const s2 = [...b].sort();
    return s1.every((v, i) => v === s2[i]);
}
/**
 * Push the BSR fast-forward arrays to MidiQOL. Resolves to true when a changed configuration was stored.
 * game.settings.get returns the cached object, so a client that may not store the configuration must not edit it at all.
 */
async function pushFastForwardToMidi() {
    if (!mayWriteWorldSettings())
        return false;
    let cfgSettings;
    try {
        cfgSettings = game.settings.get(MIDI_ID, "ConfigSettings");
    }
    catch {
        return false;
    }
    const wantGm = bsrToMidiArray(getAutoFastForwardGM());
    const wantPlayer = bsrToMidiArray(getAutoFastForwardPlayer());
    const previous = { gmAutoFastForward: cfgSettings.gmAutoFastForward, autoFastForward: cfgSettings.autoFastForward };
    const gmChanged = !arraysEqual(Array.isArray(previous.gmAutoFastForward) ? previous.gmAutoFastForward : [], wantGm);
    const playerChanged = !arraysEqual(Array.isArray(previous.autoFastForward) ? previous.autoFastForward : [], wantPlayer);
    if (!gmChanged && !playerChanged)
        return false;
    if (gmChanged)
        cfgSettings.gmAutoFastForward = wantGm;
    if (playerChanged)
        cfgSettings.autoFastForward = wantPlayer;
    try {
        await writeTracked(MIDI_CONFIG_KEY, () => game.settings.set(MIDI_ID, "ConfigSettings", cfgSettings));
        return true;
    }
    catch (e) {
        // The write failed: put the cached object back so it matches the stored value and a retry sees the difference again.
        Object.assign(cfgSettings, previous);
        throw e;
    }
}
// ---- Initial: BSR ist Source of Truth ----
async function syncFastForwardInitial() {
    if (!isMidiActive() || !isDesignatedSettingsWriter()) {
        _ffInitDone = true;
        return;
    }
    try {
        _ffSyncing = true;
        if (await pushFastForwardToMidi()) {
            dbgInfo("ff-sync | initial sync: BSR → MidiQOL complete");
            notifyGm(L("BSR.MidiSync.Notification.FFInitSync"));
        }
    }
    catch (e) {
        dbgWarn("ff-sync | initial sync failed:", e);
    }
    finally {
        // The first comparison is done. MidiQOL changes during the following lock window are recorded and replayed
        // like any other change instead of being ignored until the lock is released.
        _ffInitDone = true;
        releaseSyncLock();
    }
}
// ---- BSR → MidiQOL ----
async function syncBSRToMidi() {
    if (!isMidiActive())
        return;
    if (_ffSyncing) {
        _pendingBsrToMidi = true;
        return;
    }
    try {
        _ffSyncing = true;
        if (await pushFastForwardToMidi()) {
            dbgInfo("ff-sync | synced fast-forward to MidiQOL");
            notifyGm(L("BSR.MidiSync.Notification.FFSyncedTo"));
        }
    }
    catch (e) {
        dbgWarn("ff-sync | BSR → MidiQOL sync failed:", e);
    }
    finally {
        releaseSyncLock();
    }
}
// ---- MidiQOL → BSR ----
async function syncMidiToBSR() {
    if (!isMidiActive())
        return;
    // A scheduled BSR → MidiQOL pass rewrites both arrays from the authoritative BSR settings anyway.
    if (bsrToMidiOutstanding())
        return;
    if (_ffSyncing) {
        _pendingMidiToBsr = true;
        return;
    }
    try {
        _ffSyncing = true;
        let cfgSettings;
        try {
            cfgSettings = game.settings.get(MIDI_ID, "ConfigSettings");
        }
        catch {
            return;
        }
        const wantGM = midiToBsrSet(Array.isArray(cfgSettings.gmAutoFastForward) ? cfgSettings.gmAutoFastForward : []);
        const wantPlayer = midiToBsrSet(Array.isArray(cfgSettings.autoFastForward) ? cfgSettings.autoFastForward : []);
        if (mayWriteWorldSettings()) {
            let anyChanged = false;
            const currentGM = getAutoFastForwardGM();
            const currentPlayer = getAutoFastForwardPlayer();
            for (const t of ALL_BSR_FF_TYPES) {
                if (wantGM.has(t) !== currentGM.includes(t)) {
                    await writeTracked(GM_SETTING_ID[t], () => setAutoFastForward(t, wantGM.has(t)));
                    anyChanged = true;
                }
            }
            for (const t of ALL_BSR_FF_TYPES) {
                if (wantPlayer.has(t) !== currentPlayer.includes(t)) {
                    await writeTracked(PLAYER_SETTING_ID[t], () => setAutoFastForwardPlayer(t, wantPlayer.has(t)));
                    anyChanged = true;
                }
            }
            if (anyChanged) {
                dbgInfo("ff-sync | synced fast-forward from MidiQOL");
                notifyGm(L("BSR.MidiSync.Notification.FFSyncedFrom"));
            }
        }
    }
    catch (e) {
        dbgWarn("ff-sync | MidiQOL → BSR sync failed:", e);
    }
    finally {
        releaseSyncLock();
    }
}
// ---- Setting listener ----
onSettingChange((key, changedHere) => {
    // The client that made the change syncs it, so exactly one client writes.
    if (!changedHere || isOwnWrite(key))
        return;
    if (key.startsWith(`${MOD}.`)) {
        const settingName = key.slice(MOD.length + 1);
        if (FF_SETTING_KEYS.has(settingName)) {
            if (!isMidiActive())
                return;
            // The BSR change wins over a MidiQOL change that is still waiting in its own debounce window.
            if (_midiToBsrTimeout) {
                clearTimeout(_midiToBsrTimeout);
                _midiToBsrTimeout = null;
            }
            if (_bsrToMidiTimeout)
                clearTimeout(_bsrToMidiTimeout);
            _bsrToMidiTimeout = setTimeout(async () => {
                _bsrToMidiTimeout = null;
                await syncBSRToMidi();
            }, SYNC_DEBOUNCE_MS);
            return;
        }
    }
    if (key === MIDI_CONFIG_KEY) {
        if (!isMidiActive() || !_ffInitDone)
            return;
        if (bsrToMidiOutstanding())
            return;
        if (_midiToBsrTimeout)
            clearTimeout(_midiToBsrTimeout);
        _midiToBsrTimeout = setTimeout(async () => {
            _midiToBsrTimeout = null;
            await syncMidiToBSR();
        }, SYNC_DEBOUNCE_MS);
    }
});
Hooks.once("ready", async () => {
    // The first sync reads BSR settings, so it waits until this world's setting documents have been repaired.
    await settingsMaintained;
    setTimeout(syncFastForwardInitial, INITIAL_SYNC_DELAY_MS);
});
