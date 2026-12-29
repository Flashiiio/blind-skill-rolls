import { BLIND, MOD } from "../core/constants.js";
import { readHiddenNpcSpeaker, resolveHiddenNpcVisibility } from "../core/policy/roll-visibility.js";
import { onRollDialog } from "../core/state/roll-config-guard.js";
import { dbgWarn } from "../debug/logger.js";
import { hasHookName, hasRolls } from "../core/policy/roll-classification.js";
import { setRollConfigSelectHiddenNpcBlind } from "../ui/roll-config-dialog.js";
import { failClosed, presetRollMode } from "./roll-enforcement.js";
import { isHtmlElement } from "../ui/windows.js";

/** The actor itself, or something that belongs to one: the activity of an attack or damage roll, a used item. */
interface ActorOwned {
  documentName?: string;
  actor?: Actor | null;
}

/** dnd5e `BasicRollProcessConfiguration` of any roll type. */
interface HiddenNpcRollConfig {
  subject?: ActorOwned | null;
}

function resolveActorFromCfg(cfg: HiddenNpcRollConfig): Actor | null {
  const sub = cfg?.subject ?? null;
  if (!sub) return null;
  if (sub.documentName === "Actor") return sub as Actor;
  if (sub.actor?.documentName === "Actor") return sub.actor;
  return null;
}

function preselectBlind(root: HTMLElement | null): void {
  if (!isHtmlElement(root)) return;
  const sel = root.querySelector('select[name="rollMode"]') as HTMLSelectElement | null;
  if (sel && sel.value !== BLIND) sel.value = BLIND;
}

function applyHiddenNpcDefault(cfg: HiddenNpcRollConfig, dialog: RollDialogConfig, message: RollMessageConfig): void {
  const actor = resolveActorFromCfg(cfg);
  const vis = resolveHiddenNpcVisibility(actor);
  if (!vis.mode) return;

  presetRollMode(dialog, message, vis.mode);
  // A GM's roll for a hidden token is forced to Blind GM when its message is created, so the dialog shows that and does
  // not offer a choice. A player's roll for an own hidden creature is not enforced; Blind GM is only preselected there.
  if (game.user?.isGM) { onRollDialog(cfg, setRollConfigSelectHiddenNpcBlind); return; }
  // dnd5e renders the dialog again on every form change. The preselection runs for the first render only, so the
  // player's own choice stands afterwards.
  let preselected = false;
  onRollDialog(cfg, root => {
    if (preselected) return;
    preselected = true;
    preselectBlind(root);
  });
}

// ---- Pre-Roll Hooks (loop registration) ----
const PRE_ROLL_HOOKS: readonly string[] = [
  "dnd5e.preRollSkillV2",
  "dnd5e.preRollSavingThrowV2",
  "dnd5e.preRollAbilityCheckV2",
  "dnd5e.preRollToolV2",
  "dnd5e.preRollAttackV2",
  "dnd5e.preRollDamageV2"
];

for (const hook of PRE_ROLL_HOOKS) {
  Hooks.on(hook, (cfg: HiddenNpcRollConfig, dialog: RollDialogConfig, message: RollMessageConfig) => {
    try {
      if (hook === "dnd5e.preRollAbilityCheckV2") {
        if (hasHookName(cfg, "skill", "tool")) return;
      }
      applyHiddenNpcDefault(cfg, dialog, message);
    } catch (e) {
      dbgWarn(`npc-hidden-token-rolls | ${hook}`, e);
    }
  });
}

// ==================== Activity / Item Use – Chat Cards ====================
Hooks.on("dnd5e.preCreateUsageMessage", (activity: ActorOwned, messageConfig: RollMessageConfig) => {
  try {
    const actor = activity?.actor ?? null;
    const vis = resolveHiddenNpcVisibility(actor);
    if (vis.mode) messageConfig.rollMode = vis.mode;
  } catch (e) { dbgWarn("npc-hidden-token-rolls | preCreateUsageMessage", e); }
});

Hooks.on("dnd5e.preDisplayCard", (item: ActorOwned, messageConfig: RollMessageConfig) => {
  try {
    const actor = item?.actor ?? null;
    const vis = resolveHiddenNpcVisibility(actor);
    if (vis.mode) messageConfig.rollMode = vis.mode;
  } catch (e) { dbgWarn("npc-hidden-token-rolls | preDisplayCard", e); }
});

// ==================== preCreateChatMessage safety net ====================
/** Chat text the GM typed (in character, out of character, emote) carries a chat style and no roll; cards and rolls do not. */
function isTypedChatText(msg: ChatMessage, data: unknown): boolean {
  if (hasRolls(msg, data)) return false;
  const styles = CONST.CHAT_MESSAGE_STYLES;
  return msg?.style === styles.IC || msg?.style === styles.OOC || msg?.style === styles.EMOTE;
}

Hooks.on("preCreateChatMessage", (msg: ChatMessage, data: unknown) => {
  let guarded = false;
  try {
    if (!game.user?.isGM) return;
    // Typed text follows the chat mode the GM chose; only rolls and cards of the hidden token are forced to Blind GM.
    if (!msg.blind && isTypedChatText(msg, data)) return;
    // From here on an error leaves open whether the token is hidden, so the message goes to the GMs only.
    guarded = true;
    if (!readHiddenNpcSpeaker(msg?.speaker)) return;
    // A message that is blind already only needs the flag chat visibility and the dice read.
    if (msg.blind) {
      if (!msg.flags?.[MOD]?.bsrBlind) msg.updateSource({ [`flags.${MOD}.bsrBlind`]: true });
      return;
    }

    const gmIds: string[] = ChatMessage.getWhisperRecipients("GM").map((u: User) => u.id);
    msg.updateSource({ blind: true, whisper: gmIds, [`flags.${MOD}.bsrBlind`]: true });
  } catch (e) {
    if (guarded) failClosed(msg, "npc-hidden-token-rolls | preCreateChatMessage", e);
    else dbgWarn("npc-hidden-token-rolls | preCreateChatMessage", e);
  }
});
