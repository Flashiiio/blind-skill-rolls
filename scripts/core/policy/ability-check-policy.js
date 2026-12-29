import { MOD } from "../constants.js";
/** Ability ids dnd5e knows in this world, including optional (honor, sanity) and custom abilities. */
const configuredAbilities = () => {
    try {
        return CONFIG.DND5E?.abilities ?? {};
    }
    catch {
        return {};
    }
};
function abilityIdFromText(value) {
    if (typeof value !== "string")
        return null;
    const raw = value.trim();
    const abilities = configuredAbilities();
    if (Object.hasOwn(abilities, raw))
        return raw;
    const key = raw.toLowerCase();
    return Object.hasOwn(abilities, key) ? key : null;
}
/**
 * The ability id behind a value: an id of `CONFIG.DND5E.abilities` itself, or an object that names one in `id`,
 * `key`, `value`, `abilityId`, or `ability`. Objects are read one level deep only.
 */
export const normalizeAbilityId = (value) => {
    if (typeof value === "string")
        return abilityIdFromText(value);
    if (!value || typeof value !== "object")
        return null;
    const source = value;
    return abilityIdFromText(source.id) ?? abilityIdFromText(source.key) ?? abilityIdFromText(source.value)
        ?? abilityIdFromText(source.abilityId) ?? abilityIdFromText(source.ability);
};
export const isAbilityChecksEnabled = () => {
    try {
        return !!game.settings.get(MOD, "abilityChecksEnabled");
    }
    catch {
        return false;
    }
};
export const isAbilityCheckBlind = (abilityId) => {
    if (!isAbilityChecksEnabled())
        return false;
    const normalized = normalizeAbilityId(abilityId);
    if (!normalized)
        return false;
    try {
        return !!game.settings.get(MOD, "ability_" + normalized);
    }
    catch {
        return false;
    }
};
export const isAbilityCheckPrivate = (abilityId) => {
    if (!isAbilityChecksEnabled())
        return false;
    const normalized = normalizeAbilityId(abilityId);
    if (!normalized)
        return false;
    if (isAbilityCheckBlind(normalized))
        return false;
    try {
        return !!game.settings.get(MOD, "ability_" + normalized + "_private");
    }
    catch {
        return false;
    }
};
