import { DEATH_MODE_BLIND, DEATH_MODE_PRIVATE, DEATH_MODE_PUBLIC } from "../core/constants.js";
import { readDeathSaveMode, resolveDeathSaveVisibility, applyHiddenNpcPrecedence, isHiddenNpcActor, isHiddenNpcSpeaker } from "../core/policy/roll-visibility.js";
import { dbgWarn } from "../debug/logger.js";
import { isDeathSaveConfig, isDeathSaveMessage } from "../core/policy/roll-classification.js";
import {
  applyRollModeAfterDialog, enforceMessageVisibility, failClosed, lockRollModeInDialog, messageAuthorId, presetRollMode,
  type RollModeNotes
} from "./roll-enforcement.js";

const DEATH_NOTES: RollModeNotes = { blind: "BSR.DeathSaves.Note.BlindGMRoll", private: "BSR.DeathSaves.Note.PrivateGMRoll" };

function handleDeathSavePreRoll(cfg: RollProcessConfig, dialog: RollDialogConfig, message: RollMessageConfig, hookLabel: string): void {
  try {
    const vis = applyHiddenNpcPrecedence(resolveDeathSaveVisibility(), isHiddenNpcActor(cfg?.subject));
    if (!vis.mode) return;
    if (cfg && typeof cfg === "object") lockRollModeInDialog(cfg, vis, DEATH_NOTES);
    presetRollMode(dialog, message, vis.mode);
  } catch (e) {
    dbgWarn(hookLabel, e);
  }
}

Hooks.on("dnd5e.preRollDeathSaveV2", (cfg: RollProcessConfig, dialog: RollDialogConfig, message: RollMessageConfig) => {
  handleDeathSavePreRoll(cfg, dialog, message, "preRollDeathSaveV2");
});

Hooks.on("dnd5e.preRollSavingThrowV2", (cfg: RollProcessConfig, dialog: RollDialogConfig, message: RollMessageConfig) => {
  if (!isDeathSaveConfig(cfg)) return;
  handleDeathSavePreRoll(cfg, dialog, message, "preRollSavingThrowV2 death save");
});

Hooks.on("dnd5e.postDeathSaveRollConfiguration", (rolls: unknown, config: { subject?: Actor | null } | undefined, _dialog: unknown, message: RollMessageConfig | undefined) => {
  try {
    const vis = applyHiddenNpcPrecedence(resolveDeathSaveVisibility(), isHiddenNpcActor(config?.subject));
    if (vis.mode) applyRollModeAfterDialog(rolls, message, vis.mode);
  } catch (e) {
    dbgWarn("postDeathSaveRollConfiguration", e);
  }
});

Hooks.on("preCreateChatMessage", (msg: ChatMessage, data: ChatMessageCreateData, _options: unknown, userId: string | undefined) => {
  let enforced = false;
  try {
    if (!isDeathSaveMessage(msg, data)) return;

    const hiddenNpc = isHiddenNpcSpeaker(msg?.speaker ?? data?.speaker);
    // The "public" setting value means "not enforced" (decided 2026-12-28): the roll keeps the mode the roller chose in
    // the dialog or its default. A hidden NPC keeps its Blind GM protection either way.
    enforced = hiddenNpc || readDeathSaveMode() !== DEATH_MODE_PUBLIC;
    const vis = applyHiddenNpcPrecedence(resolveDeathSaveVisibility(), hiddenNpc);
    if (!vis.mode) return;

    enforceMessageVisibility(msg, vis.mode, messageAuthorId(msg, data, userId));
  } catch (e) {
    if (enforced) failClosed(msg, "preCreateChatMessage (death saves)", e);
    else dbgWarn("preCreateChatMessage (death saves)", e);
  }
});

/** The part of a sheet application that the class-name fallback of the Tidy check reads. */
interface SheetApp {
  options?: { classes?: string[] };
  actor?: Actor | null;
  document?: Actor | null;
}

function isTidySheet(app: SheetApp): boolean {
  try {
    const api = game.modules.get("tidy5e-sheet")?.api as { isTidy5eSheet?: (sheet: unknown) => boolean } | undefined;
    if (typeof api?.isTidy5eSheet === "function") return api.isTidy5eSheet(app) === true;
  } catch { /* fall through to the class name */ }
  return app?.options?.classes?.includes?.("tidy5e-sheet") === true;
}

/**
 * Whether the death save counters of this actor are kept from the current user: under Blind GM from every player
 * (the roller must not read the result off the sheet), under Private GM from every player who does not own the actor.
 */
function hidesDeathSaveCounters(actor: Actor | null | undefined): boolean {
  if (game.user?.isGM) return false;
  const mode = readDeathSaveMode();
  if (mode === DEATH_MODE_BLIND) return true;
  if (mode !== DEATH_MODE_PRIVATE) return false;
  try { return actor?.isOwner !== true; } catch { return true; }
}

// dnd5e character sheet: `.death-tray .death-saves .pips`. dnd5e NPC sheet (important NPCs at 0 HP): `.death-saves .results`.
const DND5E_COUNTER_SELECTOR = ".death-tray .death-saves .pips, .death-saves .results";
const TIDY_COUNTER_SELECTOR = '[data-tidy-sheet-part="death-save-failures"], [data-tidy-sheet-part="death-save-successes"]';

Hooks.on("renderActorSheetV2", (app: SheetApp, html: HTMLElement) => {
  try {
    if (!hidesDeathSaveCounters(app.actor ?? app.document)) return;
    for (const counter of html.querySelectorAll(isTidySheet(app) ? TIDY_COUNTER_SELECTOR : DND5E_COUNTER_SELECTOR)) counter.remove();
  } catch (e) {
    dbgWarn("death saves | hiding the sheet counters failed", e);
  }
});

Hooks.on("renderPortraitPanelArgonComponent", (panel: { actor?: Actor | null } | null | undefined, el: HTMLElement) => {
  try {
    if (!hidesDeathSaveCounters(panel?.actor)) return;
    for (const counter of el.querySelectorAll(".death-save-result-container")) counter.remove();
  } catch (e) {
    dbgWarn("death saves | hiding the HUD counters failed", e);
  }
});
