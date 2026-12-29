export const MOD = "blind-skill-rolls";
export const BLIND = "blind";
export const GMROLL = "gm";
export const PENDING_TIMEOUT_MS = 5000;
// Stored values of `bsrDeathSavesMode`. `privatroll` is a historic spelling that stays for existing worlds.
export const DEATH_MODE_PUBLIC = "public";
export const DEATH_MODE_PRIVATE = "privatroll";
export const DEATH_MODE_BLIND = "blindroll";
export const DEATH_MODES = [DEATH_MODE_PUBLIC, DEATH_MODE_PRIVATE, DEATH_MODE_BLIND];
export const DEFAULT_BLIND_CARD_COLOR = "#d5cbd5d9";
export const DEFAULT_PRIVATE_CARD_COLOR = "#ccccd0d9";
/** Setting key of a skill's Blind GM entry (`skill_<id>`); the Private GM entry appends `_private`. */
export const skillSettingKey = (skillId) => `skill_${skillId}`;
/** The dnd5e skill ids MidiQOL knows; "all" in a MidiQOL list expands to these. */
export const SKILL_IDS = ["acr", "ani", "arc", "ath", "dec", "his", "ins", "inv", "itm", "med", "nat", "per", "prc", "prf", "rel", "slt", "ste", "sur"];
