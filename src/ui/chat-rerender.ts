import { dbgWarn } from "../debug/logger.js";
import { queryAllWindows } from "./windows.js";

interface ChatCardRenderer {
  renderMessage(message: ChatMessage): Promise<HTMLElement>;
}

const modifiedTime = (message: ChatMessage): number => Number(message._stats?.modifiedTime ?? 0);

/**
 * Replace one rendered log card with fresh HTML, keeping the ephemeral state ChatLog#rerenderMessage keeps.
 * Only used where ChatLog#updateMessage would insert the card into a log that has not loaded it.
 */
async function replaceLogCard(message: ChatMessage, existing: HTMLElement): Promise<void> {
  const renderer = ui.chat?.constructor as unknown as Partial<ChatCardRenderer> | undefined;
  if (typeof renderer?.renderMessage !== "function") return;
  const renderedAt = modifiedTime(message);
  const replacement = await renderer.renderMessage(message);
  // Foundry removes a deleted message's card only after a 100 ms animation. A card replaced in that time would stay
  // in the log without a document, so a message that was deleted while rendering is left to that removal.
  if (!existing.isConnected || existing.classList.contains("deleting") || !game.messages?.get(message.id)) return;
  // The message changed while this card rendered: Foundry's own update renders the newer state through its queue, and
  // replacing the card now would leave the older one in the log.
  if (modifiedTime(message) !== renderedAt) return;
  const expanded = Array.from(existing.querySelectorAll('[data-action="expandRoll"]'), roll => roll.classList.contains("expanded"));
  replacement.querySelectorAll('[data-action="expandRoll"]').forEach((roll, index) => roll.classList.toggle("expanded", expanded[index] ?? false));
  replacement.hidden = existing.hidden;
  replacement.style.opacity = existing.style.opacity;
  existing.replaceWith(replacement);
}

/**
 * Request fresh HTML for chat cards that are currently rendered anywhere, in the main window or a detached one
 * (sidebar log, popped-out log, notifications, single-message popouts).
 * Only messages accepted by the predicate are re-rendered; the chat log itself is not rebuilt.
 */
export function rerenderChatMessages(predicate: (message: ChatMessage, element: HTMLElement) => boolean): void {
  const sidebar = ui.chat?.element ?? null;
  const popout = ui.chat?.popout?.rendered ? ui.chat.popout : null;
  const popoutLog = popout?.element ?? null;
  const selected = new Map<string, { message: ChatMessage; sidebarCards: HTMLElement[]; inPopoutLog: boolean }>();
  for (const element of queryAllWindows(".chat-message[data-message-id]")) {
    const id = element.dataset.messageId;
    if (!id) continue;
    let entry = selected.get(id);
    if (!entry) {
      const message = game.messages?.get(id);
      if (!message || !predicate(message, element)) continue;
      entry = { message, sidebarCards: [], inPopoutLog: false };
      selected.set(id, entry);
    }
    if (sidebar?.contains(element)) entry.sidebarCards.push(element);
    else if (popoutLog?.contains(element)) entry.inPopoutLog = true;
  }
  const failed = (error: unknown): void => dbgWarn("chat-rerender | re-render failed", error);
  for (const { message, sidebarCards, inPopoutLog } of selected.values()) {
    try {
      // The sidebar log and the popped-out log load their batches independently, and ChatLog#updateMessage inserts a
      // message into every log that does not show it yet. Each log is therefore only asked for cards it has loaded.
      if (sidebarCards.length > 0 && (!popoutLog || inPopoutLog)) void ui.chat?.updateMessage?.(message)?.catch(failed);
      else if (sidebarCards.length > 0) for (const card of sidebarCards) void replaceLogCard(message, card).catch(failed);
      else if (inPopoutLog) void popout?.updateMessage?.(message)?.catch(failed);
      for (const app of Object.values(message.apps ?? {})) void Promise.resolve(app?.render?.()).catch(failed);
    } catch (error) {
      failed(error);
    }
  }
}
