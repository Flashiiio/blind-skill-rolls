import { MOD } from "../core/constants.js";
import { L } from "../core/i18n.js";
import { mayWriteWorldSettings } from "../core/settings/setting-events.js";
import { dbgWarn } from "../debug/logger.js";

export { L };

/**
 * Writes the settings whose value differs from the stored one, one after the other. Values that become `true` go
 * first: an entry that moves from Blind to Private is then never off in between.
 */
export const setMany = async (pairs: [string, unknown][]): Promise<void> => {
  const changed = pairs.filter(([key, value]) => {
    try { return game.settings.get(MOD, key) !== value; } catch { return true; }
  });
  const ordered = [...changed.filter(([, value]) => value === true), ...changed.filter(([, value]) => value !== true)];
  for (const [key, value] of ordered) await game.settings.set(MOD, key, value);
};

export const getSetting = <T = unknown>(key: string, fallback: T): T => {
  try { return game.settings.get(MOD, key) as T; }
  catch { return fallback; }
};

/**
 * For `ApplicationV2#_canRender`: the BSR menus are registered as GM-restricted, but a script can still construct them.
 * Foundry shows the message of the thrown error as a warning and does not render.
 */
export const assertGmMayOpen = (): void => {
  if (!mayOpenWorldSettings()) throw new Error(L("BSR.Common.Error.GMOnly"));
};

/**
 * Whether the current user gets the BSR menus: a GM who may change settings. Foundry shows a restricted menu by the
 * "Modify Configuration Settings" permission; the windows write world settings, so they need the role and the permission.
 */
export const mayOpenWorldSettings = mayWriteWorldSettings;

const boundForms = new WeakSet<HTMLFormElement>();
const savingForms = new WeakSet<HTMLFormElement>();

/**
 * Wires the form of a settings window: it saves on submit and closes the window afterwards. While a save runs, a
 * second submit is dropped and the submit button is disabled. A failed save is reported and the window stays open, so
 * it never suggests values that were not stored.
 */
export function bindSettingsForm(
  app: { element: HTMLElement; close(): unknown },
  label: string,
  save: (data: Record<string, unknown>, form: HTMLFormElement) => Promise<void>
): void {
  const form = app.element.querySelector("form");
  if (!form || boundForms.has(form)) return;
  boundForms.add(form);
  form.addEventListener("submit", async (event: Event) => {
    event.preventDefault();
    if (savingForms.has(form)) return;
    savingForms.add(form);
    const buttons = Array.from(form.querySelectorAll<HTMLButtonElement>('button[type="submit"]'));
    for (const button of buttons) button.disabled = true;
    try {
      await save(new foundry.applications.ux.FormDataExtended(form).object, form);
    } catch (e) {
      dbgWarn(`${label} | saving failed`, e);
      ui.notifications.error(L("BSR.Common.Error.SaveFailed"));
      savingForms.delete(form);
      for (const button of buttons) button.disabled = false;
      return;
    }
    savingForms.delete(form);
    void app.close();
  });
}
