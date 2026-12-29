import { MOD, skillSettingKey } from "../constants.js";
import { dbgInfo, dbgWarn } from "../../debug/logger.js";
import { isDesignatedSettingsWriter } from "./setting-events.js";
/**
 * World data repairs one GM client runs once per world load, before anything syncs settings:
 * surplus Setting documents of this module are removed, and skill entries move to their prefixed keys.
 * Creating a setting is not idempotent (two clients that both see "no document" would both create one), so only the
 * client Foundry designates among the active GMs who may change settings does the work.
 */
const modifiedTime = (setting) => Number(setting._stats?.modifiedTime ?? 0);
/**
 * Earlier versions could store a setting twice. Foundry resolves a key through the first stored document, and the
 * order of the stored documents is not stable between sessions, so the value that applied could change with a
 * reload. Of the duplicates the most recently changed document is kept (the one Foundry resolves now when they tie),
 * the others are deleted.
 */
async function removeDuplicateSettings() {
    const world = game.settings.storage.get("world");
    if (!world)
        return 0;
    const prefix = `${MOD}.`;
    let removed = 0;
    const seen = new Set();
    for (const doc of world.filter(setting => setting.key.startsWith(prefix) && !setting.user)) {
        if (seen.has(doc.key))
            continue;
        seen.add(doc.key);
        const copies = world.filter(setting => setting.key === doc.key && !setting.user);
        if (copies.length < 2)
            continue;
        const resolved = world.getSetting(doc.key);
        let kept = resolved ?? copies[0];
        for (const copy of copies)
            if (modifiedTime(copy) > modifiedTime(kept))
                kept = copy;
        if (copies.some(copy => JSON.stringify(copy.value) !== JSON.stringify(kept.value))) {
            dbgWarn(`settings | ${doc.key} was stored ${copies.length} times with different values; the most recently changed one is kept. Please check this setting.`);
        }
        for (const surplus of copies) {
            if (surplus.id === kept.id)
                continue;
            try {
                await surplus.delete();
                removed++;
            }
            catch (e) {
                dbgWarn(`settings | duplicate of ${doc.key} could not be removed`, e);
            }
        }
    }
    return removed;
}
/** Moves `<skillId>` / `<skillId>_private` to `skill_<skillId>` / `skill_<skillId>_private` and deletes the former documents. */
async function migrateSkillSettingKeys() {
    const world = game.settings.storage.get("world");
    const skills = CONFIG.DND5E?.skills;
    if (!world || !skills)
        return 0;
    let moved = 0;
    for (const skillId of Object.keys(skills)) {
        for (const suffix of ["", "_private"]) {
            const legacyKey = `${MOD}.${skillId}${suffix}`;
            // A former key that is a registered setting today belongs to that setting, not to a skill.
            if (game.settings.settings.has(legacyKey))
                continue;
            const legacy = world.getSetting(legacyKey);
            if (!legacy)
                continue;
            const key = skillSettingKey(skillId) + suffix;
            try {
                if (!world.getSetting(`${MOD}.${key}`))
                    await game.settings.set(MOD, key, legacy.value === true || legacy.value === "true");
                await legacy.delete();
                moved++;
            }
            catch (e) {
                dbgWarn(`settings | ${legacyKey} could not be moved to ${key}`, e);
            }
        }
    }
    return moved;
}
let resolveMaintained = () => { };
/** Resolves once the world data repairs of this client are done (immediately on a client that does not run them). */
export const settingsMaintained = new Promise(resolve => { resolveMaintained = resolve; });
Hooks.once("ready", async () => {
    try {
        if (!isDesignatedSettingsWriter())
            return;
        const removed = await removeDuplicateSettings();
        const moved = await migrateSkillSettingKeys();
        if (removed || moved)
            dbgInfo(`settings | removed ${removed} duplicate setting document(s), moved ${moved} skill entr${moved === 1 ? "y" : "ies"} to prefixed keys`);
    }
    catch (e) {
        dbgWarn("settings | world data maintenance failed", e);
    }
    finally {
        resolveMaintained();
    }
});
