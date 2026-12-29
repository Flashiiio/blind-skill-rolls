import { MOD } from "../../core/constants.js";
import { dsnRecord, getDsnAudience, getPublicGmAudience, readDsnAudience } from "../../core/policy/dsn-visibility.js";
import { shouldHideForeignSecrets } from "../../core/policy/chat-privacy.js";
import { isHiddenNpcSpeaker } from "../../core/policy/roll-visibility.js";
import { dbgWarn } from "../../debug/logger.js";

interface DsnRoll {
  options?: Record<string, unknown>;
}

interface DsnDirectApi {
  showForRoll(roll: DsnRoll, user?: User, synchronize?: boolean, users?: (User | string)[] | null,
    blind?: boolean, messageId?: string | null, speaker?: Speaker | null, options?: Record<string, unknown>): Promise<boolean>;
  animateRoll(roll: DsnRoll, messageData: Record<string, unknown>): Promise<boolean>;
}

// The adapter replaces a method of Dice So Nice's API object and relies on its eight positional parameters and on
// `animateRoll`. It was checked against this major version; another one gets a warning in the troubleshooter.
const VERIFIED_DSN_MAJOR = 7;

const installed = new WeakSet<object>();
const inFlight = new WeakMap<DsnRoll, Promise<boolean>>();

export function installDsnDirectAdapter(api: DsnDirectApi): void {
  if (!api || installed.has(api) || typeof api.animateRoll !== "function" || typeof api.showForRoll !== "function") return;
  installed.add(api);
  const dsnVersion = String(game.modules.get("dice-so-nice")?.version ?? "");
  if (dsnVersion && Number.parseInt(dsnVersion, 10) !== VERIFIED_DSN_MAJOR) {
    dbgWarn(`dsn | Dice So Nice ${dsnVersion} is not the verified major version ${VERIFIED_DSN_MAJOR}; the dice visibility of direct rolls may be wrong`);
  }
  const original = api.showForRoll;
  api.showForRoll = function (roll, user, synchronize, users, blind, messageId, speaker, options) {
    const message = messageId ? game.messages.get(messageId) : null;
    // Without a message the call is a roll made on this client. `user` only says whose dice are shown (MidiQOL passes
    // the owning player when the GM rolls for a player's character), so the author is always this client's user.
    // A GM's roll for a hidden NPC token is hidden, whatever the call says; without a recipient restriction it is public.
    const hiddenNpc = !message && game.user?.isGM === true && isHiddenNpcSpeaker(speaker)
      ? getDsnAudience({ author: game.user, blind: true, whisper: [], speaker }) : null;
    const audience = message ? getDsnAudience(message)
      : hiddenNpc ?? readDsnAudience(roll, game.user) ?? (!blind && !users?.length ? getPublicGmAudience(game.user) : null);
    const safeOptions = audience && options?.skipRollStartHook ? { ...options, skipRollStartHook: false } : options;
    if (!synchronize || !audience) return original.call(this, roll, user, synchronize, users, blind, messageId, speaker, safeOptions);
    const running = inFlight.get(roll);
    if (running) return running;
    // Explicit split real/ghost calls already carry separate recipient restrictions.
    if (blind || dsnRecord(roll).ghost || options?.ghost || options?.secret) {
      return original.call(this, roll, user, synchronize, users, blind, messageId, speaker, safeOptions);
    }
    try {
      // animateRoll serializes audience data and computes visibility on every client.
      const constructor = roll.constructor as { fromData?: (data: unknown) => DsnRoll };
      if (typeof constructor.fromData !== "function") throw new Error("Evaluated roll cannot be copied");
      const local = constructor.fromData(JSON.parse(JSON.stringify(roll)));
      local.options = { ...local.options, [MOD]: { ...dsnRecord(local.options?.[MOD]), dsn: audience } };
      const supplied = users?.map(user => typeof user === "string" ? user : user.id);
      const allowed = audience.recipients.filter(id => !supplied?.length || supplied.includes(id));
      const privateGhosts = audience.mode === "private" && !shouldHideForeignSecrets() && !supplied?.length;
      const whisper = privateGhosts || audience.mode === "gmPublic" ? [] : allowed.length ? allowed : ["__bsr_no_recipients__"];
      if (supplied?.length) {
        const restricted = { ...audience, recipients: allowed, mode: audience.mode === "private" ? "whisper" : audience.mode };
        local.options[MOD] = { ...dsnRecord(local.options[MOD]), dsn: restricted };
      }
      const result = this.animateRoll(local, {
        author: audience.authorId, speaker: message?.speaker ?? speaker,
        // A caller's recipient restriction also applies to the roller a blind roll was revealed to.
        whisper: audience.revealedToRoller && (!supplied?.length || supplied.includes(audience.authorId))
          ? Array.from(new Set([...whisper, audience.authorId])) : whisper,
        blind: (audience.mode === "blind" && !audience.revealedToRoller) || audience.mode === "hidden"
      });
      inFlight.set(roll, result);
      void result.finally(() => { if (inFlight.get(roll) === result) inFlight.delete(roll); }).catch(() => {});
      return result;
    } catch (error) {
      dbgWarn("dsn | direct secret animation failed", error);
      return Promise.resolve(false);
    }
  };
}
