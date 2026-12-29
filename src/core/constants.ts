export const MOD: string    = "blind-skill-rolls";
export const BLIND: string  = "blind";
export const GMROLL: string = "gm";

export const PENDING_TIMEOUT_MS: number = 5000;

// Stored values of `bsrDeathSavesMode`. `privatroll` is a historic spelling that stays for existing worlds.
export const DEATH_MODE_PUBLIC = "public";
export const DEATH_MODE_PRIVATE = "privatroll";
export const DEATH_MODE_BLIND = "blindroll";
export const DEATH_MODES: readonly string[] = [DEATH_MODE_PUBLIC, DEATH_MODE_PRIVATE, DEATH_MODE_BLIND];

export const DEFAULT_BLIND_CARD_COLOR: string   = "#d5cbd5d9";
export const DEFAULT_PRIVATE_CARD_COLOR: string = "#ccccd0d9";

/** Setting key of a skill's Blind GM entry (`skill_<id>`); the Private GM entry appends `_private`. */
export const skillSettingKey = (skillId: string): string => `skill_${skillId}`;

/** The dnd5e skill ids MidiQOL knows; "all" in a MidiQOL list expands to these. */
export const SKILL_IDS: readonly string[] = ["acr","ani","arc","ath","dec","his","ins","inv","itm","med","nat","per","prc","prf","rel","slt","ste","sur"];
