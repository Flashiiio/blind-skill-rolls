import { MOD, skillSettingKey } from "../constants.js";
import { readSkillEntry } from "../policy/skill-policy.js";
import { applyThemeToElement } from "../../ui/theme.js";
import { L, setMany, getSetting, assertGmMayOpen, bindSettingsForm } from "../../ui/settings-helpers.js";
import { dbgWarn } from "../../debug/logger.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const DEFAULT_BLIND_SKILLS: readonly string[] = ["dec", "ins", "itm", "inv", "prc", "per"];

Hooks.once("init", () => {
  game.settings.register(MOD, "enabled", {
    name:  "BSR.Skills.Settings.Enabled.Name",
    scope: "world", config: false, type: Boolean, default: true
  });
  game.settings.register(MOD, "blindRollersChat", {
    name:  "BSR.Skills.Settings.HideFromRoller.Name",
    hint:  "BSR.Skills.Settings.HideFromRoller.Hint",
    scope: "world", config: false, type: Boolean, default: true
  });
  game.settings.register(MOD, "abilityChecksEnabled", {
    name:  "BSR.AbilityChecks.Settings.Enabled.Name",
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register(MOD, "blindRollersAbilityChat", {
    name:  "BSR.AbilityChecks.Settings.HideFromRoller.Name",
    hint:  "BSR.AbilityChecks.Settings.HideFromRoller.Hint",
    scope: "world", config: false, type: Boolean, default: true
  });
  game.settings.register(MOD, "savesEnabled", {
    name:  "BSR.Saves.Settings.Enabled.Name",
    scope: "world", config: false, type: Boolean, default: false
  });
  game.settings.register(MOD, "blindRollersSaveChat", {
    name:  "BSR.Saves.Settings.HideFromRoller.Name",
    hint:  "BSR.Saves.Settings.HideFromRoller.Hint",
    scope: "world", config: false, type: Boolean, default: true
  });
  // dnd5e fills `CONFIG.DND5E` in its own `init` hook, which runs before a module's.
  registerEntrySettings();
});
// Another module may add skills or abilities to `CONFIG.DND5E` after `init`; those get their settings here.
Hooks.once("setup", registerEntrySettings);
Hooks.once("ready", registerEntrySettings);

/**
 * Registers the Blind and Private setting of every skill and ability that is known now and has none yet. Also called
 * when the menu opens.
 */
function registerEntrySettings(): void {
  registerSkillSettings();
  registerAbilityCheckSettings();
  registerSaveSettings();
}

function registerPair(key: string, label: string, blindDefault: boolean): void {
  if (game.settings.settings.has(`${MOD}.${key}`)) return;
  game.settings.register(MOD, key, { name: label, scope: "world", config: false, type: Boolean, default: blindDefault });
  game.settings.register(MOD, key + "_private", { name: `${label} (Private)`, scope: "world", config: false, type: Boolean, default: false });
}

function registerSkillSettings(): void {
  try {
    for (const [key, skill] of Object.entries(CONFIG?.DND5E?.skills ?? {})) {
      registerPair(skillSettingKey(key), skill.label || key.toUpperCase(), DEFAULT_BLIND_SKILLS.includes(key));
    }
  } catch (e) { dbgWarn("Failed to register skill settings:", e); }
}

function registerSaveSettings(): void {
  try {
    for (const [key, ability] of Object.entries(CONFIG?.DND5E?.abilities ?? {})) {
      registerPair("save_" + key, (ability.label || key.toUpperCase()) + " Save", false);
    }
  } catch (e) { dbgWarn("Failed to register save settings:", e); }
}

function registerAbilityCheckSettings(): void {
  try {
    for (const [key, ability] of Object.entries(CONFIG?.DND5E?.abilities ?? {})) {
      registerPair("ability_" + key, (ability.label || key.toUpperCase()) + " Check", false);
    }
  } catch (e) { dbgWarn("Failed to register ability check settings:", e); }
}

interface GridEntry {
  key: string;
  label: string;
  blind: boolean;
  private: boolean;
}

interface GridRow {
  left: GridEntry;
  right: GridEntry | null;
}

function buildGridRows(entries: GridEntry[]): GridRow[] {
  // Blind wins when both values are stored, as in the roll policy; otherwise each checkbox would lock the other one.
  for (const entry of entries) if (entry.blind) entry.private = false;
  const half = Math.ceil(entries.length / 2);
  const left = entries.slice(0, half), right = entries.slice(half);
  const rows: GridRow[] = [];
  for (let i = 0; i < half; i++) {
    rows.push({ left: left[i], right: right[i] ?? null });
  }
  return rows;
}

// The three grids of the menu (skills, ability checks, saving throws) share their markup: one Blind and one
// Private checkbox per entry, marked with `data-<kind>="<id>"` and `data-mode`.
type GridKind = "skill" | "ability" | "save";
type GridMode = "blind" | "private";

const GRID_KINDS: readonly GridKind[] = ["skill", "ability", "save"];
const GRID_SWITCH: Record<GridKind, string> = { skill: "enabled", ability: "abilityChecksEnabled", save: "savesEnabled" };
const GRID_SETTING_KEY: Record<GridKind, (id: string) => string> = {
  skill: skillSettingKey,
  ability: id => `ability_${id}`,
  save: id => `save_${id}`
};

function gridInputs(form: HTMLFormElement, kind: GridKind, mode?: GridMode): HTMLInputElement[] {
  const modeSelector = mode ? `[data-mode="${mode}"]` : "[data-mode]";
  return Array.from(form.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][data-${kind}]${modeSelector}`));
}

function gridInput(form: HTMLFormElement, kind: GridKind, id: string, mode: GridMode): HTMLInputElement | null {
  return form.querySelector<HTMLInputElement>(`input[type="checkbox"][data-${kind}="${id}"][data-mode="${mode}"]`);
}

/** Sets the Blind box of every entry and clears its Private box, which stays locked while Blind is checked. */
function setGrid(form: HTMLFormElement, kind: GridKind, blindChecked: (id: string) => boolean): void {
  for (const blind of gridInputs(form, kind, "blind")) {
    const id = blind.dataset[kind]!;
    blind.checked = blindChecked(id);
    blind.disabled = false;
    const priv = gridInput(form, kind, id, "private");
    if (priv) { priv.checked = false; priv.disabled = blind.checked; }
  }
}

class BSRMenuSkills extends HandlebarsApplicationMixin(ApplicationV2) {
  _canRender(): void { assertGmMayOpen(); }
  static DEFAULT_OPTIONS = {
    id: "bsr-skills-config",
    classes: ["bsr-skills-dialog", "bsr-theme"],
    window: { title: "BSR.Skills.Title", icon: "fa-solid fa-sliders", resizable: true },
    position: { width: 640, height: "auto" as const },
    actions: {
      all:       BSRMenuSkills.prototype._onAllAction,
      none:      BSRMenuSkills.prototype._onNoneAction,
      defaults:  BSRMenuSkills.prototype._onDefaultsAction,
      allAbilities:  BSRMenuSkills.prototype._onAllAbilitiesAction,
      noneAbilities: BSRMenuSkills.prototype._onNoneAbilitiesAction,
      allSaves:  BSRMenuSkills.prototype._onAllSavesAction,
      noneSaves: BSRMenuSkills.prototype._onNoneSavesAction,
      cancel:    BSRMenuSkills.prototype._onCancelAction
    }
  };

  static PARTS = {
    form: { template: `modules/${MOD}/templates/settings-skills.hbs` }
  };

  async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const context = await super._prepareContext(options);
    registerEntrySettings();
    const skills  = CONFIG?.DND5E?.skills ?? {};
    const entries: GridEntry[] = Object.entries(skills)
      .map(([k, v]) => ({
        key: k, label: v.label || k.toUpperCase(),
        blind: readSkillEntry(k, "blind"),
        private: readSkillEntry(k, "private")
      }))
      .sort((a, b) => a.label.localeCompare(b.label, game.i18n.lang || "en"));

    const abilities   = CONFIG?.DND5E?.abilities ?? {};
    const abilityEntries: GridEntry[] = Object.entries(abilities)
      .map(([k, v]) => ({
        key: k, label: v.label || k.toUpperCase(),
        blind: !!getSetting<boolean>("ability_" + k, false),
        private: !!getSetting<boolean>("ability_" + k + "_private", false)
      }))
      .sort((a, b) => a.label.localeCompare(b.label, game.i18n?.lang || "en"));

    const saveEntries: GridEntry[] = Object.entries(abilities)
      .map(([k, v]) => ({
        key: k, label: v.label || k.toUpperCase(),
        blind: !!getSetting<boolean>("save_" + k, false),
        private: !!getSetting<boolean>("save_" + k + "_private", false)
      }))
      .sort((a, b) => a.label.localeCompare(b.label, game.i18n?.lang || "en"));

    return {
      ...context,
      enabled:              !!getSetting<boolean>("enabled", true),
      blindRollersChat:     !!getSetting<boolean>("blindRollersChat", true),
      abilityChecksEnabled: !!getSetting<boolean>("abilityChecksEnabled", false),
      blindRollersAbilityChat: !!getSetting<boolean>("blindRollersAbilityChat", true),
      savesEnabled:         !!getSetting<boolean>("savesEnabled", false),
      blindRollersSaveChat: !!getSetting<boolean>("blindRollersSaveChat", true),
      skillGridRows: buildGridRows(entries),
      abilityGridRows: buildGridRows(abilityEntries),
      saveGridRows:  buildGridRows(saveEntries),
      labels: {
        pageIntro:              L("BSR.Skills.Description"),
        enabledName:            L("BSR.Skills.Settings.Enabled.Name"),
        blindRollersChatName:   L("BSR.Skills.Settings.HideFromRoller.Name"),
        blindRollersChatHint:   L("BSR.Skills.Settings.HideFromRoller.Hint"),
        skills: L("BSR.Skills.Section.Skills"), blind: L("BSR.Common.Label.Blind"), private: L("BSR.Common.Label.Private"),
        all: L("BSR.Skills.Button.All"), none: L("BSR.Skills.Button.None"), defaults: L("BSR.Skills.Button.Defaults"),
        cancel: L("BSR.Common.Button.Cancel"), save: L("BSR.Common.Button.Save"),
        abilityChecksEnabledName: L("BSR.AbilityChecks.Settings.Enabled.Name"),
        blindRollersAbilityChatName: L("BSR.AbilityChecks.Settings.HideFromRoller.Name"),
        blindRollersAbilityChatHint: L("BSR.AbilityChecks.Settings.HideFromRoller.Hint"),
        abilityChecks: L("BSR.AbilityChecks.Section.AbilityChecks"), allAbilities: L("BSR.AbilityChecks.Button.All"), noneAbilities: L("BSR.AbilityChecks.Button.None"),
        savesEnabledName:       L("BSR.Saves.Settings.Enabled.Name"),
        blindRollersSaveChatName: L("BSR.Saves.Settings.HideFromRoller.Name"),
        blindRollersSaveChatHint: L("BSR.Saves.Settings.HideFromRoller.Hint"),
        saves: L("BSR.Saves.Section.Saves"), allSaves: L("BSR.Saves.Button.All"), noneSaves: L("BSR.Saves.Button.None")
      }
    };
  }

  _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    applyThemeToElement(this.element);
    const form = this.element.querySelector("form"); if (!form) return;
    bindSettingsForm(this, "skill-save-settings", (fd, saved) => this.#save(fd, saved));
    for (const kind of GRID_KINDS) {
      for (const input of gridInputs(form, kind)) {
        input.addEventListener("change", () => {
          const opposite = gridInput(form, kind, input.dataset[kind]!, input.dataset.mode === "blind" ? "private" : "blind");
          if (!opposite) return;
          if (input.checked) { opposite.checked = false; opposite.disabled = true; }
          else opposite.disabled = false;
        });
      }
    }
  }

  async #save(fd: Record<string, unknown>, form: HTMLFormElement): Promise<void> {
    const switches: [string, unknown][] = GRID_KINDS.map(kind => [GRID_SWITCH[kind], !!fd[GRID_SWITCH[kind]]]);
    const entries: [string, unknown][] = [];
    for (const kind of GRID_KINDS) {
      const blind = gridInputs(form, kind, "blind");
      const blindIds = new Set(blind.filter(input => input.checked).map(input => input.dataset[kind]!));
      for (const input of blind) entries.push([GRID_SETTING_KEY[kind](input.dataset[kind]!), input.checked]);
      // Blind and Private exclude each other; a checked Blind box always wins.
      for (const input of gridInputs(form, kind, "private")) {
        const id = input.dataset[kind]!;
        entries.push([GRID_SETTING_KEY[kind](id) + "_private", input.checked && !blindIds.has(id)]);
      }
    }
    // A group that is switched off goes off first and one that is switched on comes on last, so its entries are
    // never in force half written.
    await setMany(switches.filter(([, on]) => !on));
    await setMany(entries);
    await setMany(switches.filter(([, on]) => on));
    await setMany([
      ["blindRollersChat", !!fd.blindRollersChat],
      ["blindRollersAbilityChat", !!fd.blindRollersAbilityChat],
      ["blindRollersSaveChat", !!fd.blindRollersSaveChat]
    ]);
  }

  #form(): HTMLFormElement { return this.element.querySelector("form")!; }

  _onAllAction(): void           { setGrid(this.#form(), "skill", () => true); }
  _onNoneAction(): void          { setGrid(this.#form(), "skill", () => false); }
  _onDefaultsAction(): void      { setGrid(this.#form(), "skill", id => DEFAULT_BLIND_SKILLS.includes(id)); }
  _onAllAbilitiesAction(): void  { setGrid(this.#form(), "ability", () => true); }
  _onNoneAbilitiesAction(): void { setGrid(this.#form(), "ability", () => false); }
  _onAllSavesAction(): void      { setGrid(this.#form(), "save", () => true); }
  _onNoneSavesAction(): void     { setGrid(this.#form(), "save", () => false); }
  _onCancelAction(): void        { void this.close(); }
}

Hooks.once("init", () => {
  game.settings.registerMenu(MOD, "menuSkills", {
    name:  "BSR.Skills.Title",
    label: "BSR.Skills.Button.Open",
    hint:  "BSR.Skills.Note.MenuHint",
    icon:  "fa-solid fa-sliders",
    type:  BSRMenuSkills,
    restricted: true
  });
});
