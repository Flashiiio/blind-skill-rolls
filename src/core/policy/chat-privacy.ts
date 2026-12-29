import { MOD } from "../constants.js";

export function shouldHideForeignSecrets(): boolean {
  try { return game.settings.get(MOD, "hideForeignSecrets") as boolean; }
  catch { return true; }
}

export function shouldMuteForeignSecretSounds(): boolean {
  if (shouldHideForeignSecrets()) return true;
  try { return game.settings.get(MOD, "muteForeignSecretSounds") as boolean; }
  catch { return true; }
}

/** GMs and assistant GMs. Their public rolls are the ones `bsrSanitizePublicGm` covers. */
export function isGmUser(user: unknown): boolean {
  const candidate = (user !== null && typeof user === "object" ? user : {}) as { isGM?: boolean; role?: number };
  return candidate.isGM === true || (candidate.role ?? 0) >= CONST.USER_ROLES.ASSISTANT;
}

/**
 * Whether a GM wrote the message. A message whose author no longer exists (deleted user) counts as a GM's, so its
 * roll details and secrets stay protected on player clients.
 */
export function isGmAuthored(message: unknown): boolean {
  const author = (message !== null && typeof message === "object" ? message : {}) as { author?: unknown };
  return author.author ? isGmUser(author.author) : true;
}

export function sanitizesPublicGmRolls(): boolean {
  try { return game.settings.get(MOD, "bsrSanitizePublicGm") as boolean; }
  catch { return true; }
}

/** Whether the current user must not see how a public GM roll came about: setting on, no GM, no Trusted exception. */
export function hidesPublicGmRollDetails(): boolean {
  if (game.user?.isGM) return false;
  if (!sanitizesPublicGmRolls()) return false;
  let trustedException = false;
  try { trustedException = game.settings.get(MOD, "bsrTrustedSeeDetails") === true; } catch { /* keep the default */ }
  return !(trustedException && (game.user?.role ?? 0) >= CONST.USER_ROLES.TRUSTED);
}

interface SecretMessageSource {
  blind?: unknown;
  whisper?: unknown;
  whisperRecipients?: unknown;
  author?: unknown;
  flags?: Record<string, { bsrBlind?: unknown; bsrPrivate?: unknown } | undefined>;
}

const asMessage = (message: unknown): SecretMessageSource =>
  (message !== null && typeof message === "object" ? message : {}) as SecretMessageSource;

const documentId = (value: unknown): string | null => {
  if (typeof value === "string") return value || null;
  const source = (value !== null && typeof value === "object" ? value : {}) as { id?: unknown; _id?: unknown };
  const found = source.id ?? source._id;
  return typeof found === "string" && found ? found : null;
};

/** Ids of the users a message is whispered to. */
export function whisperIds(message: unknown): string[] {
  const source = asMessage(message);
  if (Array.isArray(source.whisper)) return source.whisper.map(String);
  if (Array.isArray(source.whisperRecipients)) {
    return source.whisperRecipients.map(documentId).filter((id): id is string => id !== null);
  }
  return [];
}

/** BSR's own flags. A Private GM roll with `hideForeignSecrets` off is natively public and only carries the flag. */
export function hasBsrSecretFlag(message: unknown): boolean {
  const flags = asMessage(message).flags?.[MOD];
  return !!(flags?.bsrBlind || flags?.bsrPrivate);
}

/** A public message is addressed to everyone; a secret one to its author and its whisper recipients. */
export function isAddressedToMe(message: unknown): boolean {
  const me = game.user?.id;
  if (!me) return false;
  const source = asMessage(message);
  const whisper = Array.isArray(source.whisper) ? source.whisper : [];
  if (!source.blind && whisper.length === 0 && !hasBsrSecretFlag(message)) return true;
  if (documentId(source.author) === me) return true;
  return whisperIds(message).includes(me);
}
