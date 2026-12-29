export interface ParsedColor {
  rgb: string;
  alpha: number;
}

const HEX_COLOR = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** Whether the text is a `#rrggbb` or `#rrggbbaa` color. */
export const isHexColor = (value: unknown): boolean => typeof value === "string" && HEX_COLOR.test(value.trim());

/**
 * Splits `#rrggbb` / `#rrggbbaa` into color and alpha (0-255). Text that is no such color yields the fallback, which
 * callers set to the default of the setting they edit; without one it is opaque black.
 */
export function parseHexAlpha(hex: string | null | undefined, fallback?: string): ParsedColor {
  const s = String(hex ?? "").trim();
  const m8 = s.match(/^#([0-9a-f]{6})([0-9a-f]{2})$/i);
  if (m8) return { rgb: "#" + m8[1].toLowerCase(), alpha: parseInt(m8[2], 16) };
  const m6 = s.match(/^#([0-9a-f]{6})$/i);
  if (m6) return { rgb: "#" + m6[1].toLowerCase(), alpha: 255 };
  return fallback !== undefined && isHexColor(fallback) ? parseHexAlpha(fallback) : { rgb: "#000000", alpha: 255 };
}

export function toHexAlpha(rgb: string | null | undefined, alpha: number | null | undefined): string {
  const base = String(rgb ?? "#000000").replace(/^#/, "").slice(0, 6).padStart(6, "0");
  const raw = alpha === null || alpha === undefined ? NaN : Number(alpha);
  const a = Number.isFinite(raw) ? Math.max(0, Math.min(255, Math.round(raw))) : 255;
  return "#" + base.toLowerCase() + a.toString(16).padStart(2, "0");
}

export function alphaToPercent(alpha: number): string {
  return Math.round((alpha / 255) * 100) + "%";
}
