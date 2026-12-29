import { dbgWarn } from "../../debug/logger.js";
import { queryAllWindows } from "../../ui/windows.js";
import { installTargetNameObserver, maskNamesInText, refreshTargetNames, removeTargetNameObserver } from "./target-masking.js";
import { FLAG_SCOPE, FLAG_KEY_REVEALED, maskLabel, L, isGM, uniq, safeParse, resolveActorFromKeys, resolveTokenFromKeys, isPureGMRoll, isRevealedForKeys, isNpcPermanentlyRevealed, isNpcRevealed, viewerSeesRealName, nameToggleIcon, isMaskingEnabled } from "./reveal-state.js";
// ---- Key-Attachment ----
export function attachKeys(li, message) {
    if (!li || !message)
        return;
    const keys = [];
    const speaker = message?.speaker ?? {};
    const actorDoc = message?.getAssociatedActor?.() ?? message?.speakerActor ?? message?.actor ?? null;
    const actorId = actorDoc?.id || speaker.actor || null;
    const tokenId = speaker.token || null;
    const headerTarget = li.querySelector(".message-header [data-token-uuid], .message-header [data-actor-uuid], .message-header a.avatar[data-uuid]");
    const uuidFromHeader = headerTarget?.dataset.tokenUuid ?? headerTarget?.dataset.actorUuid ?? headerTarget?.dataset.uuid ?? "";
    const sceneId = speaker.scene ?? canvas?.scene?.id ?? null;
    const tokenUuid = message?.getAssociatedToken?.()?.uuid ?? ((tokenId && sceneId) ? `Scene.${sceneId}.Token.${tokenId}` : "");
    if (actorId)
        keys.push(`aid:${actorId}`, `a:Actor.${actorId}`);
    if (tokenId)
        keys.push(`tid:${tokenId}`);
    if (tokenUuid)
        keys.push(`t:${tokenUuid}`);
    if (uuidFromHeader)
        keys.push(`u:${uuidFromHeader}`);
    if (keys.length)
        li.dataset.bsrKeys = JSON.stringify(uniq(keys));
}
// ---- DOM-Helpers ----
function findTitleNode(li) {
    return li?.querySelector?.(".message-header .name-stacked .title")
        ?? li?.querySelector?.(".message-header .message-sender") ?? null;
}
/**
 * Writes the name into the card header and masks or restores it in the flavor text, which can name the speaker too
 * (Foundry's initiative roll: "<name> rolls for Initiative!").
 */
