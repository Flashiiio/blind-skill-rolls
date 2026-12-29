/** Localizes a key; returns the fallback (or the key) while the key is unknown or i18n is not ready. */
export const L = (key: string, fallback?: string): string => {
  try {
    const text = game?.i18n?.localize?.(key);
    return (text && text !== key) ? text : (fallback ?? key);
  } catch { return fallback ?? key; }
};

/** Localizes a key with placeholders (`{name}`); returns the key while it is unknown or i18n is not ready. */
export const LF = (key: string, data: Record<string, unknown>): string => {
  try {
    const text = game?.i18n?.format?.(key, data);
    return text || key;
  } catch { return key; }
};
