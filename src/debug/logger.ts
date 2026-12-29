export interface LogEntry {
  time: string;
  level: string;
  source: string;
  message: string;
  stack: string | null;
  origin: string | null;
  file: string | null;
  line: number | null;
  column: number | null;
  moduleId: string | null;
  relatedToBSR: boolean;
  inclusionReason: string | null;
}

export interface LiveLogEntry {
  time: string;
  level: string;
  source: string;
  message: string;
  stack: string | null;
  origin: string | null;
  file: string | null;
  line: number | null;
  column: number | null;
  moduleId: string | null;
}

export type DebugLevel = "none" | "warnings" | "info" | "debug";

// Each level includes the ones before it: "info" also shows warnings.
const BSR_DEBUG_LEVELS: Readonly<Record<DebugLevel, number>> = Object.freeze({ none: 0, warnings: 1, info: 2, debug: 3 });

let _mode: DebugLevel = "none";

const normalizeMode = (v: unknown): DebugLevel => {
  const raw = String(v ?? "none").toLowerCase();
  // The former "all" level never logged more than "debug"; stored selections fall back to it.
  const m = (raw === "all" ? "debug" : raw) as DebugLevel;
  return Object.prototype.hasOwnProperty.call(BSR_DEBUG_LEVELS, m) ? m : "none";
};

const level = (): number => BSR_DEBUG_LEVELS[normalizeMode(_mode)];

const _nativeWarn:  (...args: unknown[]) => void = console.warn.bind(console);
const _nativeInfo:  (...args: unknown[]) => void = console.info.bind(console);
const _nativeDebug: (...args: unknown[]) => void = console.debug.bind(console);

const LOG_MAX      = 500;
const LIVE_LOG_MAX = 2000;

export const logBuffer: LogEntry[] = [];

export const liveConsoleBuffer: LiveLogEntry[] = [];

// Captured texts are bounded: another module may hand a whole document to `console.warn`, and serializing it runs
// inside that module's call.
const ARGUMENT_MAX_CHARS = 2000;
const ENTRY_MAX_CHARS = 8000;
const LIVE_LOG_MAX_CHARS = 2_000_000;

const clip = (text: string, max: number): string => text.length > max ? `${text.slice(0, max)}… [${text.length - max} more characters]` : text;

/** A short description of an object instead of its full serialization: a document by name and id, anything else by its first keys. */
function describeObject(value: object): string {
  const source = value as { documentName?: unknown; id?: unknown; constructor?: { name?: string } };
  if (typeof source.documentName === "string") return `[${source.documentName} ${String(source.id ?? "")}]`.replace(" ]", "]");
  if (Array.isArray(value)) return `[Array(${value.length})]`;
  const name = source.constructor?.name && source.constructor.name !== "Object" ? `${source.constructor.name} ` : "";
  const parts: string[] = [];
  for (const [key, entry] of Object.entries(value).slice(0, 10)) {
    const shown = entry === null || ["string", "number", "boolean", "undefined"].includes(typeof entry)
      ? JSON.stringify(typeof entry === "string" ? clip(entry, 120) : entry) ?? "undefined"
      : Array.isArray(entry) ? `Array(${entry.length})` : typeof entry === "function" ? "function" : "{…}";
    parts.push(`${key}: ${shown}`);
  }
  const more = Object.keys(value).length > 10 ? ", …" : "";
  return `${name}{ ${parts.join(", ")}${more} }`;
}

export const normalizeToString = (v: unknown): string => {
  if (v === null)      return "null";
  if (v === undefined) return "undefined";
  try {
    if (typeof v === "string") return clip(v, ARGUMENT_MAX_CHARS);
    if (v instanceof Error) return clip(`${v.message}\n${v.stack ?? ""}`.trim(), ARGUMENT_MAX_CHARS);
    if (typeof v === "object") return clip(describeObject(v), ARGUMENT_MAX_CHARS);
    return clip(String(v), ARGUMENT_MAX_CHARS);
  } catch { return "<unprintable>"; }
};

const clipEntry = (text: string | null): string | null => text === null ? null : clip(text, ENTRY_MAX_CHARS);

export const pushLog = ({
  level: lvl, message, stack = null, source = "console", origin = null,
  file = null, line = null, column = null, moduleId = null,
  relatedToBSR = false, inclusionReason = null
}: {
  level: string; message: string; stack?: string | null; source?: string; origin?: string | null;
  file?: string | null; line?: number | null; column?: number | null; moduleId?: string | null;
  relatedToBSR?: boolean; inclusionReason?: string | null;
}): void => {
  const entry: LogEntry = {
    time: new Date().toISOString(), level: lvl, source, message: clip(message, ENTRY_MAX_CHARS), stack: clipEntry(stack), origin,
    file, line, column, moduleId, relatedToBSR, inclusionReason
  };
  logBuffer.unshift(entry);
  if (logBuffer.length > LOG_MAX) logBuffer.length = LOG_MAX;
};

export const pushLiveLog = ({
  level: lvl, message, stack = null, source = "console", origin = null,
  file = null, line = null, column = null, moduleId = null
}: {
  level: string; message: string; stack?: string | null; source?: string; origin?: string | null;
  file?: string | null; line?: number | null; column?: number | null; moduleId?: string | null;
}): void => {
  const entry: LiveLogEntry = {
    time: new Date().toISOString(), level: lvl, source, message: clip(message, ENTRY_MAX_CHARS), stack: clipEntry(stack), origin,
    file, line, column, moduleId
  };
  liveConsoleBuffer.unshift(entry);
  liveLogChars += entrySize(entry);
  // The oldest entries go first, by count and by the total size of the captured text.
  while (liveConsoleBuffer.length > LIVE_LOG_MAX || (liveLogChars > LIVE_LOG_MAX_CHARS && liveConsoleBuffer.length > 1)) {
    const dropped = liveConsoleBuffer.pop();
    if (dropped) liveLogChars -= entrySize(dropped);
  }
};

let liveLogChars = 0;
const entrySize = (entry: LiveLogEntry): number => entry.message.length + (entry.stack?.length ?? 0);

export const clearLog     = (): void => { logBuffer.length = 0; };
export const clearLiveLog = (): void => { liveConsoleBuffer.length = 0; liveLogChars = 0; };

const BSR_TAG   = "%c[Blind Skill Rolls]";
const BSR_STYLE = "color:#7eb8f7;font-weight:bold;";

export const setDebugMode  = (mode: unknown): void    => { _mode = normalizeMode(mode); };
export const getDebugMode  = (): DebugLevel            => normalizeMode(_mode);

export const dbgWarn = (...args: unknown[]): void => {
  // A warning is always kept for the troubleshooter, whatever the debug level; the level only decides about the console.
  try {
    const combined = args.map(normalizeToString).join(" ");
    pushLog({
      level: "warn", message: combined, source: "bsr.debug",
      origin: "blind-skill-rolls", moduleId: "blind-skill-rolls",
      relatedToBSR: true, inclusionReason: "BSR debug output"
    });
  } catch { /* ignore */ }
  if (level() >= BSR_DEBUG_LEVELS.warnings) _nativeWarn(BSR_TAG, BSR_STYLE, ...args);
};

export const dbgInfo = (...args: unknown[]): void => {
  if (level() >= BSR_DEBUG_LEVELS.info) _nativeInfo(BSR_TAG, BSR_STYLE, ...args);
};

export const dbgDebug = (...args: unknown[]): void => {
  if (level() >= BSR_DEBUG_LEVELS.debug) _nativeDebug(BSR_TAG, BSR_STYLE, ...args);
};
