import { MOD } from "../core/constants.js";
import { onSettingChange } from "../core/settings/setting-events.js";
import { dbgWarn } from "../debug/logger.js";
import { rerenderChatMessages } from "../ui/chat-rerender.js";
import { hidesPublicGmRollDetails, isGmAuthored } from "../core/policy/chat-privacy.js";
import { isHtmlElement } from "../ui/windows.js";

const DETAIL_SELECTOR = [
  ".dice-roll .dice-formula",
  ".dice-roll .dice-tooltip",
  ".dice-roll .dice-tooltip-collapser",
  ".inline-roll .dice-tooltip",
  // dnd5e 6 compact rolls: the breakdown is a popover sibling of the roll button, the raw d20 sits inside the button.
  ".roll-breakdown",
  ".dice-roll .d20die"
].join(",");
// dnd5e marks a natural 20 or 1 on the total (classic roll) or on the roll button (compact roll).
const CRITICAL_SELECTOR = ".dice-roll.critical, .dice-roll.fumble, .dice-total.critical, .dice-total.fumble";
const LINKED_RESULT_SELECTOR = ".card-summary[data-message-id], .status[data-message-id]";
// Foundry inline roll results (`[[1d20 + 6]]` in chat text): the formula sits in both tooltip attributes, the whole roll in `data-roll`.
const INLINE_RESULT_SELECTOR = "a.inline-roll.inline-result";
const INLINE_RESULT_DETAIL_ATTRIBUTES = ["data-roll", "data-tooltip", "data-tooltip-text"];

/**
 * Whether an element shows a public GM roll. An embedded result of another message follows that message, whoever
 * wrote the card around it: dnd5e shows a GM's saving throw as a summary inside the player's usage card. A result
 * whose message cannot be resolved counts as a GM roll. Everything else follows the card itself.
 */
function belongsToGmRoll(element: Element, scope: Element, cardIsPublicGmRoll: boolean): boolean {
  const linked = element.closest<HTMLElement>(LINKED_RESULT_SELECTOR);
  if (!linked || !scope.contains(linked)) return cardIsPublicGmRoll;
  const message = game.messages.get(linked.dataset.messageId ?? "");
  return !message || (isGmAuthored(message) && !message.blind && !(message.whisper?.length > 0));
}

/**
 * Removes the marks of a natural 20 or 1: the result class and the doubled icon. Success or failure against a target
 * stays, with its single icon.
 */
function stripCriticalMarks(marked: HTMLElement): void {
  marked.classList.remove("critical", "fumble");
  const keep = marked.classList.contains("success") ? "fa-check" : marked.classList.contains("failure") ? "fa-xmark" : null;
  const icons = Array.from(marked.querySelectorAll<HTMLElement>(":scope > .icons > i"));
  icons.forEach((icon, index) => {
    if (!keep || index > 0) { icon.remove(); return; }
    icon.classList.remove("fa-check", "fa-xmark");
    icon.classList.add(keep);
  });
}

/**
 * Keeps only the total of an inline roll result. Foundry's document-level click handler rebuilds the dice breakdown
 * from `data-roll` and throws without it, so the stripped link is taken out of pointer interaction instead.
 */
function stripInlineResult(link: HTMLElement): void {
  for (const name of INLINE_RESULT_DETAIL_ATTRIBUTES) link.removeAttribute(name);
  link.classList.remove("expanded");
  link.style.pointerEvents = "none";
}

function stripGmRollDetails(scope: Element, cardIsPublicGmRoll: boolean): void {
  const isGmRoll = (element: Element): boolean => belongsToGmRoll(element, scope, cardIsPublicGmRoll);
  for (const node of Array.from(scope.querySelectorAll(DETAIL_SELECTOR))) {
    if (isGmRoll(node)) node.remove();
  }
  for (const link of scope.querySelectorAll<HTMLElement>(INLINE_RESULT_SELECTOR)) {
    if (isGmRoll(link)) stripInlineResult(link);
  }
  for (const marked of scope.querySelectorAll<HTMLElement>(CRITICAL_SELECTOR)) {
    if (isGmRoll(marked)) stripCriticalMarks(marked);
  }
  for (const roll of scope.querySelectorAll<HTMLElement>(".dice-roll")) {
    if (!isGmRoll(roll)) continue;
    roll.removeAttribute("popovertarget");
    roll.removeAttribute("popovertargetaction");
    const target = roll as HTMLElement & { popoverTargetElement?: Element | null };
    if ("popoverTargetElement" in target) target.popoverTargetElement = null;
  }
}

const isPublicCard = (html: Element): boolean => !html.classList.contains("blind") && !html.classList.contains("whisper");

function sanitize(message: ChatMessage, html: HTMLElement, label: string): void {
  try {
    if (!isHtmlElement(html) || !hidesPublicGmRollDetails()) return;
    stripGmRollDetails(html.querySelector(".message-content") ?? html, isGmAuthored(message) && isPublicCard(html));
  } catch (e) {
    dbgWarn(label, e);
  }
}

Hooks.on("renderChatMessageHTML", (message: ChatMessage, html: HTMLElement) => sanitize(message, html, "sanitize public GM roll"));
Hooks.on("dnd5e.renderChatMessage", (message: ChatMessage, html: HTMLElement) => sanitize(message, html, "sanitize public GM roll (dnd5e)"));

// Stripping removes nodes at render time, so rendered cards with public GM rolls need fresh HTML when the policy changes.
onSettingChange(key => {
  try {
    if (game.user?.isGM) return;
    if (key !== `${MOD}.bsrSanitizePublicGm` && key !== `${MOD}.bsrTrustedSeeDetails`) return;
    rerenderChatMessages((message, element) =>
      !!element.querySelector(LINKED_RESULT_SELECTOR)
      || (isGmAuthored(message) && isPublicCard(element)
        && (message.rolls?.length > 0 || !!element.querySelector(".dice-roll, .inline-roll"))));
  } catch (e) {
    dbgWarn("sanitize public GM roll (settings refresh)", e);
  }
});
