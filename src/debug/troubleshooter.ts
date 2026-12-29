import { MOD } from "../core/constants.js";
import {
  logBuffer, liveConsoleBuffer,
  clearLog, clearLiveLog,
  pushLog, pushLiveLog,
  normalizeToString,
  setDebugMode, getDebugMode, dbgWarn
} from "./logger.js";
import type { LogEntry } from "./logger.js";
import { applyThemeToElement } from "../ui/theme.js";
import { L, LF } from "../core/i18n.js";
import { assertGmMayOpen } from "../ui/settings-helpers.js";

export interface CaptureEntry {
  level: string;
  message: string;
  rawStack?: string | null;
  source: string;
  file?: string | null;
  line?: number | null;
  column?: number | null;
}

export interface ReportObject {
  schema: string;
  schemaVersion: number;
  generatedAt: string;
  exportMeta: {
    timestamp: string;
    moduleVersion: string | null;
    foundryVersion: string | null;
    dnd5eVersion: string | null;
    browser: string | null;
    activeCompatModules: { id: string; version: string | null }[];
  };
  module: { id: string; title: string; version: string | null };
  core: { foundryVersion: string | null; build: unknown; release: unknown };
  system: { id: string | null; title: string | null; version: string | null };
  user: { isGM: boolean; isActiveGM: boolean };
  browser: { userAgent: string | null };
  bsrSettings: BsrSettingDump[];
  midiQol: { version: string | null; enableWorkflow: unknown; configSettings: unknown } | null;
  modules: ModuleInfo[];
  filteredLog: unknown;
  liveConsoleCapture: {
    info: { startedAt: string | null; isActive: boolean; entryCount: number };
    entries: unknown;
  };
}

interface BsrSettingDump {
  key: string;
  value: unknown;
  scope: string | undefined;
  config: boolean;
  type: string;
}

interface ModuleInfo {
  id: string;
  title: string;
  version: string | null;
  active: boolean;
  compatibility: unknown;
}

/** What `ModuleInfo.compatibility` holds when the module's compatibility block could be serialized. */
type ModuleCompatibility = FoundryModule["compatibility"];

interface SettingsRow {
  name: string;
  value: string;
}

interface MidiRow {
  label: string;
  value: string;
}

const FILE_NAME = "fvtt-bsr-troubleshooter.json";

const BSR_ID           = "blind-skill-rolls";
const BSR_PATH_SEGMENT = `modules/${BSR_ID}/`;

const KNOWN_COMPAT_MODULES: readonly string[] = Object.freeze([
  "blind-skill-rolls", "midi-qol", "dice-so-nice", "combat-tracker-dock"
]);

const MODULE_ALIASES: ReadonlyMap<string, string[]> = new Map([
  ["blind-skill-rolls", ["blind skill rolls", "bsr"]],
  ["midi-qol", ["midi qol", "midiqol"]],
  ["dice-so-nice", ["dicesonice"]],
  ["combat-tracker-dock", []]
]);

// =====================================================================
//  Capture & Filter Helpers
// =====================================================================

let _capturing = false;
let _liveCaptureActive = false;
let _liveCaptureStartedAt: string | null = null;

const stripOwnFrames = (stack: string | null | undefined): string | null => {
  if (!stack) return null;
  return String(stack)
    .split("\n")
    .filter(l => !l.includes("/debug/troubleshooter.js") && !l.includes("/debug/logger.js"))
    .join("\n") || null;
};

/** Extract first module ID from a path string  (modules/<id>/…) */
const moduleIdFromPath = (text: string | null | undefined): string | null => {
  if (!text) return null;
  const m = String(text).match(/modules\/([^/]+)\//);
  return m ? m[1] : null;
};

/** Walk cleaned stack lines and return the first module ID found */
const moduleIdFromStack = (cleaned: string | null): string | null => {
  if (!cleaned) return null;
  for (const line of String(cleaned).split("\n")) {
    const id = moduleIdFromPath(line);
    if (id) return id;
  }
  return null;
};

/** Extract first URL from cleaned stack */
const fileFromStack = (cleaned: string | null): string | null => {
  if (!cleaned) return null;
  for (const line of String(cleaned).split("\n")) {
    const m = line.match(/(https?:\/\/[^\s)]+)/);
    if (m) return m[1];
  }
  return null;
};

/** Check combined text for a known compat module path */
const classifyOrigin = (file: string | null, cleaned: string | null): string | null => {
  const combined = [file, cleaned].filter(Boolean).join("\n");
  for (const id of KNOWN_COMPAT_MODULES) {
    if (combined.includes(`modules/${id}/`)) return id;
  }
  return null;
};

