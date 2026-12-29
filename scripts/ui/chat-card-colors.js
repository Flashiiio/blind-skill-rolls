import { MOD, DEFAULT_BLIND_CARD_COLOR, DEFAULT_PRIVATE_CARD_COLOR } from "../core/constants.js";
import { isHexColor } from "./color-utils.js";
import { onEveryDocument } from "./windows.js";
const ENABLED_CLASS = "bsr-card-colors";
const BLIND_VARIABLE = "--bsr-blind-card-color";
const PRIVATE_VARIABLE = "--bsr-private-card-color";
function isEnabled() {
    try {
        return !!game.settings.get(MOD, "bsrCustomCardColorsEnabled");
    }
    catch {
        return false;
    }
}
/** The stored color, or the default when the stored text is not `#rrggbb` / `#rrggbbaa`. */
function getColor(key, fallback) {
    try {
        const stored = String(game.settings.get(MOD, key) ?? "").trim();
        return isHexColor(stored) ? stored : fallback;
    }
    catch {
        return fallback;
    }
}
const styledDocuments = new Set();
/** Publishes the chosen colors as CSS variables; the rules that use them are in style.css. */
function applyCardColorStyle() {
    const enabled = isEnabled();
    for (const doc of styledDocuments) {
        // A detached window that was closed has no view any more.
        if (!doc.defaultView || !doc.body) {
            styledDocuments.delete(doc);
            continue;
        }
        doc.body.classList.toggle(ENABLED_CLASS, enabled);
        const root = doc.documentElement.style;
        if (!enabled) {
            root.removeProperty(BLIND_VARIABLE);
            root.removeProperty(PRIVATE_VARIABLE);
            continue;
        }
        root.setProperty(BLIND_VARIABLE, getColor("bsrBlindCardColor", DEFAULT_BLIND_CARD_COLOR));
        root.setProperty(PRIVATE_VARIABLE, getColor("bsrPrivateCardColor", DEFAULT_PRIVATE_CARD_COLOR));
    }
}
Hooks.once("ready", () => {
    // Chat cards also show in detached windows (Foundry 14), which have a document of their own.
    onEveryDocument(doc => { styledDocuments.add(doc); applyCardColorStyle(); });
});
Hooks.on("clientSettingChanged", (key) => {
    if (key === `${MOD}.bsrCustomCardColorsEnabled` ||
        key === `${MOD}.bsrBlindCardColor` ||
        key === `${MOD}.bsrPrivateCardColor`) {
        applyCardColorStyle();
    }
});
