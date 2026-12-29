import { BLIND, GMROLL } from "../core/constants.js";
import { L } from "../core/i18n.js";
import { isHtmlElement } from "./windows.js";
const lockedModes = new WeakMap();
function applyModeSelect(root, mode, noteAttr, noteKey, noteClass) {
    if (!isHtmlElement(root))
        return;
    const sel = root.querySelector('select[name="rollMode"]');
    if (!sel)
        return;
    if (sel.value !== mode)
        sel.value = mode;
    sel.disabled = false;
    sel.setAttribute("aria-disabled", "true");
    sel.tabIndex = -1;
    sel.classList.add("bsr-rollmode--locked");
    if (!lockedModes.has(sel)) {
        sel.addEventListener("change", () => {
            const locked = lockedModes.get(sel);
            if (locked !== undefined && sel.value !== locked)
                sel.value = locked;
        });
    }
    lockedModes.set(sel, mode);
    const parent = sel.parentNode;
    if (!parent)
        return;
    sel.closest(".form-group")?.classList.add("bsr-rollmode-row--locked");
    const NOTE_TEXT = L(noteKey);
    const existing = parent.querySelector(`p[${noteAttr}="true"]`)
        ?? Array.from(parent.querySelectorAll("p")).find((p) => p.textContent?.trim() === NOTE_TEXT) ?? null;
    // A later lock of the same roll states the more specific reason (an entry's own note after the hidden-token note).
    if (existing) {
        existing.className = noteClass;
        if (existing.textContent !== NOTE_TEXT)
            existing.textContent = NOTE_TEXT;
        return;
    }
    const note = sel.ownerDocument.createElement("p");
    note.setAttribute(noteAttr, "true");
    note.className = noteClass;
    note.textContent = NOTE_TEXT;
    sel.insertAdjacentElement("afterend", note);
}
export const setRollConfigSelectBlind = (root, noteKey) => applyModeSelect(root, BLIND, "data-blind-note", noteKey, "bsr-rollmode-note bsr-rollmode-note--blind");
/** Locks the select to Blind GM for a roll of a hidden NPC token, which stays Blind GM whatever its entry says. */
export const setRollConfigSelectHiddenNpcBlind = (root) => setRollConfigSelectBlind(root, "BSR.HiddenToken.Note.BlindGMRoll");
export const setRollConfigSelectPrivate = (root, noteKey) => applyModeSelect(root, GMROLL, "data-private-note", noteKey, "bsr-rollmode-note bsr-rollmode-note--private");