/** First known compatibility module other than BSR whose path appears in the stack, in frame order. */
const firstCompatInStack = (cleaned: string | null): string | null => {
  if (!cleaned) return null;
  for (const line of String(cleaned).split("\n")) {
    const id = line.match(/modules\/([^/\s]+)\//)?.[1];
    if (id && id !== BSR_ID && KNOWN_COMPAT_MODULES.includes(id)) return id;
  }
  return null;
};

/** Whether the text names the term as a word of its own: "bsr" in "[bsr]" or "bsr |", not inside "absRemaining" or an id. */
const mentions = (text: string, term: string): boolean => {
  for (let at = text.indexOf(term); at !== -1; at = text.indexOf(term, at + 1)) {
    const before = text[at - 1], after = text[at + term.length];
    if (!(before && /[a-z0-9]/.test(before)) && !(after && /[a-z0-9]/.test(after))) return true;
  }
  return false;
};

/** Check message text for a module name or alias */
const findMentionedModule = (text: string | null | undefined): string | null => {
  if (!text) return null;
  const t = String(text).toLowerCase();
  for (const id of KNOWN_COMPAT_MODULES) { if (mentions(t, id)) return id; }
  for (const [id, aliases] of MODULE_ALIASES) { for (const a of aliases) { if (mentions(t, a)) return id; } }
  return null;
};

const hasBSRInStack = (cleaned: string | null): boolean => cleaned ? String(cleaned).includes(BSR_PATH_SEGMENT) : false;

const hasBSRReference = (text: string | null | undefined): boolean => {
  if (!text) return false;
  const l = String(text).toLowerCase();
  return l.includes("blind-skill-rolls") || l.includes("blind skill rolls") || l.includes("[bsr]");
};

const formatConsoleArgs = (args: unknown[]): string => {
  if (!args.length) return "";
  if (typeof args[0] === "string" && args[0].includes("%c")) {
    let fmt = args[0];
    const rest = args.slice(1);
    let styleCount = 0;
    fmt = fmt.replace(/%c/g, () => { styleCount++; return ""; });
    const meaningful = rest.slice(styleCount);
    return [fmt.trim(), ...meaningful.map(normalizeToString)].filter(Boolean).join(" ");
  }
  return args.map(normalizeToString).join(" ");
};

/* ---------- BSR-relevance filter ---------- */

interface RelevanceResult {
  relatedToBSR: boolean;
  inclusionReason: string | null;
}

interface RelevanceInput {
  message: string;
  file: string | null;
  origin: string | null;
  moduleId: string | null;
}

const determineBSRRelevance = ({ message, file, origin, moduleId }: RelevanceInput, cleaned: string | null): RelevanceResult => {
  if (file && String(file).includes(BSR_PATH_SEGMENT))
    return { relatedToBSR: true, inclusionReason: "direct BSR source file" };

  const detected = origin ?? moduleId;
  // classifyOrigin prefers BSR whenever a BSR frame is present, so mixed stacks need their own lookup.
  const compat = firstCompatInStack(cleaned)
    ?? (detected && detected !== BSR_ID && KNOWN_COMPAT_MODULES.includes(detected) ? detected : null);

  if (hasBSRInStack(cleaned))
    return { relatedToBSR: true, inclusionReason: compat ? `compat module '${compat}' called from BSR path` : "BSR in call stack" };

  if (origin === BSR_ID || moduleId === BSR_ID)
    return { relatedToBSR: true, inclusionReason: "origin is BSR module" };

  if (hasBSRReference(message))
    return { relatedToBSR: true, inclusionReason: compat ? `compat module '${compat}' message references BSR` : "BSR referenced in message" };

  return { relatedToBSR: false, inclusionReason: null };
};

/* ---------- unified capture pipeline ---------- */

const captureEntry = ({ level, message, rawStack, source, file, line, column }: CaptureEntry): void => {
  const cleaned       = stripOwnFrames(rawStack);
  const effectiveFile = file ?? fileFromStack(cleaned);
  // The stack is searched for module paths only; a module name somewhere in its text is no evidence of an origin.
  const origin        = classifyOrigin(effectiveFile, cleaned)
                        ?? findMentionedModule(message);
  const moduleId      = moduleIdFromPath(effectiveFile)
                        ?? moduleIdFromStack(cleaned)
                        ?? origin;

  const entry = {
    level,
    message: String(message ?? ""),
    stack:   rawStack ?? null,
    source,
    file:    effectiveFile ?? null,
    line:    line ?? null,
    column:  column ?? null,
    origin:  origin ?? null,
    moduleId: moduleId ?? null
  };

  if (_liveCaptureActive) {
    pushLiveLog(entry);
  }

  const { relatedToBSR, inclusionReason } = determineBSRRelevance(entry, cleaned);
  if (relatedToBSR) {
    pushLog({ ...entry, relatedToBSR, inclusionReason });
  }
};

// =====================================================================
//  Passive Capture (always-on, non-invasive)
// =====================================================================

// ES modules are evaluated once; the flag only documents that these listeners are installed a single time.
let passiveListenersInstalled = false;
if (!passiveListenersInstalled) {
  passiveListenersInstalled = true;

  window.addEventListener("error", (ev: ErrorEvent) => {
    if (_capturing) return;
    if (ev.target !== window && ev.target !== globalThis) return;
    _capturing = true;
    try {
      const err = ev?.error;
      captureEntry({
        level: "error",
        message: err?.message ?? ev?.message ?? "Unknown error",
        rawStack: err?.stack ?? null,
        source: "window.error",
        file:   ev?.filename ?? null,
        line:   ev?.lineno ?? null,
        column: ev?.colno ?? null
      });
    } catch { /* ignore */ } finally { _capturing = false; }
  });

  window.addEventListener("error", (ev: Event) => {
    if (_capturing) return;
    const el = ev.target as HTMLElement | null;
    if (!el || el === (window as unknown as HTMLElement) || el === (globalThis as unknown as HTMLElement) || !el.tagName) return;
    _capturing = true;
    try {
      const src = (el as HTMLImageElement).src || (el as HTMLLinkElement).href || "";
      captureEntry({
        level: "error",
        message: `Failed to load resource: <${el.tagName.toLowerCase()}> ${src}`,
        rawStack: null,
        source: "window.error.resource",
        file: src || null
      });
    } catch { /* ignore */ } finally { _capturing = false; }
  }, true);

  window.addEventListener("unhandledrejection", (ev: PromiseRejectionEvent) => {
    if (_capturing) return;
    _capturing = true;
    try {
      const reason = ev?.reason;
      captureEntry({
        level: "error",
        message: reason?.message ?? String(reason ?? "Unhandled promise rejection"),
        rawStack: reason?.stack ?? null,
        source: "window.unhandledrejection"
      });
    } catch { /* ignore */ } finally { _capturing = false; }
  });
}

// =====================================================================
//  Live Capture (only while troubleshooter window is open)
// =====================================================================

let _restoreLiveCapture: (() => void) | null = null;

const startLiveCapture = (): void => {
  if (_liveCaptureActive) return;
  _liveCaptureActive = true;
  _liveCaptureStartedAt = new Date().toISOString();
  clearLiveLog();

  // Each installation keeps its own originals: a wrapper reference that someone else stored keeps forwarding after
  // the window closed, and only stops capturing.
  const originalWarn  = console.warn;
  const originalError = console.error;
  const originalFetch = window.fetch;
  let active = true;

  const warnWrapper = (...args: unknown[]): void => {
    originalWarn.apply(console, args);
    if (!active || _capturing) return;
    _capturing = true;
    try {
      const message = formatConsoleArgs(args);
      captureEntry({ level: "warn", message, rawStack: new Error().stack, source: "console.warn" });
    } catch { /* ignore */ } finally { _capturing = false; }
  };

  const errorWrapper = (...args: unknown[]): void => {
    originalError.apply(console, args);
    if (!active || _capturing) return;
    _capturing = true;
    try {
      const errObj  = args[0] instanceof Error ? args[0] : null;
      const message = errObj ? errObj.message : formatConsoleArgs(args);
      const stk     = errObj?.stack ?? new Error().stack ?? null;
      captureEntry({ level: "error", message, rawStack: stk, source: "console.error" });
    } catch { /* ignore */ } finally { _capturing = false; }
  };

  const fetchWrapper = function (this: typeof globalThis, ...args: Parameters<typeof fetch>): ReturnType<typeof fetch> {
    const url = typeof args[0] === "string" ? args[0] : (args[0] as Request)?.url ?? "";
    const relevant = active && KNOWN_COMPAT_MODULES.some(id => url.includes(`modules/${id}/`));
    if (!relevant) return originalFetch.apply(this, args);

    return originalFetch.apply(this, args).then(
      (resp: Response) => {
        if (!resp.ok && active && !_capturing) {
          _capturing = true;
          try {
            captureEntry({
              level: "warn",
              message: `Fetch failed: ${resp.status} ${resp.statusText} – ${url}`,
              rawStack: null, source: "fetch", file: url
            });
          } catch { /* ignore */ } finally { _capturing = false; }
        }
        return resp;
      },
      (err: Error) => {
        if (active && !_capturing) {
          _capturing = true;
          try {
            captureEntry({
              level: "error",
              message: `Fetch error: ${err?.message ?? err} – ${url}`,
              rawStack: err?.stack ?? null, source: "fetch", file: url
            });
          } catch { /* ignore */ } finally { _capturing = false; }
        }
        throw err;
      }
    );
  };

  console.warn  = warnWrapper as typeof console.warn;
  console.error = errorWrapper as typeof console.error;
  window.fetch  = fetchWrapper as typeof window.fetch;

  _restoreLiveCapture = (): void => {
    active = false;
    // Only take back our own wrappers; one installed on top by someone else stays and reaches the original through ours.
    if (console.warn === warnWrapper)   console.warn  = originalWarn;
    if (console.error === errorWrapper) console.error = originalError;
    if (window.fetch === fetchWrapper)  window.fetch  = originalFetch;
  };
};

const stopLiveCapture = (): void => {
  if (!_liveCaptureActive) return;
  _liveCaptureActive = false;
  _restoreLiveCapture?.();
  _restoreLiveCapture = null;
};

// =====================================================================
//  Utility helpers
// =====================================================================

const safeGetSetting = (ns: string, key: string, fb: unknown = null): unknown => { try { return game.settings.get(ns, key); } catch { return fb; } };
const safeJson = (v: unknown): unknown => {
  if (v === undefined || v === null) return v ?? null;
  const t = typeof v;
  if (t === "string" || t === "number" || t === "boolean") return v;
  try { return JSON.parse(JSON.stringify(v)); } catch { try { return String(v); } catch { return "<unserializable>"; } }
};
const stringifyVal = (v: unknown): string => {
  if (v === null) return "null"; if (v === undefined) return "undefined";
  if (typeof v === "string") return v;
  try { return JSON.stringify(v); } catch { return String(v); }
};
const downloadJsonText = (text: string): void => {
  const blob = new Blob([text], { type: "application/json;charset=utf-8" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a"); a.href = url; a.download = FILE_NAME; a.click();
  // The download starts asynchronously in some browsers; the address stays valid until it has.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};
const downloadJson = (obj: unknown): void => downloadJsonText(JSON.stringify(obj, null, 2));

// =====================================================================
//  Settings display helpers
// =====================================================================

const localizeMaybe = (s: string | null | undefined): string | null | undefined => { if (!s || typeof s !== "string") return s; try { const loc = game.i18n?.localize?.(s); return loc && loc !== s ? loc : s; } catch { return s; } };

const displayNameForSetting = (key: string): string => {
  const k = String(key ?? ""), lower = k.toLowerCase();
  if (lower.startsWith("ability_")) {
    const abilityKey = lower.replace(/^ability_/, "").replace(/_private$/, "");
    try { const entry = CONFIG?.DND5E?.abilities?.[abilityKey]; if (entry?.label) return localizeMaybe(entry.label) as string; } catch { /* ignore */ }
  }
  if (lower.startsWith("save_")) {
    const abilityKey = lower.replace(/^save_/, "").replace(/_private$/, "");
    try { const entry = CONFIG?.DND5E?.abilities?.[abilityKey]; if (entry?.label) return localizeMaybe(entry.label) as string; } catch { /* ignore */ }
  }
  if (lower.startsWith("skill_")) {
    const baseSkill = lower.replace(/^skill_/, "").replace(/_private$/, "");
    try { const entry = CONFIG?.DND5E?.skills?.[baseSkill]; if (entry?.label) return entry.label; } catch { /* ignore */ }
    return baseSkill;
  }
  try { const meta = game.settings?.settings?.get(`${MOD}.${k}`); const rawName = meta?.name ?? null; if (rawName) return localizeMaybe(rawName) as string; } catch { /* ignore */ }
  return `${MOD}.${k}`;
};

const groupNameForSetting = (key: string): string => {
  const k = String(key ?? "").toLowerCase();
  if (k.startsWith("skill")) return k.endsWith("_private") ? "Skills Private" : "Skills Blind";
  if (k.startsWith("ability_")) return k.endsWith("_private") ? "Ability Checks Private" : "Ability Checks Blind";
  if (k.startsWith("save_")) return k.endsWith("_private") ? "Saving Throws Private" : "Saving Throws Blind";
  if (k.startsWith("ff"))    return k.startsWith("ffplayer") ? "Fast Forward Player" : "Fast Forward GM";
  if (k.startsWith("death") || k.includes("deathsave")) return "Death Saves";
  if (k === "hideforeignsecrets" || k === "muteforeignsecretsounds" || k === "bsrsanitizepublicgm" || k === "bsrtrustedseedetails" || k.includes("npc") || k.includes("reveal")) return "Chat Display & Privacy";
  if (k.startsWith("debug") || k === "showsyncmessages" || k === "bsrtheme") return "Other BSR Settings";
  if (k.startsWith("dsn") || k.includes("dicesonice") || k.includes("ghost")) return "Dice So Nice";
  return "Other";
};

const groupOrder = ["Skills Blind","Skills Private","Ability Checks Blind","Ability Checks Private","Saving Throws Blind","Saving Throws Private","Death Saves","Fast Forward GM","Fast Forward Player","Chat Display & Privacy","Other BSR Settings","Dice So Nice","Other"];

interface GroupMeta {
  labelKey: string;
  tagKey?: string;
}

// Group names are internal identifiers; what the window shows is localized from these keys.
const BLIND_TAG = { tagKey: "BSR.Common.Label.Blind" };
const PRIVATE_TAG = { tagKey: "BSR.Common.Label.Private" };
const GROUP_META: Readonly<Record<string, GroupMeta>> = Object.freeze({
  "Skills Blind": { labelKey: "BSR.Skills.Section.Skills", ...BLIND_TAG },
  "Skills Private": { labelKey: "BSR.Skills.Section.Skills", ...PRIVATE_TAG },
  "Ability Checks Blind": { labelKey: "BSR.AbilityChecks.Section.AbilityChecks", ...BLIND_TAG },
  "Ability Checks Private": { labelKey: "BSR.AbilityChecks.Section.AbilityChecks", ...PRIVATE_TAG },
  "Saving Throws Blind": { labelKey: "BSR.Saves.Section.Saves", ...BLIND_TAG },
  "Saving Throws Private": { labelKey: "BSR.Saves.Section.Saves", ...PRIVATE_TAG },
  "Fast Forward GM": { labelKey: "BSR.FastForward.Section.GM" },
  "Fast Forward Player": { labelKey: "BSR.FastForward.Section.Player" },
  "Death Saves": { labelKey: "BSR.DeathSaves.Title" },
  "Chat Display & Privacy": { labelKey: "BSR.Chat.Title" },
  "Other BSR Settings": { labelKey: "BSR.Troubleshooter.Group.OtherBSR" },
  "Other": { labelKey: "BSR.Troubleshooter.Group.Other" }
});

const groupDisplay = (group: string): { label: string; tag: string | null } => {
  const meta = GROUP_META[group];
  if (!meta) return { label: group, tag: null };
  return { label: L(meta.labelKey), tag: meta.tagKey ? L(meta.tagKey) : null };
};

interface PairedHeaderDef {
  left: string;
  right: string;
}

const PAIRED_GROUPS: readonly [string, string][]     = Object.freeze([["Skills Blind","Skills Private"],["Ability Checks Blind","Ability Checks Private"],["Saving Throws Blind","Saving Throws Private"],["Fast Forward GM","Fast Forward Player"]]) as readonly [string, string][];
const PAIRED_HEADER_KEYS: Readonly<Record<string, PairedHeaderDef>> = Object.freeze({ "Skills Blind": { left: "enabled", right: "blindRollersChat" }, "Ability Checks Blind": { left: "abilityChecksEnabled", right: "blindRollersAbilityChat" }, "Saving Throws Blind": { left: "savesEnabled", right: "blindRollersSaveChat" } });
const HEADER_KEY_SET     = new Set(Object.values(PAIRED_HEADER_KEYS).flatMap(v => [v.left, v.right]).filter(Boolean));

const getPath = (obj: unknown, path: string): unknown => {
  if (!obj) return undefined; const parts = String(path).split("."); let cur: any = obj;
  for (const p of parts) { if (cur == null) return undefined; cur = cur[p]; } return cur;
};
const firstDefined = (obj: unknown, paths: string[]): unknown => { for (const p of paths) { const v = getPath(obj, p); if (v !== undefined) return v; } return undefined; };

const buildMidiSummaryRows = (): MidiRow[] => {
  const rows: MidiRow[] = []; const midiActive = !!game.modules?.get("midi-qol")?.active; if (!midiActive) return rows;
  const unknown = L("BSR.Troubleshooter.Value.Unknown");
  const ew = safeGetSetting("midi-qol", "EnableWorkflow", undefined);
  rows.push({ label: L("BSR.Troubleshooter.Midi.EnableWorkflow"), value: ew === undefined ? unknown : stringifyVal(ew) });
  const cfg = safeGetSetting("midi-qol", "ConfigSettings", null);
  rows.push({ label: L("BSR.Troubleshooter.Midi.GmFastForward"),     value: stringifyVal(firstDefined(cfg, ["gmAutoFastForward","gmAutoFastForwardRolls","gmAutoFastForwardAbilityRolls","gmAutoFastForwardAbility","gm.autoFastForwardRolls","gm.autoFastForwardAbilityRolls","workflow.gm.autoFastForwardRolls","workflow.gm.autoFastForwardAbilityRolls"]) ?? unknown) });
  rows.push({ label: L("BSR.Troubleshooter.Midi.PlayerFastForward"), value: stringifyVal(firstDefined(cfg, ["autoFastForward","autoFastForwardRolls","autoFastForwardAbilityRolls","playerAutoFastForwardRolls","playerAutoFastForwardAbilityRolls","player.autoFastForwardRolls","workflow.player.autoFastForwardRolls"]) ?? unknown) });
  rows.push({ label: L("BSR.Troubleshooter.Midi.BlindSkills"), value: stringifyVal(firstDefined(cfg, ["rollSkillsBlind","workflow.rollSkillsBlind","blind.rollSkillsBlind"]) ?? unknown) });
  rows.push({ label: L("BSR.Troubleshooter.Midi.BlindChecks"), value: stringifyVal(firstDefined(cfg, ["rollChecksBlind","workflow.rollChecksBlind","blind.rollChecksBlind"]) ?? unknown) });
  rows.push({ label: L("BSR.Troubleshooter.Midi.BlindSaves"), value: stringifyVal(firstDefined(cfg, ["rollSavesBlind","workflow.rollSavesBlind","blind.rollSavesBlind"]) ?? unknown) });
  return rows;
};

// =====================================================================
//  Export / Report builder
// =====================================================================

const getBsrSettingsDump = (): BsrSettingDump[] => {
  const out: BsrSettingDump[] = [];
  try {
    const all = game.settings?.settings; if (!all) return out;
    for (const [, setting] of all.entries()) {
      if (!setting || setting.namespace !== MOD) continue;
      out.push({ key: setting.key!, value: safeJson(safeGetSetting(MOD, setting.key!, "<unreadable>")), scope: setting.scope, config: !!setting.config, type: setting.type?.name ?? typeof safeGetSetting(MOD, setting.key!, null) });
    }
    out.sort((a, b) => a.key.localeCompare(b.key));
  } catch { /* ignore */ }
  return out;
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replaces whole occurrences of the names; a name inside a longer word stays. */
function maskNames(text: string, names: readonly string[], placeholder: string): string {
  for (const name of names) {
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, "gu"), placeholder);
  }
  return text;
}

/** Applies the function to every string value of a JSON-like structure; keys and other values stay as they are. */
function mapStrings<T>(value: T, change: (text: string) => string): T {
  if (typeof value === "string") return change(value) as unknown as T;
  if (Array.isArray(value)) return value.map(entry => mapStrings(entry, change)) as unknown as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, mapStrings(entry, change)])) as T;
  }
  return value;
}

