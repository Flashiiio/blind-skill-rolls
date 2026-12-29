import { MOD } from "../../core/constants.js";
import { onSettingChange } from "../../core/settings/setting-events.js";
import { dbgWarn } from "../../debug/logger.js";
import { runAction } from "../../ui/run-action.js";
import { onEveryDocument } from "../../ui/windows.js";
import {
  FLAG_SCOPE, FLAG_KEY_REVEALED, FLAG_KEY_PERM_REVEALED, FLAG_KEY_MESSAGE_REVEALED,
  L, isGM, safeParse,
  resolveBaseActor, resolveActorFromKeys,
  isNpcPermanentlyRevealed
} from "./reveal-state.js";
import {
  attachKeys, applyMaskedName, installObserver,
  ensureToggleButton, updateButtonIcon, updatePermRevealBadge,
  refreshByKeys, toggleRevealFromLi, syncMaskingObservers
} from "./chat-masking.js";
import {
  forceRefreshCombatDock, refreshNativeCombatTracker,
  registerDockPatch,
  maskNativeCombatTracker, markRevealedInCombatTracker,
  addCombatTrackerToggleButtons
} from "./combat-tracker.js";
import { applyTargetNameMasking, installTargetNameObserver } from "./target-masking.js";

// ---- Permanent Reveal Toggle ----
/** Flips the actor's permanent reveal flag. The `updateActor` hook redraws cards, tracker, and Dock on every client. */
async function togglePermanentReveal(actor: Actor | null | undefined): Promise<void> {
  if (!actor) return;
  const base = resolveBaseActor(actor); if (!base) return;
  await base.setFlag(FLAG_SCOPE, FLAG_KEY_PERM_REVEALED, !isNpcPermanentlyRevealed(base));
}

// ---- Context-Menu Helpers ----
function getActorFromDirEntry(el: HTMLElement): Actor | null {
  const id = el?.dataset?.documentId ?? el?.dataset?.entryId ?? el?.dataset?.actorId;
  return id ? game.actors?.get?.(id) ?? null : null;
}

function getActorFromCombatantEntry(el: HTMLElement): Actor | null {
  const combatant = game.combat?.combatants?.get?.(el?.dataset?.combatantId!);
  return resolveBaseActor(combatant?.actor) ?? null;
}

function getActorFromChatEntry(el: HTMLElement): Actor | null {
  const keys: string[] = safeParse(el?.dataset?.bsrKeys || "[]", []);
  if (keys.length) { const a = resolveActorFromKeys(keys); if (a) return resolveBaseActor(a); }
  const messageId = el?.dataset?.messageId;
  if (messageId) {
    const msg = game.messages?.get?.(messageId);
    if (msg?.actor) return resolveBaseActor(msg.actor);
    if (msg?.speaker?.actor) return resolveBaseActor(game.actors?.get?.(msg.speaker.actor)) ?? null;
  }
  return null;
}

// ---- Context-Menus ----
Hooks.on("getActorContextOptions", (_app: unknown, menuItems: ContextMenuEntry[]) => {
  menuItems.push({
    label: L("BSR.NPC.Action.TogglePermanentReveal"),
    icon: '<i class="fa-solid fa-id-badge"></i>',
    visible: (el: HTMLElement) => { if (!game.user?.isGM) return false; const a = getActorFromDirEntry(el); return !!a && a.type !== "character"; },
    onClick: (_event: Event, el: HTMLElement) => { const a = getActorFromDirEntry(el); if (a) runAction(() => togglePermanentReveal(a)); }
  });
});

/** The combat tracker entry carries a marker, so a repeated hook call does not add it twice. */
interface TrackerMenuEntry extends ContextMenuEntry {
  _bsrPermReveal?: boolean;
}

function bsrCombatTrackerContextHandler(_app: unknown, menuItems: TrackerMenuEntry[]): void {
  if (menuItems.some((e: TrackerMenuEntry) => e._bsrPermReveal)) return;
  menuItems.push({
    _bsrPermReveal: true,
    label: L("BSR.NPC.Action.TogglePermanentReveal"),
    icon: '<i class="fa-solid fa-id-badge"></i>',
    visible: (el: HTMLElement) => { if (!game.user?.isGM) return false; const a = getActorFromCombatantEntry(el); return !!a && a.type !== "character"; },
    onClick: (_event: Event, el: HTMLElement) => { const a = getActorFromCombatantEntry(el); if (a) runAction(() => togglePermanentReveal(a)); }
  });
}

Hooks.on("getCombatTrackerContextOptions", bsrCombatTrackerContextHandler);

Hooks.on("getChatMessageContextOptions", (_app: unknown, menuItems: ContextMenuEntry[]) => {
  menuItems.push({
    label: L("BSR.NPC.Action.TogglePermanentReveal"),
    icon: '<i class="fa-solid fa-id-badge"></i>',
    visible: (el: HTMLElement) => { if (!game.user?.isGM) return false; const a = getActorFromChatEntry(el); return !!a && a.type !== "character"; },
    onClick: (_event: Event, el: HTMLElement) => { const a = getActorFromChatEntry(el); if (a) runAction(() => togglePermanentReveal(a)); }
  });
});

