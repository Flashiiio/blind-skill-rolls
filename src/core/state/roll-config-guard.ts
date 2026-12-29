import { PENDING_TIMEOUT_MS } from "../constants.js";
import { hasHookName, resolveActorId } from "../policy/roll-classification.js";
import { clearPendingSkillsForActor } from "./pending-skill.js";
import { clearPendingSavesForActor }  from "./pending-save.js";
import { clearPendingAbilityChecksForActor } from "./pending-ability-check.js";

/** A roll's wait for its own configuration dialog. */
export interface TrackedDialogHook {
  /** The roll configuration object dnd5e hands to the pre-roll hooks and keeps as `dialog.config`. */
  config: object;
  id: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface PreRollConfig {
  hookNames?: string[];
  subject?: {
    id?: string;
    documentName?: string;
    actor?: { id?: string };
  };
  actorId?: string;
  [key: string]: unknown;
}

/** dnd5e's `RollConfigurationDialog`, as far as the dialog hook reads it. */
interface RollDialogApp {
  config?: unknown;
  element?: HTMLElement | null;
}

const DIALOG_HOOK = "renderRollConfigurationDialog";
const HOOK_TIMEOUT_MS: number = PENDING_TIMEOUT_MS + 1000;
const _trackedHooks: TrackedDialogHook[] = [];

function release(entry: TrackedDialogHook): void {
  if (entry.timer) clearTimeout(entry.timer);
  Hooks.off(DIALOG_HOOK, entry.id);
  const index = _trackedHooks.indexOf(entry);
  if (index >= 0) _trackedHooks.splice(index, 1);
}

/**
 * Runs the callback each time the configuration dialog of this roll renders. The dialog is recognised by its
 * configuration object, so a dialog of another roll that opens at the same time is left alone. The wait ends with the
 * roll's dialog phase (`dnd5e.postRollConfiguration`), or after a timeout when no dialog ever opened.
 */
export function onRollDialog(config: object, callback: (root: HTMLElement | null) => void): void {
  const entry: TrackedDialogHook = { config, id: 0, timer: null };
  entry.id = Hooks.on(DIALOG_HOOK, (app: RollDialogApp, element: HTMLElement | null) => {
    // A dialog class that does not expose its configuration cannot be told apart; it is treated as this roll's.
    if (app?.config !== undefined && app.config !== config) return;
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
    callback(element ?? app?.element ?? null);
  });
  entry.timer = setTimeout(() => release(entry), HOOK_TIMEOUT_MS);
  _trackedHooks.push(entry);
}

function releaseDialogHooks(config: unknown): void {
  for (const entry of _trackedHooks.filter(tracked => tracked.config === config)) release(entry);
}

function clearAllPendingForActor(userId: string | null, actorId: string | null): void {
  clearPendingSkillsForActor(userId, actorId);
  clearPendingSavesForActor(userId, actorId);
  clearPendingAbilityChecksForActor(userId, actorId);
}

const SKILL_HOOKS: Set<string> = new Set(["dnd5e.preRollSkillV2"]);
const SAVE_HOOKS: Set<string>  = new Set(["dnd5e.preRollSavingThrowV2"]);
const ABILITY_CHECK_HOOKS: Set<string> = new Set(["dnd5e.preRollAbilityCheckV2"]);

const ALL_PRE_ROLL_HOOKS: string[] = [
  "dnd5e.preRollSkillV2",
  "dnd5e.preRollSavingThrowV2",
  "dnd5e.preRollAttackV2",
  "dnd5e.preRollDamageV2",
  "dnd5e.preRollAbilityCheckV2",
  "dnd5e.preRollToolV2"
];

const SECONDARY_HOOKS: Set<string> = new Set(["dnd5e.preRollAbilityCheckV2"]);

for (const hook of ALL_PRE_ROLL_HOOKS) {
  Hooks.on(hook, (cfg: PreRollConfig) => {
    if (SECONDARY_HOOKS.has(hook)) {
      if (hasHookName(cfg, "skill", "tool")) return;
    }

    const userId: string | null  = game.user?.id ?? null;
    const actorId: string | null = resolveActorId(cfg);
    if (!SKILL_HOOKS.has(hook)) clearPendingSkillsForActor(userId, actorId);
    if (!SAVE_HOOKS.has(hook))  clearPendingSavesForActor(userId, actorId);
    if (!ABILITY_CHECK_HOOKS.has(hook)) clearPendingAbilityChecksForActor(userId, actorId);
  });
}

// dnd5e calls this generic hook last, once the dialog phase of a roll is over (with or without a dialog).
Hooks.on("dnd5e.postRollConfiguration", (rolls: unknown, cfg: PreRollConfig, _dialog: unknown, message: { create?: boolean } | undefined) => {
  releaseDialogHooks(cfg);
  // A dialog closed without rolling yields no rolls, and a roll with `create: false` posts no message; their pending
  // entries must not complete a later message.
  const noMessage = (Array.isArray(rolls) && rolls.length === 0) || message?.create === false;
  if (noMessage) clearAllPendingForActor(game.user?.id ?? null, resolveActorId(cfg));
});