/**
 * The export is meant to be attached to bug reports. Its fields carry no user or world name. Captured messages,
 * stacks, and file paths are free text from this module and others, so they are cleaned as far as that can be done
 * mechanically: the address the game is reached at, the world's folder name, and in the captured logs the world title
 * and the names of the world's users. Text from other modules can still name actors or scenes; the window says so.
 */
const withoutPrivateDetails = (report: ReportObject): ReportObject => {
  try {
    const { origin, host } = window.location;
    const worldId = String(game.world?.id ?? "");
    const address = (text: string): string => {
      if (origin) text = text.split(origin).join("<origin>");
      // The bare host only counts inside an address; as a plain word it may be part of any name.
      if (host) text = text.split(`//${host}`).join("//<host>");
      if (worldId) text = text.split(`worlds/${worldId}/`).join("worlds/<world>/");
      return text;
    };
    const names = Array.from(game.users?.values?.() ?? []).map(user => String(user.name ?? "")).filter(name => name.length >= 3);
    const worldTitle = String(game.world?.title ?? "");
    const freeText = (text: string): string => {
      text = maskNames(text, names, "<user>");
      return worldTitle.length >= 3 ? maskNames(text, [worldTitle], "<world>") : text;
    };
    const cleaned = mapStrings(report, address);
    cleaned.filteredLog = mapStrings(cleaned.filteredLog, freeText);
    cleaned.liveConsoleCapture.entries = mapStrings(cleaned.liveConsoleCapture.entries, freeText);
    return cleaned;
  } catch { return report; }
};

