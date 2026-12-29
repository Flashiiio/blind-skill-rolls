import { MOD, skillSettingKey } from "../constants.js";
const sget = (k, fb = false) => {
    try {
        return !!game.settings.get(MOD, k);
    }
    catch {
        return fb;
    }
};
export const isEnabled = () => sget("enabled", false);
/**
 * Stored value of a skill entry, without the master switch. Skill entries moved from `<id>` to `skill_<id>` on
 * 2026-12-28. A GM client migrates the world when it loads; until then the value still sits under the former key,
 * and every client reads it from there so no configured Blind or Private entry is lost in between.
 */
export function readSkillEntry(skillId, mode) {
    if (typeof skillId !== "string" || !skillId)
        return false;
    const suffix = mode === "private" ? "_private" : "";
    try {
        const key = skillSettingKey(skillId) + suffix;
        const world = game.settings.storage.get("world");
        if (world && !world.getSetting(`${MOD}.${key}`)) {
            const legacyKey = `${MOD}.${skillId}${suffix}`;
            // A former key that is a registered setting today belongs to that setting, not to a skill.
            const legacy = game.settings.settings.has(legacyKey) ? undefined : world.getSetting(legacyKey);
            if (legacy)
                return legacy.value === true || legacy.value === "true";
        }
        return !!game.settings.get(MOD, key);
    }
    catch {
        return false;
    }
}
export const isSkillBlind = (skillId) => isEnabled() && readSkillEntry(skillId, "blind");
export const isSkillPrivate = (skillId) => isEnabled() && !readSkillEntry(skillId, "blind") && readSkillEntry(skillId, "private");
