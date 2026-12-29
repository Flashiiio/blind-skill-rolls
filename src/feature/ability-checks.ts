import { resolveAbilityCheckVisibility, applyHiddenNpcPrecedence, isHiddenNpcActor, isHiddenNpcSpeaker } from "../core/policy/roll-visibility.js";
import { normalizeAbilityId } from "../core/policy/ability-check-policy.js";
import { setPendingAbilityCheck, peekPendingAbilityCheck, clearPendingAbilityCheck, clearPendingAbilityChecksForActor } from "../core/state/pending-ability-check.js";
import { dbgWarn } from "../debug/logger.js";
import { getRollMetadata, hasHookName, resolveActorId, rollTypeOf } from "../core/policy/roll-classification.js";
import {
  applyRollModeAfterDialog, enforceMessageVisibility, failClosed, lockRollModeInDialog, messageAuthorId, presetRollMode,
  type RollModeNotes
} from "./roll-enforcement.js";

const CHECK_NOTES: RollModeNotes = { blind: "BSR.AbilityChecks.Note.BlindGMRoll", private: "BSR.AbilityChecks.Note.PrivateGMRoll" };

const abilityIdFrom = (...values: unknown[]): string | null => {
  for (const value of values) {
    const abilityId = normalizeAbilityId(value);
    if (abilityId) return abilityId;
  }
  return null;
};

// dnd5e also sends skill, tool, save, death-save, and initiative rolls through the AbilityCheck hooks; those are not ability checks here.
const SECONDARY_HOOK_NAMES: readonly string[] = ["skill", "tool", "savingThrow", "save", "deathSave", "initiativeDialog"];

const isSecondaryAbilityHook = (config: unknown): boolean => hasHookName(config, ...SECONDARY_HOOK_NAMES);

/** dnd5e passes the ability as `ability`; every other location is a fallback. The values go through `normalizeAbilityId`. */
interface AbilityCheckRollConfig extends RollProcessConfig {
  ability?: unknown;
  abilityId?: unknown;
  roll?: { abilityId?: unknown; ability?: unknown; context?: { ability?: unknown } };
  context?: { ability?: unknown };
  data?: { abilityId?: unknown; ability?: unknown };
}

Hooks.on("dnd5e.preRollAbilityCheckV2", (cfg: AbilityCheckRollConfig, dialog: RollDialogConfig, message: RollMessageConfig) => {
  try {
    if (isSecondaryAbilityHook(cfg)) return;
    const key: string | null = abilityIdFrom(
      cfg?.ability,
      cfg?.abilityId,
      cfg?.roll?.abilityId,
      cfg?.roll?.ability,
      cfg?.roll?.context?.ability,
      cfg?.context?.ability,
      cfg?.data?.abilityId,
      cfg?.data?.ability
    );
    if (!key) return;
    const vis = applyHiddenNpcPrecedence(resolveAbilityCheckVisibility(key), isHiddenNpcActor(cfg?.subject));
    if (!vis.mode) {
      clearPendingAbilityChecksForActor(null, resolveActorId(cfg));
      return;
    }

    setPendingAbilityCheck(key, null, resolveActorId(cfg));
    lockRollModeInDialog(cfg, vis, CHECK_NOTES);
    presetRollMode(dialog, message, vis.mode);
  } catch (e) {
    dbgWarn("preRollAbilityCheckV2", e);
  }
});

Hooks.on("dnd5e.postAbilityCheckRollConfiguration", (rolls: ChatMessageRoll[], config: AbilityCheckRollConfig, _dialog: unknown, message: RollMessageConfig) => {
  try {
    if (isSecondaryAbilityHook(config)) return;
    const key: string | null = abilityIdFrom(
      config?.ability,
      config?.abilityId,
      config?.roll?.abilityId,
      config?.roll?.ability,
      config?.roll?.context?.ability,
      config?.context?.ability,
      config?.data?.abilityId,
      config?.data?.ability,
      rolls?.[0]?.data?.abilityId,
      rolls?.[0]?.data?.ability,
      rolls?.[0]?.options?.abilityId,
      rolls?.[0]?.options?.ability,
      peekPendingAbilityCheck(null, resolveActorId(config))
    );
    if (!key) return;

    const vis = applyHiddenNpcPrecedence(resolveAbilityCheckVisibility(key), isHiddenNpcActor(config?.subject));
    if (!vis.mode) {
      clearPendingAbilityChecksForActor(null, resolveActorId(config));
      return;
    }

    applyRollModeAfterDialog(rolls, message, vis.mode);
    setPendingAbilityCheck(key, null, resolveActorId(config));
  } catch (e) {
    dbgWarn("postAbilityCheckRollConfiguration", e);
  }
});

Hooks.on("preCreateChatMessage", (msg: ChatMessage, data: ChatMessageCreateData, _options: unknown, userId: string | undefined) => {
  let recognised = false;
  try {
    const metadata = getRollMetadata(data);
    const docMetadata = getRollMetadata(msg);
    if (metadata.skill || docMetadata.skill || metadata.tool || docMetadata.tool) return;

    const authorId = messageAuthorId(msg, data, userId);
    const actorId: string | null = msg?.speaker?.actor ?? data?.speaker?.actor ?? null;

    const pendingKey = peekPendingAbilityCheck(authorId, actorId);
    const effectiveRollType = metadata.type ?? docMetadata.type;
    const rollType = typeof effectiveRollType === "string" ? effectiveRollType.toLowerCase().replace(/[-_\s]/g, "") : null;
    if (rollType && !["ability", "abilitycheck", "check"].includes(rollType)) return;
    // A pending check only completes a message whose roll dnd5e built as a check. Plain chat text, whispers, and rolls
    // from other sources (a typed formula, a table draw, a macro) keep their recipients.
    if (!rollType && (!pendingKey || rollTypeOf(msg) !== "check")) return;
    recognised = true;

    let key: string | null = abilityIdFrom(metadata.ability, docMetadata.ability);

    if (!key) {
      try {
        for (const roll of (msg?.rolls ?? [])) {
          const ab = abilityIdFrom(
            roll?.options?.abilityId,
            roll?.options?.ability,
            roll?.options?.context?.ability,
            roll?.data?.abilityId,
            roll?.data?.ability,
            roll?.data?.context?.ability
          );
          if (ab) { key = ab; break; }
        }
      } catch { /* ignore */ }
    }

    if (!key) key = pendingKey;
    if (!key) return;

    const vis = applyHiddenNpcPrecedence(resolveAbilityCheckVisibility(key), isHiddenNpcSpeaker(msg?.speaker ?? data?.speaker));
    if (!vis.mode) return;

    enforceMessageVisibility(msg, vis.mode, authorId, "abilityCheck");
    clearPendingAbilityCheck(key, authorId, actorId);
  } catch (e) {
    if (recognised) failClosed(msg, "preCreateChatMessage (ability checks)", e);
    else dbgWarn("preCreateChatMessage (ability checks)", e);
  }
});
