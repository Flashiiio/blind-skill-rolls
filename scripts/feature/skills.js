import { MOD } from "../core/constants.js";
import { L } from "../core/i18n.js";
import { resolveSkillVisibility, applyHiddenNpcPrecedence, isHiddenNpcActor, isHiddenNpcSpeaker } from "../core/policy/roll-visibility.js";
import { setPendingSkill, peekPendingSkill, clearPendingSkill, clearPendingSkillsForActor } from "../core/state/pending-skill.js";
import { dbgWarn } from "../debug/logger.js";
import { getRollMetadata, resolveActorId, rollTypeOf } from "../core/policy/roll-classification.js";
import { isMidiActive } from "../integrations/midi-qol/midi-common.js";
import { runAction } from "../ui/run-action.js";
import { applyRollModeAfterDialog, enforceMessageVisibility, failClosed, lockRollModeInDialog, messageAuthorId, presetRollMode } from "./roll-enforcement.js";
import { isHtmlElement } from "../ui/windows.js";
const SKILL_NOTES = { blind: "BSR.Skills.Note.BlindGMRoll", private: "BSR.Skills.Note.PrivateGMRoll" };
const getMsgFromLi = (li) => {
    let el = null;
    if (isHtmlElement(li))
        el = li;
    else if (li?.dataset)
        el = li;
    if (!el)
        return null;
    const msgId = el.dataset?.messageId ?? el.dataset?.entryId ?? el.dataset?.documentId ??
        el.closest?.("[data-message-id]")?.dataset?.messageId ??
        el.closest?.("[data-entry-id]")?.dataset?.entryId ??
        null;
    return msgId ? game.messages?.get?.(msgId) : null;
};
const revealToRoller = async (message) => {
    if (!message)
        return;
    const authorId = message.author?.id;
    if (!isMidiActive() || !message.blind || !authorId) {
        await message.setFlag(MOD, "revealedToRoller", true);
        return;
    }
    // MidiQOL replaces the result on every natively blind card on player clients, revealed or not. The message therefore
    // becomes a whisper to the GMs and the roller; `bsrBlind` keeps it a blind roll for BSR (other players, card color).
    const gmIds = ChatMessage.getWhisperRecipients("GM").map((user) => user.id);
    await message.update({
        blind: false,
        whisper: Array.from(new Set([...message.whisper, ...gmIds, authorId])),
        [`flags.${MOD}.bsrBlind`]: true,
        [`flags.${MOD}.revealedToRoller`]: true
    });
};
const revealToEveryone = async (message) => {
    if (!message)
        return;
    await message.update({
        blind: false,
        whisper: [],
        [`flags.${MOD}.bsrBlind`]: false,
        [`flags.${MOD}.bsrPrivate`]: false,
        [`flags.${MOD}.revealedToRoller`]: false
    });
};
const canRevealToRoller = (message) => {
    if (!message)
        return false;
    if (!message.blind && !message.getFlag?.(MOD, "bsrBlind"))
        return false;
    try {
        if (message.getFlag?.(MOD, "revealedToRoller"))
            return false;
    }
    catch { /* ignore */ }
    const authorId = message.author?.id ?? null;
    if (!authorId)
        return false;
    const authorUser = game.users?.get?.(authorId);
    if (!authorUser || authorUser.isGM)
        return false;
    return true;
};
const canRevealBsrPrivateToEveryone = (message) => {
    if (!message || !game.user?.isGM)
        return false;
    try {
        if (!message.getFlag?.(MOD, "bsrPrivate"))
            return false;
    }
    catch {
        return false;
    }
    return true;
};
const isBsrPrivateMessage = (message) => {
    try {
        return !!message?.getFlag?.(MOD, "bsrPrivate");
    }
    catch {
        return false;
    }
};
function suppressCoreMakePrivateForBsrPrivate(menuItems) {
    const coreConceal = menuItems.find((entry) => entry?.label === "CHAT.ConcealMessage" ||
        entry?.name === "CHAT.ConcealMessage" ||
        entry?.name === "Make Private");
    if (!coreConceal || coreConceal._bsrConcealWrapped)
        return;
    const originalVisible = coreConceal.visible;
    const originalCondition = coreConceal.condition;
    coreConceal.visible = (target) => {
        if (isBsrPrivateMessage(getMsgFromLi(target)))
            return false;
        if (typeof originalVisible === "function")
            return originalVisible(target);
        if (typeof originalCondition === "function")
            return originalCondition(target);
        return originalVisible ?? true;
    };
    coreConceal._bsrConcealWrapped = true;
}
/**
 * Foundry offers "Reveal Message" to the author of a secret message whose content the author can read. A player reads
 * an own Blind GM roll once the GM has revealed it to the roller, but making it public stays the GM's decision
 * (and BSR's flags are only cleared on a GM's reveal), so the entry is not offered to players for BSR blind rolls.
 */
