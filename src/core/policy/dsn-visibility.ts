import { MOD } from "../constants.js";
import { shouldHideForeignSecrets, hidesPublicGmRollDetails, isGmUser, sanitizesPublicGmRolls } from "./chat-privacy.js";
import { isHiddenNpcSpeaker } from "./roll-visibility.js";

export interface DsnAudience {
  /** `gmPublic`: a public GM roll while roll details are stripped for players; everyone gets the dice, players without faces. */
  mode: "blind" | "private" | "whisper" | "hidden" | "gmPublic";
  authorId: string;
  recipients: string[];
  revealedToRoller: boolean;
}

export type DsnDisplay = "real" | "ghost" | "none";

export function dsnRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

function userId(value: unknown): string {
  return typeof value === "string" ? value : String(dsnRecord(value).id ?? "");
}

function gmIds(): string[] {
  return ChatMessage.getWhisperRecipients("GM").map(user => user.id);
}

export function getDsnAudience(message: unknown): DsnAudience | null {
  const source = dsnRecord(message);
  const flags = dsnRecord(dsnRecord(source.flags)[MOD]);
  const recipients = Array.isArray(source.whisper) ? source.whisper.map(userId).filter(Boolean) : [];
  const authorId = userId(source.author) || game.user?.id || "";
  const revealedToRoller = flags.revealedToRoller === true;
  if (source.blind || flags.bsrBlind) {
    return { mode: isHiddenNpcSpeaker(source.speaker) ? "hidden" : "blind", authorId, recipients: recipients.length ? recipients : gmIds(), revealedToRoller };
  }
  if (flags.bsrPrivate) return { mode: "private", authorId, recipients: gmIds(), revealedToRoller };
  if (recipients.length) return { mode: "whisper", authorId, recipients, revealedToRoller };
  return getPublicGmAudience(authorId);
}

/** The audience of a public roll by this author, when it is a GM and `bsrSanitizePublicGm` is on; otherwise `null`. */
export function getPublicGmAudience(author: unknown): DsnAudience | null {
  const authorId = userId(author) || game.user?.id || "";
  if (!sanitizesPublicGmRolls() || !isGmUser(game.users?.get?.(authorId))) return null;
  return { mode: "gmPublic", authorId, recipients: [], revealedToRoller: false };
}

export function getDsnDisplay(audience: DsnAudience): DsnDisplay {
  const viewer = game.user;
  if (!viewer) return "none";
  const author = viewer.id === audience.authorId;
  // The dice of a public GM roll reveal the natural result; whoever gets the card without details gets them without faces.
  if (audience.mode === "gmPublic") return hidesPublicGmRollDetails() ? "ghost" : "real";
  if (audience.mode === "hidden") return viewer.isGM && audience.recipients.includes(viewer.id) ? "real" : "none";
  if (audience.mode === "blind") {
    if (viewer.isGM && audience.recipients.includes(viewer.id)) return "real";
    return author ? (audience.revealedToRoller ? "real" : "ghost") : "none";
  }
  if (audience.recipients.includes(viewer.id) || author || (audience.mode === "private" && viewer.isGM)) return "real";
  return audience.mode === "private" && !shouldHideForeignSecrets() ? "ghost" : "none";
}

export function getDsnRecipients(audience: DsnAudience, ghost: boolean): string[] {
  if (audience.mode === "gmPublic") return [];   // not restricted: callers leave the recipients of a public roll alone
  const recipients = audience.mode === "hidden" || audience.mode === "blind"
    ? audience.recipients.filter(id => game.users.get(id)?.isGM) : audience.recipients;
  const includeAuthor = audience.mode !== "hidden"
    && (audience.mode !== "blind" || ghost || audience.revealedToRoller);
  return Array.from(new Set([...recipients, ...(includeAuthor ? [audience.authorId] : [])].filter(Boolean)));
}

export function readDsnAudience(roll: unknown, author: unknown): DsnAudience | null {
  const options = dsnRecord(dsnRecord(roll).options);
  const saved = dsnRecord(dsnRecord(options[MOD]).dsn);
  if (["blind", "private", "whisper", "hidden", "gmPublic"].includes(String(saved.mode)) && typeof saved.authorId === "string"
    && Array.isArray(saved.recipients) && saved.recipients.every(id => typeof id === "string")) {
    return { mode: saved.mode as DsnAudience["mode"], authorId: saved.authorId,
      recipients: saved.recipients, revealedToRoller: saved.revealedToRoller === true };
  }
  const mode = options.rollMode;
  if (mode !== "blind" && mode !== "gm" && mode !== "self") return null;
  const authorId = userId(author) || game.user?.id || "";
  return {
    mode: mode === "blind" ? "blind" : "whisper",
    authorId, recipients: mode === "self" ? [authorId] : gmIds(), revealedToRoller: false
  };
}

export function setDsnRollMode(roll: unknown, mode: string): void {
  const options = dsnRecord(dsnRecord(roll).options);
  options.rollMode = mode;
  // A GM's Private GM roll is an ordinary whisper to the GMs. Only a player's is BSR-private, with ghost dice for others.
  const gmWhisper = mode === "gm" && game.user?.isGM === true;
  const audience = getDsnAudience({ author: game.user, blind: mode === "blind", whisper: gmWhisper ? gmIds() : [],
    flags: { [MOD]: { bsrPrivate: mode === "gm" && !gmWhisper } } });
  if (audience) options[MOD] = { ...dsnRecord(options[MOD]), dsn: audience };
}