const buildReportObject = (): ReportObject => {
  const now  = new Date().toISOString();
  const self = game.modules?.get(MOD);
  const bsrSettings     = getBsrSettingsDump();
  const installedModules: ModuleInfo[] = (() => { try { return Array.from(game.modules?.values?.() ?? []).map((m: FoundryModule) => ({ id: m.id, title: m.title ?? m.id, version: m.version ?? null, active: !!m.active, compatibility: safeJson(m.compatibility ?? null) })).sort((a, b) => a.id.localeCompare(b.id)); } catch { return []; } })();

  let midiQol: ReportObject["midiQol"] = null;
  if (game.modules?.get("midi-qol")?.active) { midiQol = { version: game.modules.get("midi-qol")?.version ?? null, enableWorkflow: safeJson(safeGetSetting("midi-qol", "EnableWorkflow", null)), configSettings: safeJson(safeGetSetting("midi-qol", "ConfigSettings", null)) }; }

  const activeCompatModules = KNOWN_COMPAT_MODULES
    .filter(id => id !== BSR_ID && !!game.modules?.get(id)?.active)
    .map(id => ({ id, version: game.modules.get(id)?.version ?? null }));

  return withoutPrivateDetails({
    schema: "bsr.troubleshooter", schemaVersion: 4, generatedAt: now,

    exportMeta: {
      timestamp: now,
      moduleVersion: self?.version ?? null,
      foundryVersion: game.version ?? null,
      dnd5eVersion: game.system?.version ?? null,
      browser: typeof navigator !== "undefined" ? navigator.userAgent : null,
      activeCompatModules
    },

    module: { id: MOD, title: self?.title ?? MOD, version: self?.version ?? null },
    core: { foundryVersion: game.version ?? null, build: safeJson(game.build ?? null), release: safeJson(game.release ?? null) },
    system: { id: game.system?.id ?? null, title: game.system?.title ?? null, version: game.system?.version ?? null },
    user:   { isGM: !!game.user?.isGM, isActiveGM: !!game.user?.isActiveGM },
    browser: { userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null },
    bsrSettings,
    midiQol,
    modules: installedModules,

    filteredLog:    safeJson(logBuffer),

    liveConsoleCapture: {
      info: {
        startedAt: _liveCaptureStartedAt,
        isActive: _liveCaptureActive,
        entryCount: liveConsoleBuffer.length
      },
      entries: safeJson(liveConsoleBuffer)
    }
  });
};

