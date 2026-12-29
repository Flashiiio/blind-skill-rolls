import { MOD } from "../constants.js";
const FF_ROLL_TYPES = [
    ["attack", "BSR.FastForward.Settings.Attack.Name"],
    ["damage", "BSR.FastForward.Settings.Damage.Name"],
    ["abilityCheck", "BSR.FastForward.Settings.AbilityCheck.Name"],
    ["savingThrow", "BSR.FastForward.Settings.SavingThrow.Name"],
    ["skill", "BSR.FastForward.Settings.Skill.Name"],
    ["tool", "BSR.FastForward.Settings.Tool.Name"]
];
/** One switch per roll type; the GM and the player table differ only in the prefix of the setting key. */
const fastForwardTypes = (settingPrefix) => Object.freeze(FF_ROLL_TYPES.map(([key, nameKey]) => ({
    key, settingKey: settingPrefix + key.charAt(0).toUpperCase() + key.slice(1), nameKey
})));
export const FF_GM_TYPES = fastForwardTypes("ff");
export const FF_PLAYER_TYPES = fastForwardTypes("ffPlayer");
export const FF_ALL_TYPES = Object.freeze([...FF_GM_TYPES, ...FF_PLAYER_TYPES]);
const GM_TYPE_TO_SETTING = Object.fromEntries(FF_GM_TYPES.map(t => [t.key, t.settingKey]));
const PLAYER_TYPE_TO_SETTING = Object.fromEntries(FF_PLAYER_TYPES.map(t => [t.key, t.settingKey]));
export const FF_SETTING_KEYS = new Set(FF_ALL_TYPES.map(t => t.settingKey));
export const ALL_BSR_FF_TYPES = Object.freeze(Object.keys(GM_TYPE_TO_SETTING));
export const isAutoFastForward = (type) => {
    const isGM = game.user?.isGM ?? false;
    const map = isGM ? GM_TYPE_TO_SETTING : PLAYER_TYPE_TO_SETTING;
    const sk = map[type];
    if (!sk)
        return false;
    try {
        return !!game.settings.get(MOD, sk);
    }
    catch {
        return false;
    }
};
export const getAutoFastForwardGM = () => {
    const enabled = [];
    for (const t of FF_GM_TYPES) {
        try {
            if (game.settings.get(MOD, t.settingKey))
                enabled.push(t.key);
        }
        catch { /* ignore */ }
    }
    return enabled;
};
export const getAutoFastForwardPlayer = () => {
    const enabled = [];
    for (const t of FF_PLAYER_TYPES) {
        try {
            if (game.settings.get(MOD, t.settingKey))
                enabled.push(t.key);
        }
        catch { /* ignore */ }
    }
    return enabled;
};
export const setAutoFastForward = async (type, value) => {
    const sk = GM_TYPE_TO_SETTING[type];
    if (!sk)
        return;
    await game.settings.set(MOD, sk, !!value);
};
export const setAutoFastForwardPlayer = async (type, value) => {
    const sk = PLAYER_TYPE_TO_SETTING[type];
    if (!sk)
        return;
    await game.settings.set(MOD, sk, !!value);
};
