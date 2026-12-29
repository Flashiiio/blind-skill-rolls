import { MOD } from "../../core/constants.js";
import { dsnRecord, getDsnAudience, getDsnDisplay, getDsnRecipients, readDsnAudience } from "../../core/policy/dsn-visibility.js";
import { hiddenNpcSpeakerOf } from "../../core/policy/roll-visibility.js";
import { dbgWarn } from "../../debug/logger.js";
import { holdMuteForDice, openMute, releaseDiceHold } from "../../feature/audio-suppression.js";
import { installDsnDirectAdapter } from "./direct-rolls.js";
Hooks.on("diceSoNiceMessagePreProcess", (messageId, interception) => {
    const audience = getDsnAudience(game.messages.get(messageId));
    if (audience && getDsnDisplay(audience) === "none")
        interception.willTrigger3DRoll = false;
});
Hooks.on("diceSoNiceRollStart", (messageId, context) => {
    try {
        const message = messageId ? game.messages.get(messageId) : null;
        const audience = message ? getDsnAudience(message) : readDsnAudience(context.roll, context.user);
        if (!audience)
            return;
        const display = getDsnDisplay(audience);
        // An already blocked local call may still send real dice to its recipients.
        if (!context.blind && display === "ghost") {
            context.roll.ghost = true;
            if (context.dsnRoll)
                context.dsnRoll.ghost = true;
        }
        // A public GM roll goes to everyone and keeps its sound; only the faces differ per viewer.
        if (audience.mode === "gmPublic")
            return;
        if (display === "none")
            context.blind = true;
        if (display === "ghost" && game.user?.id !== audience.authorId) {
            // The end of the animation is only announced for a roll with a message.
            if (message)
                holdMuteForDice(message.id);
            else
                openMute(2500);
        }
        // The public direct-call adapter handles synchronized per-client visibility.
        const allowed = getDsnRecipients(audience, context.roll.ghost === true);
        const supplied = context.users?.map(user => typeof user === "string" ? user : user.id);
        const recipients = supplied?.length ? allowed.filter(id => supplied.includes(id)) : allowed;
        context.users = recipients.length ? recipients : ["__bsr_no_recipients__"];
    }
    catch (error) {
        dbgWarn("dsn | roll visibility failed", error);
        // The audience is unknown after an error: a player client shows no dice instead of possibly showing a secret roll.
        if (!game.user?.isGM) {
            context.blind = true;
            context.users = ["__bsr_no_recipients__"];
        }
    }
});
Hooks.on("diceSoNiceRollComplete", (messageId) => releaseDiceHold(messageId));
Hooks.on("preCreateChatMessage", (message) => {
    try {
        if (!message.rolls?.length || game.modules.get("dice-so-nice")?.active !== true)
            return;
        if (!getDsnAudience(message))
            return;
        // DSN's interactive path ignores RollStart's blind/ghost decisions and shows every client the real faces. That
        // also holds for a public GM roll whose details are stripped (`gmPublic`), so it is thrown the ordinary way too.
        message.updateSource({ "flags.dice-so-nice.interactive": false, "flags.dice-so-nice.interactiveThrow": null });
    }
    catch (error) {
        dbgWarn("dsn | switching off the interactive throw failed", error);
    }
});
// Stamp each roll, rather than consuming a global "next animation" mode.
for (const name of ["Skill", "AbilityCheck", "SavingThrow", "DeathSave", "Tool", "Attack", "Damage"]) {
    Hooks.on(`dnd5e.post${name}RollConfiguration`, (rolls, config, _dialog, message) => {
        if (!Array.isArray(rolls))
            return;
        const source = dsnRecord(message);
        const subject = dsnRecord(dsnRecord(config).subject);
        const actor = (subject.documentName === "Actor" ? subject : subject.actor);
        // MidiQOL throws the dice before the chat message exists, so the hidden token is recognized here already.
        const speaker = hiddenNpcSpeakerOf(actor);
        if (!speaker)
            return;
        for (const roll of rolls) {
            const options = dsnRecord(dsnRecord(roll).options);
            const mode = source.rollMode ?? options.rollMode;
            // A GM's roll for a hidden NPC always ends Blind GM (safety net at message level); a player's only when rolled blind.
            if (game.user?.isGM !== true && mode !== "blind")
                continue;
            const audience = getDsnAudience({ author: game.user, blind: true, whisper: [], speaker });
            if (audience)
                options[MOD] = { ...dsnRecord(options[MOD]), dsn: audience };
        }
    });
}
Hooks.on("diceSoNiceReady", installDsnDirectAdapter);
