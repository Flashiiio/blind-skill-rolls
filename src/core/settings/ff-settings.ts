import { MOD } from "../constants.js";
import { FF_GM_TYPES, FF_PLAYER_TYPES, FF_ALL_TYPES, type FFTypeEntry } from "../policy/fast-forward-policy.js";
import { applyThemeToElement } from "../../ui/theme.js";
import { L, getSetting, assertGmMayOpen, bindSettingsForm, setMany } from "../../ui/settings-helpers.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

Hooks.once("init", () => {
  for (const t of FF_GM_TYPES) {
    game.settings.register(MOD, t.settingKey, { name: t.nameKey, scope: "world", config: false, type: Boolean, default: false });
  }
  for (const t of FF_PLAYER_TYPES) {
    game.settings.register(MOD, t.settingKey, { name: t.nameKey, scope: "world", config: false, type: Boolean, default: false });
  }

  class BSRMenuFastForward extends HandlebarsApplicationMixin(ApplicationV2) {
    _canRender(): void { assertGmMayOpen(); }
    static DEFAULT_OPTIONS = {
      id: "bsr-fast-forward-config",
      classes: ["bsr-fast-forward-dialog", "bsr-theme"],
      window: { title: "BSR.FastForward.Title", icon: "fa-solid fa-forward-fast", resizable: true },
      position: { width: 720, height: "auto" as const },
      actions: {
        cancel: BSRMenuFastForward.prototype._onCancelAction
      }
    };

    static PARTS = {
      form: { template: `modules/${MOD}/templates/settings-ff.hbs` }
    };

    async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
      const context = await super._prepareContext(options);
      const entries = (types: readonly FFTypeEntry[]): Record<string, unknown>[] =>
        types.map(t => ({ key: t.settingKey, label: L(t.nameKey), checked: !!getSetting<boolean>(t.settingKey, false) }));
      const gmEntries = entries(FF_GM_TYPES), playerEntries = entries(FF_PLAYER_TYPES);
      return {
        ...context, gmEntries, playerEntries,
        labels: {
          pageIntro:    L("BSR.FastForward.Description"),
          gmLegend:     L("BSR.FastForward.Section.GM"),
          gmHint:       L("BSR.FastForward.Note.Hint"),
          playerLegend: L("BSR.FastForward.Section.Player"),
          playerHint:   L("BSR.FastForward.Note.PlayerHint"),
          cancel:       L("BSR.Common.Button.Cancel"),
          save:         L("BSR.Common.Button.Save")
        }
      };
    }

    _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
      super._onRender(context, options);
      applyThemeToElement(this.element);
      bindSettingsForm(this, "ff-settings", fd => setMany(FF_ALL_TYPES.map(t => [t.settingKey, !!fd[t.settingKey]])));
    }

    _onCancelAction(): void { void this.close(); }
  }

  game.settings.registerMenu(MOD, "menuFastForward", { name: "BSR.FastForward.Title", label: "BSR.FastForward.Button.Open", hint: "BSR.FastForward.Note.MenuHint", icon: "fa-solid fa-forward-fast", type: BSRMenuFastForward, restricted: true });
});
