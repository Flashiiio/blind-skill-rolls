import { MOD } from "../core/constants.js";
import { L } from "../core/i18n.js";
import { isAddressedToMe, isGmAuthored, shouldHideForeignSecrets, whisperIds } from "../core/policy/chat-privacy.js";
import { getRollMetadata, isDeathSaveMessage } from "../core/policy/roll-classification.js";
import { onSettingChange } from "../core/settings/setting-events.js";
import { dbgWarn, dbgDebug } from "../debug/logger.js";
import { installAudioPatches, registerAudioHooks } from "./audio-suppression.js";
import { redactRollResults } from "./chat-redaction.js";
import { releaseCardHiddenByMidi } from "../integrations/midi-qol/midi-common.js";
import { rerenderChatMessages } from "../ui/chat-rerender.js";
import { isHtmlElement, onEveryDocument, queryAllWindows } from "../ui/windows.js";
/** Collapses a card completely for the viewing player; the rule is in `style.css`. */
const HIDDEN_MESSAGE_CLASS = "bsr-hidden-msg";
/** Marks a card BSR hides on this client; the rule is in `style.css`. Only this marker is ever taken back. */
const HIDDEN_ATTRIBUTE = "data-bsr-hidden";
const VISIBILITY_RECHECK_DELAY_MS = 200;
const POST_FRAME_ENFORCE_MS = 50;
const isSecret = (m) => !!m?.blind || (Array.isArray(m?.whisper) && m.whisper.length > 0);
const isBsrBlind = (m) => {
    if (m?.blind)
        return true;
    try {
        return !!m?.flags?.['blind-skill-rolls']?.bsrBlind;
    }
    catch {
        return false;
    }
};
const isBsrPrivate = (m) => {
    try {
        return !!m?.flags?.['blind-skill-rolls']?.bsrPrivate;
    }
    catch {
        return false;
    }
};
const isBsrSecret = (m) => isBsrBlind(m) || isBsrPrivate(m);
const isRevealedToCurrentUser = (m) => {
    if (game.user?.isGM)
        return false;
    const me = String(game.user?.id ?? "");
    const author = String(m?.author?.id ?? m?.author ?? "");
    if (!me || author !== me)
        return false;
    try {
        return !!m?.getFlag?.(MOD, "revealedToRoller");
    }
    catch {
        return false;
    }
};
function readChangedValue(changed, path) {
    if (changed && typeof changed === "object" && path in changed)
        return changed[path];
    let cursor = changed;
    for (const part of path.split(".")) {
        if (!cursor || typeof cursor !== "object" || !(part in cursor))
            return undefined;
        cursor = cursor[part];
    }
    return cursor;
}
function isPublicRevealUpdate(message, changed) {
    if (!isBsrSecret(message))
        return false;
    if (!isSecret(message))
        return false;
    const nextBlind = readChangedValue(changed, "blind");
    const nextWhisper = readChangedValue(changed, "whisper");
    if (nextBlind === undefined && nextWhisper === undefined)
        return false;
    const effectiveBlind = nextBlind === undefined ? !!message?.blind : nextBlind === true;
    const effectiveWhisper = Array.isArray(nextWhisper) ? nextWhisper : whisperIds(message);
    return effectiveBlind === false && Array.isArray(effectiveWhisper) && effectiveWhisper.length === 0;
}
function clearBsrSecretFlags(changed) {
    changed.flags ??= {};
    changed.flags[MOD] = { ...(changed.flags[MOD] ?? {}), bsrBlind: false, bsrPrivate: false, revealedToRoller: false };
}
function applyClientSecretClasses(el, message) {
    const revealedToMe = isBsrBlind(message) && isRevealedToCurrentUser(message);
    if (revealedToMe) {
        el.classList.remove(HIDDEN_MESSAGE_CLASS);
        el.classList.remove("blind");
        el.classList.add("whisper");
        return;
    }
    if (isBsrBlind(message) && !message?.blind && !el.classList.contains("blind")) {
        el.classList.remove("whisper");
        el.classList.add("blind");
    }
    if (isBsrPrivate(message) && !el.classList.contains("whisper")) {
        el.classList.remove("blind");
        el.classList.add("whisper");
    }
}
// A message whose author no longer exists counts as a GM's, so its secrets stay hidden on player clients.
const isGmAuthor = (m) => isGmAuthored(m);
function shouldHideForMe(m) {
    if (game.user.isGM)
        return false;
    const bsrSecret = isBsrSecret(m);
    if (!isSecret(m) && !bsrSecret)
        return false;
    if (isGmAuthor(m)) {
        if (bsrSecret)
            return true;
        return !isAddressedToMe(m);
    }
    if (isBsrBlind(m) && !isAddressedToMe(m))
        return true;
    if (isAddressedToMe(m))
        return false;
    // Foundry never shows a foreign text whisper. `hideForeignSecrets` only decides about foreign secret rolls.
    if (!carriesRoll(m))
        return true;
    return shouldHideForeignSecrets();
}
const carriesRoll = (m) => m?.isRoll === true || (Array.isArray(m?.rolls) && m.rolls.length > 0);
// ---- ChatMessage.isContentVisible override for Reveal-to-Roller ----
let _contentVisibilityPatched = false;
function patchIsContentVisible() {
    if (_contentVisibilityPatched)
        return;
    try {
        let contentTarget = ChatMessage.prototype;
        let contentDesc;
        while (contentTarget && !contentDesc) {
            contentDesc = Object.getOwnPropertyDescriptor(contentTarget, 'isContentVisible');
            if (!contentDesc)
                contentTarget = Object.getPrototypeOf(contentTarget);
        }
        if (!contentDesc?.get || !contentTarget) {
            dbgWarn("chat-visibility | ChatMessage.isContentVisible getter not found – reveal-to-roller content override skipped");
            return;
        }
        const origContentGet = contentDesc.get;
        Object.defineProperty(contentTarget, 'isContentVisible', {
            get() {
                const orig = origContentGet.call(this);
                if (orig)
                    return true;
                if (this.blind && !game.user?.isGM) {
                    const meStr = String(game.user?.id ?? '');
                    const authorStr = String(this.author?.id ?? this.author ?? '');
                    if (meStr && authorStr === meStr) {
                        try {
                            if (this.getFlag?.(MOD, "revealedToRoller"))
                                return true;
                        }
                        catch { /* ignore */ }
                    }
                }
                return false;
            },
            configurable: true,
            enumerable: contentDesc.enumerable ?? true
        });
        _contentVisibilityPatched = true;
        dbgDebug("chat-visibility | patched ChatMessage.isContentVisible for reveal-to-roller");
    }
    catch (e) {
        dbgWarn("chat-visibility | failed to patch ChatMessage.isContentVisible", e);
    }
}
/**
 * A message this client hides must not announce itself: Foundry's `ChatLog#notify` lights the pip on the chat tab,
 * posts the notification card, and plays the message's sound. On player clients it is skipped for hidden messages.
 */
