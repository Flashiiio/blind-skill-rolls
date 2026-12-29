import { MOD, DEFAULT_BLIND_CARD_COLOR, DEFAULT_PRIVATE_CARD_COLOR } from "../constants.js";
import { applyThemeToElement } from "../../ui/theme.js";
import { L, getSetting, assertGmMayOpen, bindSettingsForm, setMany } from "../../ui/settings-helpers.js";
import { parseHexAlpha, toHexAlpha, alphaToPercent } from "../../ui/color-utils.js";
import { dbgInfo } from "../../debug/logger.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** The fields of the form in `settings-general.hbs`, as `FormDataExtended` casts them. */
interface GeneralFormData {
  bsrTheme?: string;
  customColors?: boolean;
  blindCardColorRgb?: string;
  blindCardColorAlpha?: number;
  privateCardColorRgb?: string;
  privateCardColorAlpha?: number;
}

class BSRMenuGeneral extends HandlebarsApplicationMixin(ApplicationV2) {
  _canRender(): void { assertGmMayOpen(); }
  static DEFAULT_OPTIONS = {
    id: "bsr-general-config",
    classes: ["bsr-general-dialog", "bsr-theme"],
    window: { title: "BSR.General.Title", icon: "fa-solid fa-gear", resizable: true },
    position: { width: 720, height: "auto" as const },
    actions: {
      cancel:            BSRMenuGeneral.prototype._onCancelAction,
      resetBlindColor:   BSRMenuGeneral.prototype._onResetBlindColor,
      resetPrivateColor: BSRMenuGeneral.prototype._onResetPrivateColor
    }
  };

  static PARTS = {
    form: { template: `modules/${MOD}/templates/settings-general.hbs` }
  };

  async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const context = await super._prepareContext(options);
    const theme = getSetting<string>("bsrTheme", "light");
    // A stored value that is no color shows the default, as the cards do.
    const blind = parseHexAlpha(getSetting<string>("bsrBlindCardColor", DEFAULT_BLIND_CARD_COLOR), DEFAULT_BLIND_CARD_COLOR);
    const priv = parseHexAlpha(getSetting<string>("bsrPrivateCardColor", DEFAULT_PRIVATE_CARD_COLOR), DEFAULT_PRIVATE_CARD_COLOR);
    return {
      ...context,
      themeLight: theme === "light",
      themeDark:  theme === "dark",
      customColors: !!getSetting<boolean>("bsrCustomCardColorsEnabled", false),
      blindCardColorRgb:        blind.rgb,
      blindCardColorAlpha:      blind.alpha,
      blindCardColorAlphaLabel: alphaToPercent(blind.alpha),
      privateCardColorRgb:        priv.rgb,
      privateCardColorAlpha:      priv.alpha,
      privateCardColorAlphaLabel: alphaToPercent(priv.alpha),
      labels: {
        appearance: L("BSR.General.Section.Appearance"),
        themeName:  L("BSR.General.Settings.Theme.Name"),
        themeHint:  L("BSR.General.Settings.Theme.Hint"),
        themeLight: L("BSR.General.Option.ThemeLight"),
        themeDark:  L("BSR.General.Option.ThemeDark"),
        cardColors:        L("BSR.General.Section.CardColors"),
        customColorsName:  L("BSR.General.Settings.CustomCardColors.Name"),
        customColorsHint:  L("BSR.General.Settings.CustomCardColors.Hint"),
        blindColorName:    L("BSR.General.Settings.BlindCardColor.Name"),
        blindColorHint:    L("BSR.General.Settings.BlindCardColor.Hint"),
        privateColorName:  L("BSR.General.Settings.PrivateCardColor.Name"),
        privateColorHint:  L("BSR.General.Settings.PrivateCardColor.Hint"),
        resetColor:        L("BSR.Common.Button.ResetColor"),
        opacity:           L("BSR.Common.Label.Opacity"),
        cancel:     L("BSR.Common.Button.Cancel"),
        save:       L("BSR.Common.Button.Save")
      }
    };
  }

  _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    applyThemeToElement(this.element);
    bindSettingsForm(this, "general-settings", data => {
      const fd = data as GeneralFormData;
      const blind = parseHexAlpha(DEFAULT_BLIND_CARD_COLOR), priv = parseHexAlpha(DEFAULT_PRIVATE_CARD_COLOR);
      return setMany([
        ["bsrTheme", String(fd.bsrTheme ?? "light")],
        ["bsrCustomCardColorsEnabled", !!fd.customColors],
        ["bsrBlindCardColor", toHexAlpha(fd.blindCardColorRgb || blind.rgb, fd.blindCardColorAlpha ?? blind.alpha)],
        ["bsrPrivateCardColor", toHexAlpha(fd.privateCardColorRgb || priv.rgb, fd.privateCardColorAlpha ?? priv.alpha)]
      ]);
    });
    for (const slider of this.element.querySelectorAll<HTMLInputElement>(".bsr-alpha-slider")) {
      slider.addEventListener("input", () => this.#showAlpha(slider));
    }
  }

  #showAlpha(slider: HTMLInputElement): void {
    const label = alphaToPercent(Number(slider.value));
    const output = slider.parentElement?.querySelector(".bsr-alpha-value");
    if (output) output.textContent = label;
    slider.setAttribute("aria-valuetext", label);
  }

  /** Puts one card color of the form back to its default; nothing is stored before the form is saved. */
  #resetColor(field: "blindCardColor" | "privateCardColor", defaultColor: string): void {
    const { rgb, alpha } = parseHexAlpha(defaultColor);
    const colorInput = this.element.querySelector<HTMLInputElement>(`input[name="${field}Rgb"]`);
    const slider = this.element.querySelector<HTMLInputElement>(`input[name="${field}Alpha"]`);
    if (colorInput) colorInput.value = rgb;
    if (slider) { slider.value = String(alpha); this.#showAlpha(slider); }
  }

  _onCancelAction(): void { void this.close(); }
  _onResetBlindColor(): void { this.#resetColor("blindCardColor", DEFAULT_BLIND_CARD_COLOR); }
  _onResetPrivateColor(): void { this.#resetColor("privateCardColor", DEFAULT_PRIVATE_CARD_COLOR); }
}

Hooks.once("init", () => {
  game.settings.registerMenu(MOD, "menuGeneral", {
    name:  "BSR.General.Title",
    label: "BSR.General.Button.Open",
    hint:  "BSR.General.Note.MenuHint",
    icon:  "fa-solid fa-gear",
    type:  BSRMenuGeneral,
    restricted: true
  });
  dbgInfo("General settings menu registered.");
});