// =====================================================================
//  ApplicationV2 UI
// =====================================================================

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

class BsrTroubleshooterApp extends HandlebarsApplicationMixin(ApplicationV2) {
  _canRender(): void { assertGmMayOpen(); }

  static DEFAULT_OPTIONS = {
    id: "bsr-troubleshooter", classes: ["bsr-ts-window", "bsr-theme"],
    window: { title: "BSR.Troubleshooter.Title", resizable: true },
    position: { width: 960, height: 640 },
    actions: {
      // Not "tab": ApplicationV2 reserves that action for its own tab groups.
      showTab: BsrTroubleshooterApp.prototype._onShowTabAction,
      reload: BsrTroubleshooterApp.prototype._onReloadAction,
      clearLog: BsrTroubleshooterApp.prototype._onClearLogAction,
      export: BsrTroubleshooterApp.prototype._onExportAction
    }
  };
  static PARTS = { main: { template: `modules/${MOD}/templates/bsr-troubleshooter.hbs`, scrollable: [".bsr-ts__body"] } };

  #activeTab = "summary";
  // Built once per window and on "Reload"; switching tabs only re-renders it.
  #report: ReportObject | null = null;

  async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const report  = this.#report ??= buildReportObject();
    const modules = report.modules ?? [];
    const allModulesRows = modules.map(m => ({ id: m.id, title: m.title, active: !!m.active, version: m.version ?? "", foundry: (m.compatibility as ModuleCompatibility)?.verified ?? (m.compatibility as ModuleCompatibility)?.minimum ?? "" })).sort((a, b) => { if (a.active !== b.active) return a.active ? -1 : 1; return (a.title ?? "").toLowerCase().localeCompare((b.title ?? "").toLowerCase()) || (a.id ?? "").localeCompare(b.id ?? ""); });