function patchChatNotifications() {
    try {
        const proto = ui.chat?.constructor?.prototype;
        const original = proto?.notify;
        if (!proto || typeof original !== "function" || original._bsrWrapped)
            return;
        const wrapped = function (message, options) {
            let hidden = false;
            try {
                hidden = shouldHideForMe(message);
            }
            catch (e) {
                dbgWarn("chat-visibility | notification check failed", e);
            }
            return hidden ? undefined : original.call(this, message, options);
        };
        wrapped._bsrWrapped = true;
        proto.notify = wrapped;
    }
    catch (e) {
        dbgWarn("chat-visibility | failed to wrap ChatLog.notify", e);
    }
}
// ---- CSS-Guard ----
// The rule that keeps secret cards hidden until BSR releases them is in `style.css`; it applies while the document's
// root element carries this attribute. A detached window has a document of its own and gets the attribute too.
function applyCssGuard() {
    if (!game?.user)
        return;
    const on = !game.user.isGM;
    for (const doc of guardedDocuments) {
        if (!doc.defaultView) {
            guardedDocuments.delete(doc);
            continue;
        }
        if (on)
            doc.documentElement.setAttribute("data-bsr-hide", "1");
        else
            doc.documentElement.removeAttribute("data-bsr-hide");
    }
}
const guardedDocuments = new Set([document]);
// ---- DOM roots ----
const getSidebarRoot = () => {
    const el = ui?.chat?.element;
    if (!isHtmlElement(el))
        return null;
    return el.querySelector("ol.chat-log, .chat-log") ?? el;
};
/**
 * Every place besides the sidebar that shows chat cards: the popped-out chat log (an element with the id
 * `chat-popout`) and single-message popouts (`ChatPopout`, class `chat-popout`), in the main and in detached windows.
 */
