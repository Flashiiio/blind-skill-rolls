import { MOD } from "../constants.js";
import { normalizeAbilityId } from "./ability-check-policy.js";
export const isSavesEnabled = () => {
    try {
        return !!game.settings.get(MOD, "savesEnabled");
    }
    catch {
        return false;
    }
};
export const isSaveBlind = (abilityId) => {
    if (!isSavesEnabled())
        return false;
    const normalized = normalizeAbilityId(abilityId);
    if (!normalized)
        return false;
    try {
        return !!game.settings.get(MOD, "save_" + normalized);
    }
    catch {
        return false;
    }
};
export const isSavePrivate = (abilityId) => {
    if (!isSavesEnabled())
        return false;
    const normalized = normalizeAbilityId(abilityId);
    if (!normalized)
        return false;
    if (isSaveBlind(normalized))
        return false;
    try {
        return !!game.settings.get(MOD, "save_" + normalized + "_private");
    }
    catch {
        return false;
    }
};
