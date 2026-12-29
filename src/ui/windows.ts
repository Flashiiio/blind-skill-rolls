import { dbgWarn } from "../debug/logger.js";

/**
 * Whether the value is an HTML element of any window. `instanceof HTMLElement` only knows the classes of the main
 * window and is false for an element that was created in a detached one.
 */
export function isHtmlElement(value: unknown): value is HTMLElement {
  if (value instanceof HTMLElement) return true;
  const node = value as Partial<HTMLElement> | null | undefined;
  return node?.nodeType === 1 && typeof node.dataset === "object" && typeof node.querySelector === "function";
}

/**
 * Elements matching the selector in the main window and in every detached window. Foundry 14 can move a framed
 * application (a single-message popout, for example) into a browser window of its own, with its own document.
 */
export function queryAllWindows<T extends Element = HTMLElement>(selector: string): T[] {
  const detached = foundry.applications.detached;
  if (typeof detached?.querySelectorAll === "function") return detached.querySelectorAll(selector) as T[];
  return Array.from(document.querySelectorAll<T>(selector));
}

/** Runs the installer for the main document now and for the document of every detached window when it opens. */
export function onEveryDocument(install: (doc: Document) => void): void {
  install(document);
  Hooks.on("openDetachedWindow", (_id: string, win: Window) => {
    try { install(win.document); } catch (error) { dbgWarn("installing in a detached window failed", error); }
  });
}