function popoutLogs() {
    const out = new Set();
    const poppedOutLog = ui.chat?.popout?.element;
    if (isHtmlElement(poppedOutLog))
        out.add(poppedOutLog.querySelector("ol.chat-log, .chat-log") ?? poppedOutLog);
    for (const cont of queryAllWindows("#chat-popout, .chat-popout .window-content")) {
        out.add(cont.querySelector("ol.chat-log, .chat-log") ?? cont);
    }
    return Array.from(out);
}
const allRoots = () => Array.from(new Set([getSidebarRoot(), ...popoutLogs()].filter(Boolean)));
/** The rendered cards of a message in every chat log and popout. */
function cardsOf(messageId) {
    return allRoots().flatMap(root => Array.from(root.querySelectorAll(`li.chat-message[data-message-id="${messageId}"]`)));
}
/** Hides a card on this client, or takes BSR's own hiding back. Another module's inline style is never touched. */
function setHidden(li, hidden) {
    if (hidden) {
        li.removeAttribute("data-bsr-visible");
        li.setAttribute(HIDDEN_ATTRIBUTE, "1");
    }
    else {
        li.removeAttribute(HIDDEN_ATTRIBUTE);
        li.setAttribute("data-bsr-visible", "1");
    }
}
// ---- Visibility marking ----
function markVisibility(li, msg) {
    try {
        applyClientSecretClasses(li, msg);
        const hidden = shouldHideForMe(msg);
        setHidden(li, hidden);
        // Runs after the render hooks of all modules, so MidiQOL's own hiding is in place by now.
        if (!hidden && !game.user?.isGM && isBsrBlind(msg) && msg.author?.id === game.user?.id)
            releaseCardHiddenByMidi(li);
    }
    catch (e) {
        dbgWarn("chat-visibility | markVisibility failed", e);
        // Without the release marker the injected rule keeps a secret card hidden on player clients.
        if (!game.user?.isGM)
            li.removeAttribute("data-bsr-visible");
    }
}
function sweepRoot(root) {
    if (!root)
        return;
    for (const li of root.querySelectorAll("li.chat-message")) {
        const id = li.dataset?.messageId;
        if (!id) {
            if (li.classList.contains("whisper") || li.classList.contains("blind"))
                li.removeAttribute("data-bsr-visible");
            continue;
        }
        const msg = game.messages?.get?.(id);
        if (!msg) {
            if (li.classList.contains("whisper") || li.classList.contains("blind"))
                li.removeAttribute("data-bsr-visible");
            continue;
        }
        markVisibility(li, msg);
    }
}
const sweepAllRoots = () => allRoots().forEach(sweepRoot);
// ---- Deferred sweep ----
let _sweepScheduled = false;
let _sweepGlobal = false;
const _sweepRoots = new Set();
/** Sweeps the given log in the next frame, or every log when called without one. */
function deferredSweep(root) {
    if (root)
        _sweepRoots.add(root);
    else
        _sweepGlobal = true;
    if (_sweepScheduled)
        return;
    _sweepScheduled = true;
    requestAnimationFrame(() => {
        const roots = _sweepGlobal ? allRoots() : Array.from(_sweepRoots);
        _sweepScheduled = false;
        _sweepGlobal = false;
        _sweepRoots.clear();
        roots.forEach(sweepRoot);
    });
}
/**
 * Foundry's chat log can render a message twice. After a message this client never showed (a whisper it cannot see)
 * was deleted, the log's marker for its oldest loaded message points at nothing, and the next batch render prepends
 * every message again. Deleting such a message later removes only one of the two cards; the other stays without a
 * document, and Foundry's own context menu throws on it. A second copy is therefore dropped as soon as it appears.
 * The later card in the log is the one in the right place and stays. Returns true when `card` itself was removed.
 */