function setTitle(li, el, value, masked, names) {
    try {
        if (!el || typeof value !== "string")
            return;
        li.dataset.bsrGuard = "1";
        if (el.textContent !== value)
            el.textContent = value;
        for (const portrait of li.querySelectorAll(".message-header .avatar img, .message-header .avatar video")) {
            if (portrait.getAttribute("alt") !== value)
                portrait.setAttribute("alt", value);
        }
        for (const flavor of li.querySelectorAll(".message-header .flavor-text"))
            maskNamesInText(flavor, masked, names);
        requestAnimationFrame(() => { delete li.dataset.bsrGuard; });
    }
    catch (e) {
        dbgWarn("npc-reveal | writing the card name failed", e);
    }
}
// ---- Masking ----
// The unmasked speaker name stays out of the DOM: a player's card may show the placeholder while this name is still needed for a later reveal.
const realNames = new WeakMap();
function realNameOf(msg, li, titleEl) {
    const known = realNames.get(li);
    if (known)
        return known;
    const real = String(msg?.speaker?.alias || msg?.getAssociatedActor?.()?.name || titleEl.textContent || "").trim();
    if (real)
        realNames.set(li, real);
    return real;
}
export function applyMaskedName(msg, li) {
    // A card whose content this user may not see names the author, not the speaker (Foundry and dnd5e do that on
    // purpose). Its header stays as rendered: neither the speaker's name nor the placeholder belongs there.
    if (msg?.isContentVisible === false)
        return;
    const titleEl = findTitleNode(li);
    if (!titleEl)
        return;
    const keys = safeParse(li.dataset.bsrKeys || "[]", []);
    const realName = realNameOf(msg, li, titleEl);
    const shown = realName || titleEl.textContent || "";
    if (isPureGMRoll(keys, msg)) {
        setTitle(li, titleEl, shown, false, []);
        return;
    }
    if (!keys.length)
        return;
    const actor = resolveActorFromKeys(keys);
    if (actor?.type === "character" || viewerSeesRealName(actor) || isRevealedForKeys(keys, msg)) {
        setTitle(li, titleEl, shown, false, []);
    }
    else {
        setTitle(li, titleEl, maskLabel(), true, [realName, resolveTokenFromKeys(keys)?.name ?? "", actor?.name ?? ""]);
    }
}
// ---- Observer ----
// A removed card and its observer are collected together: a MutationObserver does not keep its target alive.
const nameObservers = new WeakMap();
/** Keeps the masked name in place when another module rewrites the card header. Only needed while masking is on. */
export function installObserver(li) {
    if (!li || nameObservers.has(li) || !isMaskingEnabled())
        return;
    const header = li.querySelector?.(".message-header");
    if (!header)
        return;
    const mutation = new MutationObserver(() => {
        if (li.dataset.bsrGuard)
            return;
        if (!li.isConnected) {
            removeObserver(li);
            return;
        }
        applyMaskedName(game.messages?.get?.(li.dataset.messageId), li);
        updateButtonIcon(li);
    });
    mutation.observe(header, { subtree: true, childList: true, characterData: true });
    nameObservers.set(li, mutation);
}
export function removeObserver(li) {
    nameObservers.get(li)?.disconnect();
    nameObservers.delete(li);
}
/** Installs the name observers on every rendered card when masking is on, and removes them when it is off. */
export function syncMaskingObservers() {
    const enabled = isMaskingEnabled();
    for (const li of queryAllWindows(".chat-message[data-message-id]")) {
        if (enabled) {
            installTargetNameObserver(game.messages?.get?.(li.dataset.messageId ?? ""), li);
            installObserver(li);
        }
        else {
            removeTargetNameObserver(li);
            removeObserver(li);
        }
    }
}
// ---- Toggle-Button ----
/** The name toggle flips a token flag. It is only offered where that changes what players see. */
function offersNameToggle(li) {
    try {
        if (!game.settings.get(FLAG_SCOPE, "bsrNpcMaskDefault"))
            return false;
    }
    catch {
        return false;
    }
    const keys = safeParse(li.dataset.bsrKeys || "[]", []);
    const msg = game.messages?.get?.(li.dataset.messageId);
    if (isPureGMRoll(keys, msg))
        return false;
    // Cards without a resolvable token only offer the permanent reveal in the context menu.
    const token = resolveTokenFromKeys(keys);
    if (!token)
        return false;
    const actor = token.actor ?? resolveActorFromKeys(keys);
    if (actor?.type === "character")
        return false;
    // A permanent reveal outranks the token flag, so the toggle would change the flag without any visible effect.
    return !isNpcPermanentlyRevealed(actor);
}
/** Adds the GM's name toggle to a card, or removes it when it no longer applies (masking off, permanent reveal). */
export function ensureToggleButton(li) {
    if (!isGM())
        return;
    const headerMeta = li?.querySelector?.(".message-header .message-metadata");
    if (!headerMeta)
        return;
    if (!offersNameToggle(li)) {
        headerMeta.querySelector("a.bsr-toggle-name")?.remove();
        return;
    }
    if (headerMeta.querySelector?.("a.bsr-toggle-name"))
        return;
    const a = li.ownerDocument.createElement("a");
    a.className = "bsr-toggle-name bsr-meta-icon";
    a.dataset.action = "bsr-toggle-name";
    a.setAttribute("role", "button");
    a.tabIndex = 0;
    const toggleLabel = L("BSR.NPC.Action.ToggleNameVisibility");
    a.setAttribute("aria-label", toggleLabel);
    a.setAttribute("title", toggleLabel);
    const i = li.ownerDocument.createElement("i");
    i.className = nameToggleIcon(false);
    a.appendChild(i);
    headerMeta.insertBefore(a, headerMeta.firstChild);
}
// ---- Button-Icon ----
export function updateButtonIcon(li) {
    const btn = li?.querySelector?.("a.bsr-toggle-name i");
    if (!btn)
        return;
    const keys = safeParse(li.dataset.bsrKeys || "[]", []);
    const revealed = isRevealedForKeys(keys, game.messages?.get?.(li.dataset.messageId ?? ""));
    btn.className = nameToggleIcon(revealed);
    const wrap = btn.closest("a.bsr-toggle-name");
    if (wrap) {
        const label = revealed ? L("BSR.NPC.Action.HideName") : L("BSR.NPC.Action.RevealName");
        wrap.setAttribute("aria-label", label);
        wrap.setAttribute("title", label);
    }
}
// ---- Perm-Reveal-Badge ----
export function updatePermRevealBadge(li) {
    if (!isGM())
        return;
    if (!isMaskingEnabled()) {
        li?.querySelectorAll?.(".bsr-perm-badge")?.forEach(b => b.remove());
        return;
    }
    const keys = safeParse(li?.dataset?.bsrKeys || "[]", []);
    const actor = resolveActorFromKeys(keys);
    const existing = li?.querySelector?.(".message-header .bsr-perm-badge");
    if (actor && actor.type !== "character" && isNpcPermanentlyRevealed(actor)) {
        if (!existing) {
            const headerMeta = li?.querySelector?.(".message-header .message-metadata");
            if (headerMeta) {
                const badge = li.ownerDocument.createElement("i");
                badge.className = "fa-solid fa-eye bsr-perm-badge bsr-meta-icon";
                badge.title = L("BSR.NPC.Label.PermRevealedIndicator");
                badge.setAttribute("aria-label", badge.title);
                headerMeta.insertBefore(badge, headerMeta.firstChild);
            }
        }
    }
    else {
        if (existing)
            existing.remove();
    }
}
// ---- Refresh ----
export function refreshByKeys(filterKeys = null) {
    refreshTargetNames();
    for (const li of queryAllWindows(".chat-message[data-message-id]")) {
        const keys = safeParse(li.dataset.bsrKeys || "[]", []);
        if (!keys.length)
            continue;
        if (filterKeys && !keys.some(k => filterKeys.includes(k)))
            continue;
        applyMaskedName(game.messages?.get?.(li.dataset.messageId), li);
        ensureToggleButton(li);
        updateButtonIcon(li);
        updatePermRevealBadge(li);
    }
}
// ---- Toggle Actions ----
/** Flips the token's reveal flag. The `updateToken` hook redraws cards, tracker, and Dock on every client. */
export async function toggleRevealFromLi(li) {
    const keys = safeParse(li.dataset.bsrKeys || "[]", []);
    const token = resolveTokenFromKeys(keys);
    if (!token)
        return;
    const actor = token.actor ?? resolveActorFromKeys(keys);
    if (isNpcPermanentlyRevealed(actor))
        return;
    // Toggle what players currently see, not the raw flag: an unset flag follows the masking default.
    await token.setFlag(FLAG_SCOPE, FLAG_KEY_REVEALED, !isNpcRevealed(actor, token));
}
