import { BLIND, GMROLL } from "../core/constants.js";
import { L } from "../core/i18n.js";
import { isHtmlElement } from "./windows.js";

const lockedModes = new WeakMap<HTMLSelectElement, string>();

function applyModeSelect(
  root: HTMLElement | null | undefined,
  mode: string,
  noteAttr: string,
  noteKey: string,
  noteClass: string
): void {
  if (!isHtmlElement(root)) return;

  const sel = root.querySelector('select[name="rollMode"]') as HTMLSelectElement | null;
  if (!sel) return;

  if (sel.value !== mode) sel.value = mode;
  sel.disabled = false;
  sel.setAttribute("aria-disabled", "true");
  sel.tabIndex = -1;
  sel.classList.add("bsr-rollmode--locked");
  if (!lockedModes.has(sel)) {
    sel.addEventListener("change", () => {
      const locked = lockedModes.get(sel);
      if (locked !== undefined && sel.value !== locked) sel.value = locked;
    });
  }
  lockedModes.set(sel, mode);

  const parent = sel.parentNode as HTMLElement | null;
  if (!parent) return;
  sel.closest(".form-group")?.classList.add("bsr-rollmode-row--locked");

  const NOTE_TEXT: string = L(noteKey);

  const existing: HTMLParagraphElement | null = parent.querySelector(`p[${noteAttr}="true"]`)
    ?? Array.from(parent.querySelectorAll("p")).find((p: HTMLParagraphElement) => p.textContent?.trim() === NOTE_TEXT) ?? null;

  // A later lock of the same roll states the more specific reason (an entry's own note after the hidden-token note).
  if (existing) {
    existing.className = noteClass;
    if (existing.textContent !== NOTE_TEXT) existing.textContent = NOTE_TEXT;
    return;
  }

  const note = sel.ownerDocument.createElement("p");
  note.setAttribute(noteAttr, "true");
  note.className = noteClass;
  note.textContent = NOTE_TEXT;
  sel.insertAdjacentElement("afterend", note);
}

export const setRollConfigSelectBlind = (root: HTMLElement | null | undefined, noteKey: string): void =>
  applyModeSelect(root, BLIND, "data-blind-note", noteKey, "bsr-rollmode-note bsr-rollmode-note--blind");

/** Locks the select to Blind GM for a roll of a hidden NPC token, which stays Blind GM whatever its entry says. */
export const setRollConfigSelectHiddenNpcBlind = (root: HTMLElement | null | undefined): void =>
  setRollConfigSelectBlind(root, "BSR.HiddenToken.Note.BlindGMRoll");

export const setRollConfigSelectPrivate = (root: HTMLElement | null | undefined, noteKey: string): void =>
  applyModeSelect(root, GMROLL, "data-private-note", noteKey, "bsr-rollmode-note bsr-rollmode-note--private");
