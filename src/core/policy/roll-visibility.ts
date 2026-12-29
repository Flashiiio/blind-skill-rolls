import { MOD, BLIND, GMROLL, DEATH_MODE_BLIND, DEATH_MODE_PRIVATE, DEATH_MODE_PUBLIC, DEATH_MODES } from "../constants.js";
import { shouldHideForeignSecrets } from "./chat-privacy.js";
import { isAbilityCheckBlind, isAbilityCheckPrivate, normalizeAbilityId } from "./ability-check-policy.js";
import { isSkillBlind, isSkillPrivate } from "./skill-policy.js";
import { isSaveBlind, isSavePrivate } from "./save-policy.js";

export interface VisibilityResult {
  mode: string | null;
  /** Set when Blind GM comes from the hidden-NPC precedence instead of the configured mode. */
  hiddenNpc?: true;
}

export interface MessageRecipients {
  whisper: string[];
  blind: boolean;
  bsrBlind: boolean;
  bsrPrivate: boolean;
}

export function resolveSkillVisibility(skillId: string | null | undefined): VisibilityResult {
  if (!skillId || typeof skillId !== "string") return { mode: null };
  if (isSkillBlind(skillId))   return { mode: BLIND };
  if (isSkillPrivate(skillId)) return { mode: GMROLL };
  return { mode: null };
}

export function resolveAbilityCheckVisibility(abilityId: string | null | undefined): VisibilityResult {
  const normalized = normalizeAbilityId(abilityId);
  if (!normalized) return { mode: null };
  if (isAbilityCheckBlind(normalized))   return { mode: BLIND };
  if (isAbilityCheckPrivate(normalized)) return { mode: GMROLL };
  return { mode: null };
}

export function resolveSaveVisibility(abilityId: string | null | undefined): VisibilityResult {
  if (!abilityId || typeof abilityId !== "string") return { mode: null };
  if (isSaveBlind(abilityId))   return { mode: BLIND };
  if (isSavePrivate(abilityId)) return { mode: GMROLL };
  return { mode: null };
}

/** The stored death save mode. A missing, unreadable, or unknown value counts as Blind GM, the safe side. */
export function readDeathSaveMode(): string {
  try {
    const mode = String(game.settings.get(MOD, "bsrDeathSavesMode") ?? "").toLowerCase();
    return DEATH_MODES.includes(mode) ? mode : DEATH_MODE_BLIND;
  } catch {
    return DEATH_MODE_BLIND;
  }
}

export function resolveDeathSaveVisibility(): VisibilityResult {
  const mode = readDeathSaveMode();
  if (mode === DEATH_MODE_PUBLIC) return { mode: null };
  return { mode: mode === DEATH_MODE_PRIVATE ? GMROLL : BLIND };
}

/**
 * The chat speaker a roll of this actor gets, when that speaker is a hidden token of a non-character actor; otherwise
 * `null`. A token actor carries its token. A linked actor has none, so its speaker is resolved the way the chat
 * message will resolve it (controlled token, else the actor's token on the viewed scene).
 */
export function hiddenNpcSpeakerOf(actor: Actor | null | undefined): Speaker | null {
  if (!actor || actor.type === "character") return null;
  const tokenDoc: TokenDocument | null = actor.token ?? null;
  if (tokenDoc) return tokenDoc.hidden === true ? { scene: tokenDoc.parent?.id, token: tokenDoc.id } : null;
  try {
    const speaker = ChatMessage.getSpeaker({ actor });
    return isHiddenNpcSpeaker(speaker) ? speaker : null;
  } catch { return null; }
}

/** Whether a roll of this actor comes from a hidden non-character token (the hidden-NPC default applies). */
export function isHiddenNpcActor(actor: Actor | null | undefined): boolean {
  return hiddenNpcSpeakerOf(actor) !== null;
}

export function resolveHiddenNpcVisibility(actor: Actor | null | undefined): VisibilityResult {
  return { mode: isHiddenNpcActor(actor) ? BLIND : null };
}

/**
 * A hidden NPC token rolls Blind GM. A Private GM entry or death-save mode must not replace that:
 * for such a roll Private becomes Blind, every other result passes through unchanged.
 */
export function applyHiddenNpcPrecedence(vis: VisibilityResult, hiddenNpc: boolean): VisibilityResult {
  return hiddenNpc && vis.mode === GMROLL ? { mode: BLIND, hiddenNpc: true } : vis;
}

/** Whether a chat speaker is a hidden token of a non-character actor. Its rolls stay Blind GM whatever other modes say. */
export function isHiddenNpcSpeaker(speaker: unknown): boolean {
  try { return readHiddenNpcSpeaker(speaker); } catch { return false; }
}

/** Like `isHiddenNpcSpeaker`, but an error while reading the token reaches the caller, which can then fail closed. */
export function readHiddenNpcSpeaker(speaker: unknown): boolean {
  const source = (speaker !== null && typeof speaker === "object" ? speaker : {}) as { scene?: unknown; token?: unknown };
  if (!source.scene || !source.token) return false;
  const token = fromUuidSync(`Scene.${source.scene}.Token.${source.token}`) as TokenDocument | null;
  return token?.hidden === true && !!token.actor && token.actor.type !== "character";
}

export function buildMessageRecipients(mode: string | null, authorId: string | null): MessageRecipients {
  const gmIds: string[] = ChatMessage.getWhisperRecipients("GM").map((u: User) => u.id);
  const isAuthorGM = !!authorId && !!game.users?.get?.(authorId)?.isGM;
  if (mode === BLIND) {
    return { whisper: gmIds, blind: true, bsrBlind: true, bsrPrivate: false };
  }
  if (mode === GMROLL) {
    if (isAuthorGM) {
      const whisperSet = new Set<string>(gmIds);
      if (authorId) whisperSet.add(authorId);
      return { whisper: Array.from(whisperSet), blind: false, bsrBlind: false, bsrPrivate: false };
    }
    if (!shouldHideForeignSecrets()) {
      return { whisper: [], blind: false, bsrBlind: false, bsrPrivate: true };
    }
    const whisperSet = new Set<string>(gmIds);
    if (authorId) whisperSet.add(authorId);
    return { whisper: Array.from(whisperSet), blind: false, bsrBlind: false, bsrPrivate: false };
  }
  return { whisper: [], blind: false, bsrBlind: false, bsrPrivate: false };
}