function suppressCoreRevealForBlindRolls(menuItems) {
    const coreReveal = menuItems.find((entry) => entry?.label === "CHAT.RevealMessage" || entry?.name === "CHAT.RevealMessage");
    if (!coreReveal || coreReveal._bsrRevealWrapped)
        return;
    const originalVisible = coreReveal.visible;
    const originalCondition = coreReveal.condition;
    coreReveal.visible = (target) => {
        const message = getMsgFromLi(target);
        if (!game.user?.isGM && message && (message.blind || message.getFlag?.(MOD, "bsrBlind")))
            return false;
        if (typeof originalVisible === "function")
            return originalVisible(target);
        if (typeof originalCondition === "function")
            return originalCondition(target);
        return originalVisible ?? true;
    };
    coreReveal._bsrRevealWrapped = true;
}
// ---- Context-Menu: reveal actions ----
Hooks.on("getChatMessageContextOptions", (_app, menuItems) => {
    suppressCoreMakePrivateForBsrPrivate(menuItems);
    suppressCoreRevealForBlindRolls(menuItems);
    const revealToRollerEntry = {
        label: L("BSR.Chat.Action.RevealToRoller"),
        icon: '<i class="fa-solid fa-eye"></i>',
        visible: (target) => {
            if (!game.user?.isGM)
                return false;
            return canRevealToRoller(getMsgFromLi(target));
        },
        onClick: (_event, target) => runAction(() => revealToRoller(getMsgFromLi(target)))
    };
    const revealToEveryoneEntry = {
        label: L("BSR.Chat.Action.RevealToEveryone"),
        icon: '<i class="fa-solid fa-eye"></i>',
        visible: (target) => canRevealBsrPrivateToEveryone(getMsgFromLi(target)),
        onClick: (_event, target) => runAction(() => revealToEveryone(getMsgFromLi(target)))
    };
    const revealEveryoneIdx = menuItems.findIndex((i) => i.icon?.includes("fa-eye"));
    const insertAt = revealEveryoneIdx >= 0 ? revealEveryoneIdx + 1 : menuItems.length;
    menuItems.splice(insertAt, 0, revealToEveryoneEntry, revealToRollerEntry);
});
// ---- dnd5e.preRollSkillV2 ----
Hooks.on("dnd5e.preRollSkillV2", (cfg, dialog, message) => {
    try {
        const key = cfg?.skill ?? cfg?.skillId ?? cfg?.abilitySkill ?? null;
        if (!key)
            return;
        const vis = applyHiddenNpcPrecedence(resolveSkillVisibility(key), isHiddenNpcActor(cfg?.subject));
        if (!vis.mode) {
            clearPendingSkillsForActor(null, resolveActorId(cfg));
            return;
        }
        setPendingSkill(key, null, resolveActorId(cfg));
        lockRollModeInDialog(cfg, vis, SKILL_NOTES);
        presetRollMode(dialog, message, vis.mode);
    }
    catch (e) {
        dbgWarn("preRollSkillV2", e);
    }
});
// ---- dnd5e.postSkillRollConfiguration ----
Hooks.on("dnd5e.postSkillRollConfiguration", (rolls, config, _dialog, message) => {
    try {
        const key = config?.skill ?? config?.skillId
            ?? rolls?.[0]?.data?.skill ?? rolls?.[0]?.options?.skill
            ?? rolls?.[0]?.options?.skillId
            ?? peekPendingSkill(null, resolveActorId(config));
        if (!key)
            return;
        const vis = applyHiddenNpcPrecedence(resolveSkillVisibility(key), isHiddenNpcActor(config?.subject));
        if (!vis.mode) {
            clearPendingSkillsForActor(null, resolveActorId(config));
            return;
        }
        applyRollModeAfterDialog(rolls, message, vis.mode);
        setPendingSkill(key, null, resolveActorId(config));
    }
    catch (e) {
        dbgWarn("postSkillRollConfiguration", e);
    }
});
// ---- preCreateChatMessage (Skills) ----
Hooks.on("preCreateChatMessage", (msg, data, _options, userId) => {
    let recognised = false;
    try {
        const metadata = getRollMetadata(data);
        const docMetadata = getRollMetadata(msg);
        const type = metadata.type ?? docMetadata.type;
        if (type && type !== "skill")
            return;
        let key = metadata.skill ?? docMetadata.skill;
        if (!key) {
            try {
                for (const roll of (msg?.rolls ?? [])) {
                    const sk = roll?.options?.skillId ?? roll?.options?.skill ?? roll?.data?.skillId ?? roll?.data?.skill ?? null;
                    if (sk) {
                        key = sk;
                        break;
                    }
                }
            }
            catch { /* ignore */ }
        }
        const authorId = messageAuthorId(msg, data, userId);
        const actorId = msg?.speaker?.actor ?? data?.speaker?.actor ?? null;
        // A pending skill only completes a message whose roll dnd5e built as a check. Plain chat text, whispers, and rolls
        // from other sources (a typed formula, a table draw, a macro) keep their recipients.
        if (!key && rollTypeOf(msg) === "check")
            key = peekPendingSkill(authorId, actorId);
        if (!key)
            return;
        recognised = true;
        const vis = applyHiddenNpcPrecedence(resolveSkillVisibility(key), isHiddenNpcSpeaker(msg?.speaker ?? data?.speaker));
        if (!vis.mode)
            return;
        enforceMessageVisibility(msg, vis.mode, authorId, "skill");
        clearPendingSkill(key, authorId, actorId);
    }
    catch (e) {
        if (recognised)
            failClosed(msg, "preCreateChatMessage (skills)", e);
        else
            dbgWarn("preCreateChatMessage (skills)", e);
    }
});
// ---- renderChatMessageHTML: Revealed-Badge ----
Hooks.on("renderChatMessageHTML", (message, html) => {
    try {
        if (!game.user?.isGM)
            return;
        if (!message.getFlag?.(MOD, "revealedToRoller"))
            return;
        const meta = html.querySelector?.(".message-metadata");
        if (!meta || meta.querySelector?.(".bsr-revealed-badge"))
            return;
        const LABEL = L("BSR.Chat.Label.RevealedToRoller");
        const badge = html.ownerDocument.createElement("span");
        badge.className = "bsr-revealed-badge";
        badge.setAttribute("title", LABEL);
        const icon = html.ownerDocument.createElement("i");
        icon.className = "fa-solid fa-eye fa-fw";
        badge.appendChild(icon);
        meta.insertBefore(badge, meta.firstChild);
    }
    catch (e) {
        dbgWarn("renderChatMessageHTML (revealed badge)", e);
    }
});
