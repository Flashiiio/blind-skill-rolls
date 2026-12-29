import { MOD, BLIND, GMROLL } from "../core/constants.js";
import { setDsnRollMode } from "../core/policy/dsn-visibility.js";
import { buildMessageRecipients, type VisibilityResult } from "../core/policy/roll-visibility.js";
import { onRollDialog } from "../core/state/roll-config-guard.js";
import { dbgWarn } from "../debug/logger.js";
import { setRollConfigSelectBlind, setRollConfigSelectHiddenNpcBlind, setRollConfigSelectPrivate } from "../ui/roll-config-dialog.js";

/** i18n keys of the notes shown under a locked roll mode select. */
export interface RollModeNotes {
  blind: string;
  private: string;
}

/** Sets the mode a roll starts with: the message configuration and the preselection of its dialog. */
export function presetRollMode(dialog: RollDialogConfig | null | undefined, message: RollMessageConfig | null | undefined, mode: string): void {
  if (message && typeof message === "object") message.rollMode = mode;
  if (dialog && typeof dialog === "object") {
    if (!dialog.options) dialog.options = {};
    if (!dialog.options.default) dialog.options.default = {};
    dialog.options.default.rollMode = mode;
  }
}

/** Locks the roll mode select of this roll's dialog on the resolved mode and shows the note that explains it. */
export function lockRollModeInDialog(config: object, vis: VisibilityResult, notes: RollModeNotes): void {
  if (vis.mode === BLIND) {
    onRollDialog(config, root => vis.hiddenNpc ? setRollConfigSelectHiddenNpcBlind(root) : setRollConfigSelectBlind(root, notes.blind));
  } else if (vis.mode === GMROLL) {
    onRollDialog(config, root => setRollConfigSelectPrivate(root, notes.private));
  }
}

/** After the dialog: the mode the message is created with and the audience of the 3D dice. */
export function applyRollModeAfterDialog(rolls: unknown, message: RollMessageConfig | null | undefined, mode: string): void {
  if (message && typeof message === "object") message.rollMode = mode;
  if (Array.isArray(rolls)) for (const roll of rolls) { if (roll?.options) setDsnRollMode(roll, mode); }
}

/** The user id a message under creation is written by. */
export function messageAuthorId(msg: ChatMessage, data: ChatMessageCreateData | null | undefined, userId: string | undefined): string {
  const author = userId ?? data?.author ?? msg?.author?.id ?? game.user?.id ?? "";
  return typeof author === "object" ? author.id : author;
}

/** Addresses a chat message under creation as the resolved mode demands and marks it for the chat visibility rules. */
export function enforceMessageVisibility(msg: ChatMessage, mode: string, authorId: string, rollKind?: string): void {
  const recipients = buildMessageRecipients(mode, authorId);
  const update: Record<string, unknown> = { blind: recipients.blind, whisper: recipients.whisper };
  if (rollKind) update[`flags.${MOD}.rollKind`] = rollKind;
  if (recipients.bsrBlind) update[`flags.${MOD}.bsrBlind`] = true;
  if (recipients.bsrPrivate) update[`flags.${MOD}.bsrPrivate`] = true;
  msg.updateSource(update);
}

/**
 * A `preCreateChatMessage` handler failed after it had recognised its roll. The message then goes to the GMs as a
 * Blind GM roll instead of leaving with whatever mode it had, which could be public.
 */
export function failClosed(msg: ChatMessage, label: string, error: unknown): void {
  dbgWarn(label, error);
  try {
    const gmIds = ChatMessage.getWhisperRecipients("GM").map((user: User) => user.id);
    msg.updateSource({ blind: true, whisper: gmIds, [`flags.${MOD}.bsrBlind`]: true });
  } catch (e) {
    dbgWarn(`${label} | hiding the message after the error failed`, e);
  }
}
