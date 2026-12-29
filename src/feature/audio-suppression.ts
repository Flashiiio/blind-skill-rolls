import { hasBsrSecretFlag, isAddressedToMe, isGmAuthored, shouldMuteForeignSecretSounds } from "../core/policy/chat-privacy.js";
import { dbgWarn } from "../debug/logger.js";

// ---- Source resolution ----
function resolveSrc(first: unknown, rest: unknown[] = []): string {
  const cand: string[] = [];
  const push = (v: unknown): void => {
    if (!v) return;
    if (typeof v === "string") { cand.push(v); return; }
    if (typeof v === "object" && v !== null) {
      const obj = v as Record<string, unknown>;
      if (typeof obj.src === "string") cand.push(obj.src);
      else if (Array.isArray(obj.src) && obj.src.length) cand.push(obj.src[0]);
      if (typeof obj.url === "string") cand.push(obj.url);
      if (typeof obj.path === "string") cand.push(obj.path);
      if (typeof obj.sound === "string") cand.push(obj.sound);
    }
  };
  push(first); for (const a of rest) push(a); return cand.find(Boolean) || "";
}

// Dice sounds are the core dice sound, everything Dice So Nice plays, and files named like dice. Nothing else is muted
// (decided by the user on 2026-12-28: music, ambience, and interface sounds keep playing during the mute window).
const DICE_SOUND_PATTERNS: readonly RegExp[] = [
  /(^|\/)sounds\/dice\.wav$/i,
  /(^|\/)modules\/dice-so-nice\//i,
  /(^|\/)[^/]*dice[^/]*\.[a-z0-9]+$/i,
  /(^|\/)d(?:4|6|8|10|12|20|100)\.[a-z0-9]+$/i
];

