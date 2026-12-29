import { MOD } from "../../core/constants.js";
import { shouldHideForeignSecrets } from "../../core/policy/chat-privacy.js";
import { dbgDebug, dbgWarn } from "../../debug/logger.js";
import { isMidiActive } from "./midi-common.js";
Hooks.once("ready", () => {
    if (!isMidiActive())
        return;
    Hooks.on("preCreateChatMessage", (msg) => {
        try {
            const flags = msg.flags?.[MOD];
            if (!flags)
                return;
            if (!flags.bsrPrivate)
                return;
            if (shouldHideForeignSecrets())
                return;
            const whisper = msg.whisper;
            if (!Array.isArray(whisper) || whisper.length === 0)
                return;
            msg.updateSource({ whisper: [], blind: false });
            dbgDebug("midi-whisper-fix | re-cleared whisper on bsrPrivate message (MidiQOL override detected)");
        }
        catch (e) {
            dbgWarn("midi-whisper-fix | preCreateChatMessage error", e);
        }
    });
    dbgDebug("midi-whisper-fix | late preCreateChatMessage registered");
});
