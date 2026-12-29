import { MOD } from "../constants.js";
export function shouldHideForeignSecrets() {
    try {
        return game.settings.get(MOD, "hideForeignSecrets");
    }
    catch {
        return true;
    }
}
export function shouldMuteForeignSecretSounds() {
    if (shouldHideForeignSecrets())
        return true;
    try {
        return game.settings.get(MOD, "muteForeignSecretSounds");
    }
    catch {
        return true;
    }
}
/** GMs and assistant GMs. Their public rolls are the ones `bsrSanitizePublicGm` covers. */
export function isGmUser(user) {
    const candidate = (user !== null && typeof user === "object" ? user : {});
    return candidate.isGM === true || (candidate.role ?? 0) >= CONST.USER_ROLES.ASSISTANT;
}
/**
 * Whether a GM wrote the message. A message whose author no longer exists (deleted user) counts as a GM's, so its
 * roll details and secrets stay protected on player clients.
 */
export function isGmAuthored(message) {
    const author = (message !== null && typeof message === "object" ? message : {});
    return author.author ? isGmUser(author.author) : true;
}
export function sanitizesPublicGmRolls() {
    try {
        return game.settings.get(MOD, "bsrSanitizePublicGm");
    }
    catch {
        return true;
    }
}
/** Whether the current user must not see how a public GM roll came about: setting on, no GM, no Trusted exception. */
export function hidesPublicGmRollDetails() {
    if (game.user?.isGM)
        return false;
    if (!sanitizesPublicGmRolls())
        return false;
    let trustedException = false;
    try {
        trustedException = game.settings.get(MOD, "bsrTrustedSeeDetails") === true;
    }
    catch { /* keep the default */ }
    return !(trustedException && (game.user?.role ?? 0) >= CONST.USER_ROLES.TRUSTED);
}
const asMessage = (message) => (message !== null && typeof message === "object" ? message : {});
const documentId = (value) => {
    if (typeof value === "string")
        return value || null;
    const source = (value !== null && typeof value === "object" ? value : {});
    const found = source.id ?? source._id;
    return typeof found === "string" && found ? found : null;
};
/** Ids of the users a message is whispered to. */
export function whisperIds(message) {
    const source = asMessage(message);
    if (Array.isArray(source.whisper))
        return source.whisper.map(String);
    if (Array.isArray(source.whisperRecipients)) {
        return source.whisperRecipients.map(documentId).filter((id) => id !== null);
    }
    return [];
}
/** BSR's own flags. A Private GM roll with `hideForeignSecrets` off is natively public and only carries the flag. */
export function hasBsrSecretFlag(message) {
    const flags = asMessage(message).flags?.[MOD];
    return !!(flags?.bsrBlind || flags?.bsrPrivate);
}
/** A public message is addressed to everyone; a secret one to its author and its whisper recipients. */
export function isAddressedToMe(message) {
    const me = game.user?.id;
    if (!me)
        return false;
    const source = asMessage(message);
    const whisper = Array.isArray(source.whisper) ? source.whisper : [];
    if (!source.blind && whisper.length === 0 && !hasBsrSecretFlag(message))
        return true;
    if (documentId(source.author) === me)
        return true;
    return whisperIds(message).includes(me);
}
