import { MOD } from "../../core/constants.js";
import { L } from "../../core/i18n.js";

export const FLAG_SCOPE = MOD;
export const FLAG_KEY_REVEALED = "revealed";
export const FLAG_KEY_PERM_REVEALED = "permRevealed";
/** ChatMessage flag: the card's token was revealed when it was deleted, so the card keeps showing the name. */
export const FLAG_KEY_MESSAGE_REVEALED = "npcNameRevealed";

export function maskLabel(): string {
  try {
    const fromSetting = String(game.settings.get(MOD, "bsrNpcNameReplacement") ?? "").trim();
    if (fromSetting) return fromSetting;
  } catch { /* ignore */ }
  return L("BSR.NPC.Label.Unknown");
}

export { L };

export const isGM = (): boolean => !!game.user?.isGM;
export const uniq = (arr: string[]): string[] => Array.from(new Set(arr));
export const safeParse = (s: string, fb: string[] = []): string[] => { try { return JSON.parse(s); } catch { return fb; } };

/** A document resolved from a UUID: a token, an actor, or a document that belongs to an actor. */
interface ResolvedDocument extends FoundryDocument {
  readonly actor?: Actor | null;
}

const getActorById = (id: string): Actor | null => game.actors?.get?.(id) ?? null;

export function resolveBaseActor(actor: Actor | null | undefined): Actor | null {
  if (!actor) return null;
  try { if (actor.isToken) return actor.baseActor ?? game.actors?.get?.(actor.id) ?? actor; } catch { /* ignore */ }
  return actor;
}

export function docFromUuidSync(uuid: string): ResolvedDocument | null {
  try { return fromUuidSync?.(uuid) ?? null; } catch { return null; }
}

export function resolveTokenFromKeys(keys: string[]): TokenDocument | null {
  const tokenKey = keys.find(k => k.startsWith("t:"));
  const uuidKey = tokenKey || keys.find(k => k.startsWith("u:"));
  if (uuidKey) {
    const doc = docFromUuidSync(uuidKey.slice(2));
    if (doc?.documentName === "Token") return doc as TokenDocument;
    if (doc?.parent?.documentName === "Token") return doc.parent as TokenDocument;
  }
  // An explicit scene token reference that no longer resolves must not fall back to a same-id token of the viewed scene.
  if (tokenKey) return null;
  const tidKey = keys.find(k => k.startsWith("tid:"));
  if (tidKey && canvas?.scene) {
    const doc = docFromUuidSync(`Scene.${canvas.scene.id}.Token.${tidKey.slice(4)}`);
    if (doc?.documentName === "Token") return doc as TokenDocument;
  }
  return null;
}

export function resolveActorFromKeys(keys: string[]): Actor | null {
  const aid = (keys.find(k => k.startsWith("aid:")) || "").slice(4) || null;
  if (aid) { const a = getActorById(aid); if (a) return a; }
  const uuidKey = keys.find(k => k.startsWith("t:")) || keys.find(k => k.startsWith("u:"));
  if (uuidKey) {
    const doc = docFromUuidSync(uuidKey.slice(2));
    if (doc?.actor) return doc.actor;
    if (doc?.documentName === "Actor") return doc as Actor;
  }
  return null;
}

export function isPureGMRoll(keys: string[], message: ChatMessage | null | undefined): boolean {
  const hasActorKeys = keys.some(k => k.startsWith("aid:") || k.startsWith("a:") || k.startsWith("tid:") || k.startsWith("t:") || k.startsWith("u:"));
  if (hasActorKeys) return false;
  const hasActorDoc = !!message?.actor;
  const hasActorInSpeaker = !!(message?.speaker?.actor || message?.speaker?.token);
  if (hasActorDoc || hasActorInSpeaker) return false;
  return true;
}

/** Whether NPC name masking is switched on. An unreadable setting counts as on, so names stay masked. */
export function isMaskingEnabled(): boolean {
  try { return !!game.settings.get(MOD, "bsrNpcMaskDefault"); } catch { return true; }
}

export function shouldMaskByDefault(actor: Actor | null | undefined): boolean {
  return actor?.type === "character" ? false : isMaskingEnabled();
}

export function isNpcPermanentlyRevealed(actor: Actor | null | undefined): boolean {
  if (!actor) return false;
  const base = resolveBaseActor(actor); if (!base) return false;
  try { return base.getFlag?.(FLAG_SCOPE, FLAG_KEY_PERM_REVEALED) === true; } catch { return false; }
}

export function isNpcRevealed(actor: Actor | null | undefined, tokenDoc: TokenDocument | null | undefined): boolean {
  // Disabled masking reveals everything, including combatants without actor and token (Combat Tracker Dock events).
  if (!isMaskingEnabled()) return true;
  if (!actor && !tokenDoc) return false;
  const a = actor ?? tokenDoc?.actor ?? null;
  if (a?.type === "character") return true;
  if (isNpcPermanentlyRevealed(a)) return true;
  if (tokenDoc) {
    try { const tflag = tokenDoc.getFlag?.(FLAG_SCOPE, FLAG_KEY_REVEALED); if (typeof tflag === "boolean") return tflag; } catch { /* ignore */ }
  }
  return !shouldMaskByDefault(a);
}

export function isRevealedForKeys(keys: string[], message?: ChatMessage | null): boolean {
  if (!isMaskingEnabled()) return true;
  const token = resolveTokenFromKeys(keys);
  const actor = token?.actor ?? resolveActorFromKeys(keys);
  // A deleted token no longer carries its reveal flag; a card of such a token keeps the state it was given then.
  if (!token && message?.getFlag?.(FLAG_SCOPE, FLAG_KEY_MESSAGE_REVEALED) === true) return true;
  return isNpcRevealed(actor, token);
}

/**
 * Whether the current user sees an NPC's real name whatever its reveal state: GMs always, players for an NPC they own
 * (they can open its sheet anyway). This is a view rule for the own client; the reveal state other players get is unchanged.
 */
export function viewerSeesRealName(actor: Actor | null | undefined): boolean {
  if (isGM()) return true;
  try { return actor?.isOwner === true; } catch { return false; }
}

/** Icon class of the GM's name toggles: it shows the current state, the tooltip names the action. */
export const nameToggleIcon = (revealed: boolean): string => revealed ? "fa-solid fa-id-badge fa-fw" : "fa-solid fa-mask fa-fw";
