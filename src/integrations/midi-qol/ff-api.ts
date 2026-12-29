// MidiQOL names the roll types of `gmAutoFastForward` / `autoFastForward` differently from BSR.
const MIDI_TO_BSR: Record<string, string> = { attack: "attack", damage: "damage", check: "abilityCheck", save: "savingThrow", skill: "skill", tool: "tool" };
const BSR_TO_MIDI: Record<string, string> = { attack: "attack", damage: "damage", abilityCheck: "check", savingThrow: "save", skill: "skill", tool: "tool" };

export const bsrToMidiArray = (bsrTypes: string[]): string[] =>
  bsrTypes.map(t => BSR_TO_MIDI[t]).filter(Boolean);

export const midiToBsrSet = (midiArr: string[]): Set<string> => {
  if (!Array.isArray(midiArr)) return new Set();
  return new Set(midiArr.map(v => MIDI_TO_BSR[v]).filter(Boolean));
};
