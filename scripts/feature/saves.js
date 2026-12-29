import { resolveSaveVisibility, applyHiddenNpcPrecedence, isHiddenNpcActor, isHiddenNpcSpeaker } from "../core/policy/roll-visibility.js";
import { setPendingSave, peekPendingSave, clearPendingSave, clearPendingSavesForActor } from "../core/state/pending-save.js";
import { dbgWarn } from "../debug/logger.js";
import { getRollMetadata, hasHookName, isConcentrationMessage, resolveActorId, rollTypeOf } from "../core/policy/roll-classification.js";
import { applyRollModeAfterDialog, enforceMessageVisibility, failClosed, lockRollModeInDialog, messageAuthorId, presetRollMode } from "./roll-enforcement.js";
const SAVE_NOTES = { blind: "BSR.Saves.Note.BlindGMRoll", private: "BSR.Saves.Note.PrivateGMRoll" };
/** Death saves and concentration rolls pass through the saving-throw hooks but are not governed by the save entries. */
const isOwnRollPath = (cfg) => hasHookName(cfg, "deathSave", "concentration");
const handleSavePreRoll = (hookLabel, cfg, dialog, message) => {
    try {
        if (isOwnRollPath(cfg))
            return;
        const key = cfg?.ability ?? cfg?.abilityId ?? null;
        if (!key)
            return;
        const vis = applyHiddenNpcPrecedence(resolveSaveVisibility(key), isHiddenNpcActor(cfg?.subject));
        if (!vis.mode) {
            clearPendingSavesForActor(null, resolveActorId(cfg));
            return;
        }
        setPendingSave(key, null, resolveActorId(cfg));
        lockRollModeInDialog(cfg, vis, SAVE_NOTES);
        presetRollMode(dialog, message, vis.mode);
    }
    catch (e) {
        dbgWarn(hookLabel, e);
    }
};
Hooks.on("dnd5e.preRollSavingThrowV2", (cfg, dialog, message) => {
    handleSavePreRoll("preRollSavingThrowV2", cfg, dialog, message);
});
Hooks.on("dnd5e.postSavingThrowRollConfiguration", (rolls, config, _dialog, message) => {
    try {
        if (isOwnRollPath(config))
            return;
        const key = config?.ability ?? config?.abilityId
            ?? rolls?.[0]?.data?.ability ?? rolls?.[0]?.options?.ability
            ?? rolls?.[0]?.options?.abilityId
            ?? peekPendingSave(null, resolveActorId(config));
        if (!key)
            return;
        const vis = applyHiddenNpcPrecedence(resolveSaveVisibility(key), isHiddenNpcActor(config?.subject));
        if (!vis.mode) {
            clearPendingSavesForActor(null, resolveActorId(config));
            return;
        }
        applyRollModeAfterDialog(rolls, message, vis.mode);
        setPendingSave(key, null, resolveActorId(config));
    }
    catch (e) {
        dbgWarn("postSavingThrowRollConfiguration", e);
    }
});
Hooks.on("preCreateChatMessage", (msg, data, _options, userId) => {
    let recognised = false;
    try {
        const metadata = getRollMetadata(data);
        const docMetadata = getRollMetadata(msg);
        if (metadata.skill || docMetadata.skill || metadata.tool || docMetadata.tool)
            return;
        if (isConcentrationMessage(msg) || isConcentrationMessage(data))
            return;
        const authorId = messageAuthorId(msg, data, userId);
        const actorId = msg?.speaker?.actor ?? data?.speaker?.actor ?? null;
        const effectiveRollType = metadata.type ?? docMetadata.type;
        if (effectiveRollType && effectiveRollType !== "save")
            return;
        // A pending save only completes a message whose roll dnd5e built as a save. Plain chat text, whispers, and rolls
        // from other sources (a typed formula, a table draw, a macro) keep their recipients.
        if (!effectiveRollType && (rollTypeOf(msg) !== "save" || !peekPendingSave(authorId, actorId)))
            return;
        recognised = true;
        let key = metadata.ability ?? docMetadata.ability;
        if (!key) {
            try {
                for (const roll of (msg?.rolls ?? [])) {
                    const ab = roll?.options?.abilityId ?? roll?.options?.ability ?? roll?.data?.abilityId ?? roll?.data?.ability ?? null;
                    if (ab) {
                        key = ab;
                        break;
                    }
                }
            }
            catch { /* ignore */ }
        }
        if (!key)
            key = peekPendingSave(authorId, actorId);
        if (!key)
            return;
        const vis = applyHiddenNpcPrecedence(resolveSaveVisibility(key), isHiddenNpcSpeaker(msg?.speaker ?? data?.speaker));
        if (!vis.mode)
            return;
        enforceMessageVisibility(msg, vis.mode, authorId, "save");
        clearPendingSave(key, authorId, actorId);
    }
    catch (e) {
        if (recognised)
            failClosed(msg, "preCreateChatMessage (saves)", e);
        else
            dbgWarn("preCreateChatMessage (saves)", e);
    }
});