function dropEarlierCopies(card) {
    const id = card.dataset.messageId;
    const log = card.parentElement;
    if (!id || !log)
        return false;
    const copies = [];
    for (const el of log.children)
        if (isHtmlElement(el) && el.dataset.messageId === id && el.matches("li.chat-message"))
            copies.push(el);
    if (copies.length < 2)
        return false;
    const keep = copies[copies.length - 1];
    for (const copy of copies)
        if (copy !== keep)
            copy.remove();
    dbgDebug(`chat-visibility | dropped ${copies.length - 1} duplicate card(s) of message ${id}`);
    return keep !== card;
}
// ---- Shared observer callback ----
function onChatNodesAdded(mutations) {
    for (const mut of mutations)
        for (const n of mut.addedNodes) {
            if (!isHtmlElement(n))
                continue;
            if (n.matches?.("li.chat-message")) {
                if (dropEarlierCopies(n))
                    continue;
                const id = n.dataset?.messageId;
                const msg = id ? game.messages?.get?.(id) : null;
                msg ? markVisibility(n, msg) : n.removeAttribute("data-bsr-visible");
                continue;
            }
            for (const li of (n.querySelectorAll?.("li.chat-message") ?? [])) {
                if (isHtmlElement(li) && dropEarlierCopies(li))
                    continue;
                const id = li.dataset?.messageId;
                const msg = id ? game.messages?.get?.(id) : null;
                msg ? markVisibility(li, msg) : li.removeAttribute("data-bsr-visible");
            }
        }
}
function createChatObserver(root) {
    const obs = new MutationObserver(onChatNodesAdded);
    obs.observe(root, { childList: true, subtree: true });
    deferredSweep(root);
    return obs;
}
// ---- Sidebar observer ----
let sidebarObserver = null;
function observeSidebar() {
    if (sidebarObserver)
        sidebarObserver.disconnect();
    const root = getSidebarRoot();
    if (!root)
        return;
    sidebarObserver = createChatObserver(root);
}
// ---- Popout observers ----
const popoutObservers = new WeakMap();
Hooks.on("renderChatPopout", (_app, html) => {
    if (game.user.isGM)
        return;
    const root = isHtmlElement(html) ? html : null;
    if (!root)
        return;
    const logEl = root.querySelector?.("ol.chat-log") ?? root.querySelector?.(".chat-log") ?? root;
    const prev = popoutObservers.get(logEl);
    if (prev)
        try {
            prev.disconnect();
        }
        catch { /* ignore */ }
    popoutObservers.set(logEl, createChatObserver(logEl));
});
// ---- Blind-Roller-Chat-Masking classification ----
function isSavingThrowMessage(message) {
    try {
        const bsrKind = message?.flags?.[MOD]?.rollKind ?? message?.getFlag?.(MOD, "rollKind");
        if (bsrKind === "save")
            return true;
        if (bsrKind === "abilityCheck" || bsrKind === "skill")
            return false;
        const { type: rollType, ability, skill, tool } = getRollMetadata(message);
        const isDeath = isDeathSaveMessage(message);
        if (isDeath || skill || tool)
            return false;
        return rollType === "save" || (!!ability && !rollType);
    }
    catch {
        return false;
    }
}
function isAbilityCheckMessage(message) {
    try {
        const bsrKind = message?.flags?.[MOD]?.rollKind ?? message?.getFlag?.(MOD, "rollKind");
        if (bsrKind === "abilityCheck")
            return true;
        if (bsrKind === "save" || bsrKind === "skill")
            return false;
        const { type: rollType, ability, skill, tool } = getRollMetadata(message);
        const isDeath = isDeathSaveMessage(message);
        if (isDeath || skill || tool)
            return false;
        return rollType === "ability" || rollType === "check" || (!!ability && !rollType);
    }
    catch {
        return false;
    }
}
function blindRollerHideSetting(message) {
    return isDeathSaveMessage(message) ? "blindRollersDeathSaveChat"
        : isSavingThrowMessage(message) ? "blindRollersSaveChat"
            : isAbilityCheckMessage(message) ? "blindRollersAbilityChat" : "blindRollersChat";
}
function shouldHideBlindRollerCard(message) {
    if (game.user?.isGM || message.author?.id !== game.user?.id || !isBsrBlind(message) || isRevealedToCurrentUser(message))
        return false;
    return game.settings.get(MOD, blindRollerHideSetting(message)) === true;
}
// ---- GM marker: blind roll cards that are hidden from the player who rolled them ----
const HIDDEN_FROM_ROLLER_CLASS = "bsr-hidden-from-roller";
/** Viewer-independent: a player's blind roll whose card the matching "hide from the roller" option hides from that player. */
function isHiddenFromItsRoller(message) {
    if (!isBsrBlind(message) || isGmAuthor(message))
        return false;
    try {
        if (message?.getFlag?.(MOD, "revealedToRoller"))
            return false;
    }
    catch { /* ignore */ }
    return game.settings.get(MOD, blindRollerHideSetting(message)) === true;
}
function markHiddenFromRoller(html, message) {
    const hidden = isHiddenFromItsRoller(message);
    html.classList.toggle(HIDDEN_FROM_ROLLER_CLASS, hidden);
    if (hidden)
        html.setAttribute("data-bsr-hidden-label", `🔒 ${L("BSR.Chat.Label.HiddenFromRoller")}`);
    else
        html.removeAttribute("data-bsr-hidden-label");
}
/** The marker is a reversible class and attribute, so a settings change only needs this pass on GM clients, not fresh HTML. */
function refreshHiddenFromRollerMarkers() {
    for (const card of queryAllWindows(".chat-message[data-message-id]")) {
        const message = game.messages.get(card.dataset.messageId ?? "");
        if (message)
            markHiddenFromRoller(card, message);
    }
}
function shouldRedactResults(message) {
    if (game.user?.isGM || isRevealedToCurrentUser(message))
        return false;
    if (isBsrBlind(message))
        return true;
    if (isBsrPrivate(message))
        return message.author?.id !== game.user?.id;
    return isSecret(message) && !isAddressedToMe(message);
}
const hiddenLinkedDisplays = new WeakMap();
function applyLinkedResultPrivacy(html) {
    if (game.user?.isGM)
        return;
    for (const result of html.querySelectorAll(".card-summary[data-message-id], .status[data-message-id]")) {
        const message = game.messages.get(result.dataset.messageId ?? "");
        if (!message)
            continue;
        if (shouldHideForMe(message) || shouldHideBlindRollerCard(message)) {
            if (!hiddenLinkedDisplays.has(result))
                hiddenLinkedDisplays.set(result, result.style.getPropertyValue("display"));
            result.style.setProperty("display", "none", "important");
        }
        else if (hiddenLinkedDisplays.has(result)) {
            const previous = hiddenLinkedDisplays.get(result);
            if (previous)
                result.style.setProperty("display", previous);
            else
                result.style.removeProperty("display");
            hiddenLinkedDisplays.delete(result);
        }
        if (shouldRedactResults(message))
            redactRollResults(result, message);
    }
}
function refreshLinkedResultCards(message, changed) {
    const bsrPath = `flags.${MOD}`;
    const privacyChanged = readChangedValue(changed, "blind") !== undefined || readChangedValue(changed, "whisper") !== undefined
        || readChangedValue(changed, bsrPath) !== undefined
        || (!!changed && typeof changed === "object" && Object.keys(changed).some(key => key.startsWith(`${bsrPath}.`)));
    if (!privacyChanged)
        return;
    const parents = new Map();
    for (const result of queryAllWindows(".card-summary[data-message-id], .status[data-message-id]")) {
        if (result.dataset.messageId !== message.id)
            continue;
        const root = result.closest(".chat-message[data-message-id]");
        const parent = root?.dataset.messageId ? game.messages.get(root.dataset.messageId) : null;
        if (!root || !parent || parent.id === message.id)
            continue;
        applyLinkedResultPrivacy(root);
        parents.set(parent.id, parent);
    }
    // Fresh HTML per distinct parent, but only in the logs and popouts that show it (see rerenderChatMessages).
    if (parents.size > 0)
        rerenderChatMessages(candidate => parents.has(candidate.id));
}
/** Re-apply linked-result privacy on rendered parent cards whose embedded sections reference a matching message. */
function refreshLinkedResultSections(matches) {
    const parents = new Set();
    for (const result of queryAllWindows(".card-summary[data-message-id], .status[data-message-id]")) {
        const linked = game.messages.get(result.dataset.messageId ?? "");
        if (!linked || !matches(linked))
            continue;
        const root = result.closest(".chat-message[data-message-id]");
        if (root && root.dataset.messageId !== linked.id)
            parents.add(root);
    }
    for (const root of parents)
        applyLinkedResultPrivacy(root);
}
/** After an error in a render handler a player client must not keep a secret card whose redaction may not have run. */
function hideAfterError(html, message) {
    try {
        if (!html || game.user?.isGM)
            return;
        if (!isSecret(message) && !isBsrSecret(message))
            return;
        setHidden(html, true);
    }
    catch { /* ignore */ }
}
// ---- Consolidated renderChatMessageHTML handler ----
Hooks.on("renderChatMessageHTML", (message, html) => {
    try {
        if (!html)
            return;
        applyLinkedResultPrivacy(html);
        const isGM = !!game.user?.isGM;
        const isAuthor = !isGM && String(message.author?.id ?? '') === String(game.user?.id ?? '');
        const blind = isBsrBlind(message);
        const private_ = isBsrPrivate(message);
        const secret = blind || private_;
        applyClientSecretClasses(html, message);
        if (!isGM)
            setHidden(html, shouldHideForMe(message));
        if (isGM)
            markHiddenFromRoller(html, message);
        if (shouldHideBlindRollerCard(message))
            html.classList.add(HIDDEN_MESSAGE_CLASS);
        if (!isGM && secret && !html.classList.contains(HIDDEN_MESSAGE_CLASS)) {
            const rollerSkipsRedaction = private_ && isAuthor;
            const revealed = isAuthor && message.getFlag?.(MOD, "revealedToRoller");
            if (!revealed && !rollerSkipsRedaction) {
                redactRollResults(html, message);
            }
        }
    }
    catch (e) {
        dbgWarn("chat-visibility | renderChatMessageHTML", e);
        hideAfterError(html, message);
    }
});
Hooks.on("dnd5e.renderChatMessage", (message, html) => {
    try {
        if (!html || game.user?.isGM)
            return;
        applyLinkedResultPrivacy(html);
        const blind = isBsrBlind(message);
        const private_ = isBsrPrivate(message);
        if (!blind && !private_)
            return;
        if (html.classList?.contains(HIDDEN_MESSAGE_CLASS))
            return;
        applyClientSecretClasses(html, message);
        if (!shouldHideForMe(message))
            setHidden(html, false);
        const isAuthor = String(message.author?.id ?? '') === String(game.user?.id ?? '');
        const revealed = isAuthor && message.getFlag?.(MOD, "revealedToRoller");
        if (revealed)
            return;
        if (private_ && isAuthor)
            return;
        redactRollResults(html, message);
    }
    catch (e) {
        dbgWarn("chat-visibility | dnd5e.renderChatMessage redaction", e);
        hideAfterError(html, message);
    }
});
Hooks.on("createChatMessage", (doc) => {
    try {
        if (game.user?.isGM)
            return;
        const secret = doc?.blind || (Array.isArray(doc?.whisper) && doc.whisper.length > 0);
        const blind = isBsrBlind(doc);
        const private_ = isBsrPrivate(doc);
        if (!secret && !blind && !private_)
            return;
        deferredSweep();
        if (shouldHideForMe(doc))
            return;
        // The card is posted asynchronously (render queue, dice animation), in the sidebar and in a popped-out log. It is
        // marked again shortly after creation, in every log that shows it.
        const recheck = () => {
            try {
                for (const li of cardsOf(doc.id)) {
                    if (blind && !li.classList.contains("blind"))
                        li.classList.add("blind");
                    if (private_ && !li.classList.contains("whisper"))
                        li.classList.add("whisper");
                    markVisibility(li, doc);
                }
            }
            catch (e) {
                dbgWarn("chat-visibility | delayed visibility check failed", e);
            }
        };
        setTimeout(recheck, POST_FRAME_ENFORCE_MS);
        if (secret)
            setTimeout(recheck, VISIBILITY_RECHECK_DELAY_MS);
    }
    catch (e) {
        dbgWarn("chat-visibility | createChatMessage", e);
    }
});
Hooks.on("preUpdateChatMessage", (message, changed) => {
    try {
        if (!game.user?.isGM)
            return;
        if (!isPublicRevealUpdate(message, changed))
            return;
        clearBsrSecretFlags(changed);
    }
    catch (e) {
        dbgWarn("chat-visibility | preUpdateChatMessage public reveal", e);
    }
});
Hooks.on("updateChatMessage", (message, changed) => {
    try {
        refreshLinkedResultCards(message, changed);
        if (isBsrSecret(message) && !isRevealedToCurrentUser(message))
            return;
        deferredSweep();
    }
    catch (e) {
        dbgWarn("chat-visibility | updateChatMessage", e);
    }
});
// ---- Settings change: hideForeignSecrets, blind-roller card hiding ----
const BLIND_ROLLER_SETTING_KEYS = new Set(["blindRollersChat", "blindRollersSaveChat", "blindRollersAbilityChat", "blindRollersDeathSaveChat"].map(key => `${MOD}.${key}`));
onSettingChange(key => {
    try {
        if (key === `${MOD}.hideForeignSecrets`) {
            applyCssGuard();
            sweepAllRoots();
        }
        else if (BLIND_ROLLER_SETTING_KEYS.has(key) && game.user?.isGM) {
            refreshHiddenFromRollerMarkers();
        }
        else if (BLIND_ROLLER_SETTING_KEYS.has(key)) {
            // The hidden-card class and result redaction are applied at render time; request fresh HTML for the roller's own blind cards only.
            const ownBlindRoll = (message) => message.author?.id === game.user?.id && isBsrBlind(message);
            rerenderChatMessages(ownBlindRoll);
            // Parent cards only embed the roll as a linked section; its visibility is a reversible display toggle, so no fresh HTML is needed.
            refreshLinkedResultSections(ownBlindRoll);
        }
    }
    catch (e) {
        dbgWarn("chat-visibility | setting change", e);
    }
});
// ---- Early init: apply the CSS guard and the content visibility patch before ChatLog renders ----
Hooks.once("setup", () => {
    try {
        if (!game?.user)
            return;
        applyCssGuard();
        if (!game.user.isGM)
            patchIsContentVisible();
    }
    catch (e) {
        dbgWarn("chat-visibility | setup", e);
    }
});
// ---- Init ----
Hooks.once("ready", () => {
    const isGM = !!game.user.isGM;
    onEveryDocument(doc => { guardedDocuments.add(doc); applyCssGuard(); });
    if (!isGM) {
        patchIsContentVisible();
        patchChatNotifications();
    }
    observeSidebar();
    installAudioPatches();
    registerAudioHooks();
    deferredSweep();
    dbgDebug(`chat-visibility | ready | gm=${isGM} | hide=${shouldHideForeignSecrets()}`);
});
Hooks.on("renderChatLog", (app) => {
    applyCssGuard();
    observeSidebar();
    deferredSweep();
    // The popped-out chat log is a second ChatLog with its own batches; it gets the same observer.
    const root = app?.element;
    if (!isHtmlElement(root) || root === ui.chat?.element)
        return;
    const logEl = root.querySelector("ol.chat-log, .chat-log");
    if (!logEl || popoutObservers.has(logEl))
        return;
    popoutObservers.set(logEl, createChatObserver(logEl));
});