// ---- Chat Message Rendering ----
function applyChatMasking(message: ChatMessage, li: HTMLElement): void {
  try {
    applyTargetNameMasking(message, li);
    installTargetNameObserver(message, li);
    attachKeys(li, message);
    if (isGM()) ensureToggleButton(li);
    applyMaskedName(message, li);
    installObserver(li);
    updateButtonIcon(li);
    updatePermRevealBadge(li);
  } catch (e) {
    dbgWarn("npc-reveal | chat masking failed", e);
  }
}

Hooks.on("renderChatMessageHTML", applyChatMasking);
Hooks.on("dnd5e.renderChatMessage", applyChatMasking);

function refreshAllSurfaces(): void {
  refreshByKeys(null); forceRefreshCombatDock(); refreshNativeCombatTracker();
}

// ---- Ready Hook: Toggle-Handler, Settings-Listener ----
Hooks.once("ready", () => {
  // Chat cards also render outside the sidebar log (message popouts, popped-out log, notifications) and in detached windows.
  const onToggle = (ev: Event): void => {
    const a = (ev.target as HTMLElement)?.closest?.("a.bsr-toggle-name"); if (!a || !isGM()) return;
    // Not `instanceof KeyboardEvent`: an event of a detached window belongs to that window's own classes.
    if (ev.type === "keydown" && !["Enter", " "].includes((ev as KeyboardEvent).key)) return;
    const li = a.closest?.(".chat-message") as HTMLElement | null; if (!li) return;
    ev.preventDefault(); ev.stopPropagation();
    runAction(() => toggleRevealFromLi(li));
  };
  onEveryDocument(doc => {
    doc.addEventListener("click", onToggle, true);
    doc.addEventListener("keydown", onToggle, true);
  });

  onSettingChange(key => {
    if (key === `${MOD}.bsrNpcMaskDefault` || key === `${MOD}.bsrNpcNameReplacement`) {
      setTimeout(() => { syncMaskingObservers(); refreshAllSurfaces(); }, 50);
    }
  });

  setTimeout(refreshAllSurfaces, 50);
});

// ---- Token/Actor Update Hooks ----
Hooks.on("updateToken", (token: TokenDocument, diff: { flags?: Record<string, Record<string, unknown>> }) => {
  try {
    const fs = diff?.flags?.[FLAG_SCOPE];
    if (fs && Object.prototype.hasOwnProperty.call(fs, FLAG_KEY_REVEALED)) {
      const tid = token.id;
      const keys = [`tid:${tid}`];
      if (token.parent?.id) keys.push(`t:Scene.${token.parent.id}.Token.${tid}`);
      refreshByKeys(keys);
      forceRefreshCombatDock();
      refreshNativeCombatTracker();
    }
  } catch (e) { dbgWarn("npc-reveal | updateToken refresh failed", e); }
});

// The reveal flag lives on the token. When a revealed token is deleted, its cards would fall back to the placeholder
// although players have already read the name, so one client marks those cards as revealed: the GM who deleted the
// token, or the active GM when somebody else did.
Hooks.on("deleteToken", (token: TokenDocument, _options: unknown, userId: string) => {
  try {
    const responsible = game.users.get(userId)?.isGM ? userId : game.users.activeGM?.id;
    if (responsible !== game.user?.id) return;
    if (token.getFlag?.(FLAG_SCOPE, FLAG_KEY_REVEALED) !== true) return;
    const sceneId = token.parent?.id;
    const updates: Record<string, unknown>[] = [];
    game.messages?.forEach((message: ChatMessage) => {
      const speaker = message.speaker;
      if (speaker?.token !== token.id || (speaker.scene && sceneId && speaker.scene !== sceneId)) return;
      if (message.getFlag?.(FLAG_SCOPE, FLAG_KEY_MESSAGE_REVEALED) === true) return;
      updates.push({ _id: message.id, [`flags.${FLAG_SCOPE}.${FLAG_KEY_MESSAGE_REVEALED}`]: true });
    });
    if (updates.length) runAction(() => ChatMessage.updateDocuments(updates));
  } catch (e) { dbgWarn("npc-reveal | keeping the reveal of a deleted token failed", e); }
});

Hooks.on("updateActor", (_actor: unknown, diff: { flags?: Record<string, Record<string, unknown>> }) => {
  try {
    if (diff?.flags?.[FLAG_SCOPE] && Object.prototype.hasOwnProperty.call(diff.flags[FLAG_SCOPE], FLAG_KEY_PERM_REVEALED)) {
      refreshAllSurfaces();
    }
  } catch (e) { dbgWarn("npc-reveal | updateActor refresh failed", e); }
});

// ---- Native Combat Tracker Rendering ----
Hooks.on("renderCombatTracker", (_app: unknown, html: HTMLElement) => {
  try { maskNativeCombatTracker(html); } catch (e) { dbgWarn("maskNativeCombatTracker failed", e); }
  try { markRevealedInCombatTracker(html); } catch (e) { dbgWarn("markRevealedInCombatTracker failed", e); }
  try { addCombatTrackerToggleButtons(html); } catch (e) { dbgWarn("addCombatTrackerToggleButtons failed", e); }
});

// ---- Dock Integration ----
registerDockPatch();
