export const MIDI_ID = "midi-qol";
export const MIDI_CONFIG_KEY = `${MIDI_ID}.ConfigSettings`;

export function isMidiActive(): boolean {
  try { return game.modules.get(MIDI_ID)?.active === true; } catch { return false; }
}

export function notifyGm(message: string): void {
  if (game.user?.isGM) ui.notifications.info(message);
}

// Setting ids this client is writing right now. Both sync modules write `midi-qol.ConfigSettings`, so they share one
// filter: a setting event for such an id is an echo of the sync itself, whichever module wrote it.
const ownWrites = new Map<string, number>();

export async function writeTracked(id: string, write: () => Promise<unknown>): Promise<void> {
  ownWrites.set(id, (ownWrites.get(id) ?? 0) + 1);
  try { await write(); }
  finally {
    const left = (ownWrites.get(id) ?? 1) - 1;
    if (left > 0) ownWrites.set(id, left); else ownWrites.delete(id);
  }
}

export const isOwnWrite = (id: string): boolean => ownWrites.has(id);

/**
 * MidiQOL can hide every blind card on player clients with an inline `display: none`, the roller's own card included.
 * Whether a roller sees an own blind card is BSR's decision, so BSR takes that one style back for a card it releases
 * to its roller. Without MidiQOL the inline style belongs to somebody else and is left alone.
 */
export function releaseCardHiddenByMidi(card: HTMLElement): void {
  if (isMidiActive() && card.style.display === "none") card.style.removeProperty("display");
}