    const grouped: Record<string, SettingsRow[]> = {}, headerItems: Record<string, SettingsRow> = {};
    for (const s of report.bsrSettings ?? []) {
      if (HEADER_KEY_SET.has(s.key)) { headerItems[s.key] = { name: displayNameForSetting(s.key), value: stringifyVal(s.value) }; continue; }
      const group = groupNameForSetting(s.key); (grouped[group] ??= []).push({ name: displayNameForSetting(s.key), value: stringifyVal(s.value) });
    }

    const bsrSettingsGroups = Object.entries(grouped).sort((a, b) => { const ai = groupOrder.indexOf(a[0]), bi = groupOrder.indexOf(b[0]); return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi) || a[0].localeCompare(b[0]); }).map(([group, items]) => ({ group, items: items.sort((x, y) => x.name.localeCompare(y.name)) }));

    const pairedLeftSet = new Set(PAIRED_GROUPS.map(p => p[0])), pairedRightSet = new Set(PAIRED_GROUPS.map(p => p[1]));
    const pairMap: Record<string, string> = Object.fromEntries(PAIRED_GROUPS), processed = new Set<string>(), settingsLayout: unknown[] = [];
    for (const g of bsrSettingsGroups) {
      if (processed.has(g.group)) continue; processed.add(g.group);
      const meta = groupDisplay(g.group);
      if (pairedLeftSet.has(g.group)) {
        const rightName = pairMap[g.group], right = bsrSettingsGroups.find(x => x.group === rightName); processed.add(rightName);
        const rightMeta  = groupDisplay(rightName);
        const hdrDef     = PAIRED_HEADER_KEYS[g.group];
        settingsLayout.push({ paired: true, left: { headerItem: hdrDef ? headerItems[hdrDef.left] ?? null : null, label: meta.label, tag: meta.tag, items: g.items }, right: right ? { headerItem: hdrDef ? headerItems[hdrDef.right] ?? null : null, label: rightMeta.label, tag: rightMeta.tag, items: right.items } : null });
      } else if (!pairedRightSet.has(g.group)) {
        settingsLayout.push({ paired: false, group: { label: meta.label, tag: meta.tag, items: g.items } });
      }
    }

    const activeCount = modules.filter(m => m.active).length;
    return {
      activeTab: this.#activeTab,
      debugMode: getDebugMode(),
      debugModeChoices: [
        { value: "none", label: L("BSR.Troubleshooter.Option.DebugNone") },
        { value: "warnings", label: L("BSR.Troubleshooter.Option.DebugWarnings") },
        { value: "info", label: L("BSR.Troubleshooter.Option.DebugInfo") },
        { value: "debug", label: L("BSR.Troubleshooter.Option.DebugDebug") }
      ],
      summaryRows: [
        { label: L("BSR.Troubleshooter.Summary.FoundryVersion"), value: report.core?.foundryVersion ?? "" },
        { label: L("BSR.Troubleshooter.Summary.System"), value: `${report.system?.id ?? ""} ${report.system?.version ?? ""}`.trim() },
        { label: L("BSR.Troubleshooter.Summary.BSRVersion"), value: report.module?.version ?? "" },
        { label: L("BSR.Troubleshooter.Summary.ModuleCount"), value: LF("BSR.Troubleshooter.Summary.ModuleCountValue", { active: activeCount, total: modules.length }) }
      ],
      settingsLayout, midiSettingsRows: buildMidiSummaryRows(),
      problemsRows: (logBuffer ?? []).map((e: LogEntry) => ({
        time: e.time, level: e.level, source: e.source,
        message: e.message,
        origin: e.origin ?? L("BSR.Troubleshooter.Value.Unknown"),
        inclusionReason: e.inclusionReason ?? ""
      })),
      allModulesRows,
      labels: {
        tabSummary:       L("BSR.Troubleshooter.Tab.Summary"),
        tabProblems:      L("BSR.Troubleshooter.Tab.Problems"),
        tabAllModules:    L("BSR.Troubleshooter.Tab.AllModules"),
        sectionEnv:       L("BSR.Troubleshooter.Section.Environment"),
        sectionSettings:  L("BSR.Troubleshooter.Section.BSRSettings"),
        sectionMidi:      L("BSR.Troubleshooter.Section.MidiQOLSettings"),
        sectionErrors:    L("BSR.Troubleshooter.Section.Errors"),
        sectionAllMods:   L("BSR.Troubleshooter.Section.AllModules"),
        thSetting:        L("BSR.Troubleshooter.Table.Setting"),
        thValue:          L("BSR.Troubleshooter.Table.Value"),
        thTime:           L("BSR.Troubleshooter.Table.Time"),
        thLevel:          L("BSR.Troubleshooter.Table.Level"),
        thOrigin:         L("BSR.Troubleshooter.Table.Origin"),
        thSource:         L("BSR.Troubleshooter.Table.Source"),
        thMessage:        L("BSR.Troubleshooter.Table.Message"),
        thModuleID:       L("BSR.Troubleshooter.Table.ModuleID"),
        thStatus:         L("BSR.Troubleshooter.Table.Status"),
        thTitle:          L("BSR.Troubleshooter.Table.Title"),
        thVersion:        L("BSR.Troubleshooter.Table.Version"),
        thFoundry:        L("BSR.Troubleshooter.Table.Foundry"),
        badgeActive:      L("BSR.Troubleshooter.Badge.Active"),
        badgeOff:         L("BSR.Troubleshooter.Badge.Off"),
        hintErrorCapture: L("BSR.Troubleshooter.Hint.ErrorCapture"),
        hintNoErrors:     L("BSR.Troubleshooter.Hint.NoErrors"),
        hintExportNote:   L("BSR.Troubleshooter.Hint.ExportNote"),
        btnReload:        L("BSR.Troubleshooter.Button.Reload"),
        btnClearLog:      L("BSR.Troubleshooter.Button.ClearLog"),
        btnExportData:    L("BSR.Troubleshooter.Button.ExportData"),
        lblDebug:         L("BSR.Troubleshooter.Label.Debug"),
        hintDebug:        L("BSR.Troubleshooter.Settings.DebugMode.Hint")
      }
    };
  }

  _onRender(_context: Record<string, unknown>, _options: Record<string, unknown>): void {
    super._onRender(_context, _options);
    startLiveCapture();
    applyThemeToElement(this.element);
    this.element?.querySelector("[data-action='debugMode']")?.addEventListener("change", async (ev: Event) => {
      const val = (ev.currentTarget as HTMLSelectElement).value;
      try { await game.settings.set(MOD, "debugMode", val); setDebugMode(val); } catch (e) { dbgWarn("troubleshooter | storing the debug mode failed", e); }
    });
  }

  _onShowTabAction(_event: Event, target: HTMLElement): void {
    this.#activeTab = target.dataset.tab ?? "summary";
    void this.render({ force: true });
  }

  _onReloadAction(): void {
    this.#report = null;
    void this.render({ force: true });
  }

  _onClearLogAction(): void {
    clearLog(); clearLiveLog();
    ui.notifications.info(L("BSR.Troubleshooter.Notification.LogCleared"));
    this._onReloadAction();
  }

  /** Builds the report at click time, so entries captured after rendering are part of the export. */
  _onExportAction(): void { downloadJson(buildReportObject()); }

  async close(options: Record<string, unknown> = {}): Promise<void> {
    stopLiveCapture();
    return super.close(options);
  }

  static open(): void { new BsrTroubleshooterApp().render({ force: true }); }
}