function isDiceSound(src: string): boolean {
  const path = String(src || "").split(/[?#]/)[0];
  if (!path) return false;
  const coreDice = String(CONFIG.sounds?.dice ?? "");
  return (coreDice !== "" && path.endsWith(coreDice)) || DICE_SOUND_PATTERNS.some(pattern => pattern.test(path));
}

/** True while the mute window is open and the sound is a dice sound; keeps the window open while dice still clatter. */
function shouldBlockSrc(src: string): boolean {
  if (game.user?.isGM) return false;
  if (!shouldMuteForeignSecretSounds() && !muteGate.force) return false;
  if (!muteGate.active) return false;
  if (!isDiceSound(src)) return false;
  extendMute(200);
  return true;
}

// ---- Mute gate ----
const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

interface MuteGateState {
  active: boolean;
  until: number;
  timer: ReturnType<typeof setTimeout> | null;
  force: boolean;
}

const muteGate: MuteGateState = { active: false, until: 0, timer: null, force: false };

export function openMute(ms = 4000, force = false): void {
  if (game.user!.isGM) return;
  if (!force && !shouldMuteForeignSecretSounds()) return;
  const t = now() + ms; muteGate.until = Math.max(muteGate.until, t);
  if (force) muteGate.force = true;
  muteGate.active = true;
  scheduleMuteCheck();
}

// Dice animations of hidden rolls that are still running, with the time their hold ends at the latest.
const diceHolds = new Map<string, number>();
const DICE_HOLD_MAX_MS = 10_000;

/**
 * Keeps dice sounds muted until `releaseDiceHold` is called for this message. A die can roll longer than any fixed
 * window and would then be heard; the limit only covers an animation whose end is never announced.
 */
export function holdMuteForDice(messageId: string): void {
  if (game.user?.isGM || !shouldMuteForeignSecretSounds()) return;
  diceHolds.set(messageId, now() + DICE_HOLD_MAX_MS);
  openMute(2500);
}

export function releaseDiceHold(messageId: string): void {
  diceHolds.delete(messageId);
}

function holdsMute(): boolean {
  const time = now();
  for (const [id, until] of diceHolds) if (time > until) diceHolds.delete(id);
  return diceHolds.size > 0;
}

function extendMute(ms = 250): void { if (!muteGate.active) return openMute(ms); muteGate.until = Math.max(muteGate.until, now() + ms); scheduleMuteCheck(); }
function scheduleMuteCheck(): void { if (!muteGate.timer) muteGate.timer = setTimeout(checkMute, 100); }
function checkMute(): void {
  muteGate.timer = null; if (!muteGate.active) return;
  if (now() <= muteGate.until || holdsMute()) return scheduleMuteCheck();
  muteGate.active = false; muteGate.until = 0; muteGate.force = false;
}

// ---- Patches ----
const PATCHED = { audio: false, sound: false, html: false };
/** How long the mute window stays open for a sound that still has to load before `Sound#play` is reached. */
const LOAD_GRACE_MS = 1500;

/** A replaced play function carries this marker, so installing the patches again leaves it alone. */
type Patched<F> = F & { _bsrPatched?: boolean };
type AudioHelperPlay = typeof foundry.audio.AudioHelper.play;
type AudioHelperPlayArgs = Parameters<AudioHelperPlay>;
type SoundPlay = foundry.audio.Sound["play"];
/** Foundry v14 keeps the source in `src`; `path` and `url` are fallbacks. */
type PlayedSound = foundry.audio.Sound & { path?: string; url?: string };

function patchAudioHelperPlay(): void {
  if (PATCHED.audio) return;
  try {
    if (!foundry?.audio?.AudioHelper?.play) return;
    const AH = foundry.audio.AudioHelper;
    if ((AH.play as Patched<AudioHelperPlay>)._bsrPatched) { PATCHED.audio = true; return; }
    const _play = AH.play;
    AH.play = function (this: unknown, arg0: AudioHelperPlayArgs[0], ...args: [socketOptions?: AudioHelperPlayArgs[1]]) {
      // A blocked dice sound still goes through Foundry's method: it forwards the sound to other clients when asked
      // to, and the caller gets the Sound it expects. Playing it here is stopped by the `Sound#play` patch, so the
      // mute window is kept open while the file loads.
      try { if (shouldBlockSrc(resolveSrc(arg0, args))) extendMute(LOAD_GRACE_MS); } catch { /* ignore */ }
      return _play.call(this, arg0, ...args);
    };
    (AH.play as Patched<AudioHelperPlay>)._bsrPatched = true;
    PATCHED.audio = true;
  } catch (e) { dbgWarn("audio-suppression | AudioHelper patch failed", e); }
}

function patchFoundrySoundClass(): void {
  if (PATCHED.sound) return;
  try {
    if (!foundry?.audio?.Sound?.prototype?.play) return;
    const _play: Patched<SoundPlay> = foundry.audio.Sound.prototype.play;
    if (_play._bsrPatched) { PATCHED.sound = true; return; }
    foundry.audio.Sound.prototype.play = function (this: PlayedSound, ...args: Parameters<SoundPlay>) {
      try {
        const src: string = this?.src ?? this?.path ?? this?.url ?? "";
        // Sound#play is asynchronous and resolves with the sound; callers may chain on the result.
        if (shouldBlockSrc(src)) return Promise.resolve(this);
      } catch { /* ignore */ }
      return _play.apply(this, args);
    };
    (foundry.audio.Sound.prototype.play as Patched<SoundPlay>)._bsrPatched = true;
    PATCHED.sound = true;
  } catch (e) { dbgWarn("audio-suppression | Sound.prototype.play patch failed", e); }
}

function patchHTMLAudioPlay(): void {
  if (PATCHED.html) return;
  try {
    const P = globalThis.HTMLMediaElement?.prototype; if (!P?.play) return;
    const _play: Patched<HTMLMediaElement["play"]> = P.play;
    if (_play._bsrPatched) { PATCHED.html = true; return; }
    P.play = function (this: HTMLMediaElement, ...args: unknown[]) {
      try {
        const src = this?.currentSrc || this?.src || "";
        if (shouldBlockSrc(src)) return Promise.resolve();
      } catch { /* ignore */ }
      return _play.apply(this, args as []);
    };
    (P.play as Patched<HTMLMediaElement["play"]>)._bsrPatched = true;
    PATCHED.html = true;
  } catch (e) { dbgWarn("audio-suppression | HTMLAudio patch failed", e); }
}

/** Installs the playback patches once. Called at `ready` on every client; only player clients ever mute, so only they are patched. */
export function installAudioPatches(): void {
  if (game.user?.isGM) return;
  patchAudioHelperPlay();
  patchFoundrySoundClass();
  patchHTMLAudioPlay();
  if (!PATCHED.audio || !PATCHED.sound) dbgWarn("audio-suppression | Foundry's audio API was not found; dice sounds of hidden rolls are not muted");
}

export function registerAudioHooks(): void {
  Hooks.on("createChatMessage", (doc: ChatMessage) => {
    try {
      if (game.user!.isGM) return;
      const isBlind = !!doc?.blind || !!(doc?.flags?.['blind-skill-rolls']?.bsrBlind);
      const isSecret = isBlind || (Array.isArray(doc?.whisper) && doc.whisper.length > 0) || hasBsrSecretFlag(doc);
      if (!isSecret) return;
      const forceMute = isBlind || isGmAuthored(doc);
      if (!forceMute && !shouldMuteForeignSecretSounds()) return;
      if (!isAddressedToMe(doc)) openMute(1800, forceMute);
    } catch (e) { dbgWarn("audio-suppression | createChatMessage", e); }
  });
}