Hooks.once("init", () => {
  try {
    game.settings.register(MOD, "debugMode", {
      name:  "BSR.Troubleshooter.Settings.DebugMode.Name",
      scope: "client", config: false, type: String,
      choices: { none: "BSR.Troubleshooter.Option.DebugNone", warnings: "BSR.Troubleshooter.Option.DebugWarnings", info: "BSR.Troubleshooter.Option.DebugInfo", debug: "BSR.Troubleshooter.Option.DebugDebug" },
      default: "none",
      onChange: (value: unknown) => { try { setDebugMode(value); } catch { /* ignore */ } }
    });
    // Client settings are readable right after registration, so output between init and ready follows the stored level.
    try { setDebugMode(game.settings.get(MOD, "debugMode")); } catch { /* ignore */ }
  } catch (e) { console.warn("[BSR]", "Failed to register debug mode setting:", e); }

  try {
    game.settings.registerMenu(MOD, "troubleshooter", {
      name: "BSR.Troubleshooter.Title",
      label: "BSR.Troubleshooter.Button.Open",
      hint: "BSR.Troubleshooter.Note.MenuHint",
      icon: "fa-solid fa-stethoscope", restricted: true, type: BsrTroubleshooterApp
    });
  } catch (e) { console.warn("BSR | Failed to register troubleshooter menu:", e); }
});

Hooks.once("ready", () => {
  try {
    const stored = game.settings.get(MOD, "debugMode");
    setDebugMode(stored);
    // "all" was removed as a choice; rewrite a stored selection so the client setting matches an offered value again.
    if (String(stored).toLowerCase() === "all") void Promise.resolve(game.settings.set(MOD, "debugMode", "debug")).catch(() => { /* ignore */ });
  } catch { /* ignore */ }
});

Hooks.once("init", () => {
  const mod = game.modules.get(MOD);
  if (mod) {
    mod.api = Object.freeze({
      // The troubleshooter is a GM tool (its menu entry is GM-restricted); the window and the report follow that.
      open: () => BsrTroubleshooterApp.open(),
      export: () => { if (game.user?.isGM) downloadJson(buildReportObject()); },
      clearLog: () => { clearLog(); clearLiveLog(); },
      buildReportObject: () => (game.user?.isGM ? buildReportObject() : null),
      capture: ({ level = "warn", message = "", source = "api", origin = null }: { level?: string; message?: string; source?: string; origin?: string | null } = {}) => {
        pushLog({
          level, message: String(message), source, origin,
          relatedToBSR: true, inclusionReason: "manual API capture"
        });
      }
    });
  }
});
