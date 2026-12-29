import { MOD, DEFAULT_BLIND_CARD_COLOR, DEFAULT_PRIVATE_CARD_COLOR } from "../constants.js";
import { applyThemeToElement } from "../../ui/theme.js";
import { L, getSetting, assertGmMayOpen, bindSettingsForm, mayOpenWorldSettings, setMany } from "../../ui/settings-helpers.js";
import { parseHexAlpha, toHexAlpha, alphaToPercent } from "../../ui/color-utils.js";
import { dbgInfo } from "../../debug/logger.js";
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
Hooks.once("init", () => {
    game.settings.register(MOD, "hideForeignSecrets", { name: "BSR.Chat.Settings.HideForeign.Name", hint: "BSR.Chat.Settings.HideForeign.Hint", scope: "world", config: false, type: Boolean, default: true });
    game.settings.register(MOD, "muteForeignSecretSounds", { name: "BSR.Chat.Settings.MuteForeign.Name", scope: "world", config: false, type: Boolean, default: true });
    game.settings.register(MOD, "bsrSanitizePublicGm", { name: "BSR.Chat.Settings.GmSanitize.Name", hint: "BSR.Chat.Settings.GmSanitize.Hint", scope: "world", config: false, type: Boolean, default: true });
    game.settings.register(MOD, "bsrTrustedSeeDetails", { name: "BSR.Chat.Settings.TrustedDetails.Name", hint: "BSR.Chat.Settings.TrustedDetails.Hint", scope: "world", config: false, type: Boolean, default: false });
    game.settings.register(MOD, "bsrNpcMaskDefault", { name: "BSR.NPC.Settings.MaskDefault.Name", hint: "BSR.NPC.Settings.MaskDefault.Hint", scope: "world", config: false, type: Boolean, default: false });
    game.settings.register(MOD, "bsrNpcNameReplacement", { name: "BSR.NPC.Settings.Replacement.Name", hint: "BSR.NPC.Settings.Replacement.Hint", scope: "world", config: false, type: String, default: "" });
    game.settings.register(MOD, "bsrCustomCardColorsEnabled", { name: "BSR.General.Settings.CustomCardColors.Name", hint: "BSR.General.Settings.CustomCardColors.Hint", scope: "client", config: true, type: Boolean, default: false });
    game.settings.register(MOD, "bsrBlindCardColor", { name: "BSR.General.Settings.BlindCardColor.Name", hint: "BSR.General.Settings.BlindCardColor.Hint", scope: "client", config: true, type: String, default: DEFAULT_BLIND_CARD_COLOR });
    game.settings.register(MOD, "bsrPrivateCardColor", { name: "BSR.General.Settings.PrivateCardColor.Name", hint: "BSR.General.Settings.PrivateCardColor.Hint", scope: "client", config: true, type: String, default: DEFAULT_PRIVATE_CARD_COLOR });
    class BSRMenuChatDisplay extends HandlebarsApplicationMixin(ApplicationV2) {
        _canRender() { assertGmMayOpen(); }
        static DEFAULT_OPTIONS = {
            id: "bsr-chat-display-config",
            classes: ["bsr-chat-dialog", "bsr-theme"],
            window: { title: "BSR.Chat.Title", icon: "fa-solid fa-comments", resizable: true },
            position: { width: 820, height: "auto" },
            actions: {
                cancel: BSRMenuChatDisplay.prototype._onCancelAction
            }
        };
        static PARTS = {
            form: { template: `modules/${MOD}/templates/settings-chat.hbs` }
        };
        async _prepareContext(options) {
            const context = await super._prepareContext(options);
            return {
                ...context,
                hide: !!getSetting("hideForeignSecrets", true),
                sanitize: !!getSetting("bsrSanitizePublicGm", true),
                trusted: !!getSetting("bsrTrustedSeeDetails", false),
                maskDef: !!getSetting("bsrNpcMaskDefault", false),
                repl: getSetting("bsrNpcNameReplacement", ""),
                dsnActive: game.modules.get("dice-so-nice")?.active === true,
                labels: {
                    chatDisplay: L("BSR.Chat.Section.ChatDisplay"),
                    hideForeignName: L("BSR.Chat.Settings.HideForeign.Name"),
                    hideForeignHint: L("BSR.Chat.Settings.HideForeign.Hint"),
                    gmRolls: L("BSR.Chat.Section.GMRolls"),
                    sanitizeName: L("BSR.Chat.Settings.GmSanitize.Name"),
                    sanitizeHint: L("BSR.Chat.Settings.GmSanitize.Hint"),
                    trustedName: L("BSR.Chat.Settings.TrustedDetails.Name"),
                    trustedHint: L("BSR.Chat.Settings.TrustedDetails.Hint"),
                    npcMasking: L("BSR.NPC.Section.NameMasking"),
                    npcMaskName: L("BSR.NPC.Settings.MaskDefault.Name"),
                    npcMaskHint: L("BSR.NPC.Settings.MaskDefault.Hint"),
                    npcReplName: L("BSR.NPC.Settings.Replacement.Name"),
                    npcReplHint: L("BSR.NPC.Settings.Replacement.Hint"),
                    dsnGhostHint: L("BSR.Chat.Note.DsnGhostDice"),
                    cancel: L("BSR.Common.Button.Cancel"),
                    save: L("BSR.Common.Button.Save")
                }
            };
        }
        _onRender(context, options) {
            super._onRender(context, options);
            applyThemeToElement(this.element);
            bindSettingsForm(this, "chat-settings", fd => setMany([
                ["hideForeignSecrets", !!fd.hide],
                // The hidden compatibility setting follows the checkbox above it.
                ["muteForeignSecretSounds", !!fd.hide],
                ["bsrSanitizePublicGm", !!fd.sanitize],
                ["bsrTrustedSeeDetails", !!fd.trusted],
                ["bsrNpcMaskDefault", !!fd.maskDef],
                ["bsrNpcNameReplacement", String(fd.repl ?? "").trim()]
            ]));
        }
        _onCancelAction() { void this.close(); }
    }
    game.settings.registerMenu(MOD, "menuChat", { name: "BSR.Chat.Title", label: "BSR.Chat.Button.Open", hint: "BSR.Chat.Note.MenuHint", icon: "fa-solid fa-comments", type: BSRMenuChatDisplay, restricted: true });
    dbgInfo("Settings registered: Chat Privacy, GM Roll Privacy, NPC Masking");
    const COLOR_DEFAULTS = { bsrBlindCardColor: DEFAULT_BLIND_CARD_COLOR, bsrPrivateCardColor: DEFAULT_PRIVATE_CARD_COLOR };
    // The card colors are client settings every user may change. Whoever gets the General menu edits them there, so
    // their rows are taken out of Foundry's settings page; everyone else edits them here, with a color picker.
    const CARD_COLOR_KEYS = ["bsrCustomCardColorsEnabled", "bsrBlindCardColor", "bsrPrivateCardColor"];
    Hooks.on("renderSettingsConfig", (_app, el) => {
        if (mayOpenWorldSettings()) {
            for (const key of CARD_COLOR_KEYS) {
                const input = el.querySelector(`[name="${MOD}.${key}"]`);
                if (input)
                    input.closest(".form-group")?.remove();
            }
            return;
        }
        for (const [key, def] of Object.entries(COLOR_DEFAULTS)) {
            const hidden = el.querySelector(`input[name="${MOD}.${key}"]`);
            if (!hidden || hidden.type === "hidden")
                continue;
            const group = hidden.closest(".form-group");
            if (!group)
                continue;
            const doc = el.ownerDocument;
            const name = group.querySelector("label")?.textContent?.trim() ?? "";
            const wrapper = doc.createElement("div");
            wrapper.className = "bsr-alpha-color";
            const colorInput = doc.createElement("input");
            colorInput.type = "color";
            // The row's label points at the field's id; the color picker takes it over, the stored field becomes hidden.
            if (hidden.id) {
                colorInput.id = hidden.id;
                hidden.removeAttribute("id");
            }
            else if (name)
                colorInput.setAttribute("aria-label", name);
            const slider = doc.createElement("input");
            slider.type = "range";
            slider.className = "bsr-alpha-slider";
            slider.min = "0";
            slider.max = "255";
            slider.setAttribute("aria-label", `${name}: ${L("BSR.Common.Label.Opacity")}`);
            const output = doc.createElement("output");
            output.className = "bsr-alpha-value";
            hidden.type = "hidden";
            /** Shows a stored value in the widget; text that is no color shows the default, as the cards do. */
            const show = (value) => {
                const { rgb, alpha } = parseHexAlpha(value, def);
                colorInput.value = rgb;
                slider.value = String(alpha);
                output.textContent = alphaToPercent(alpha);
                slider.setAttribute("aria-valuetext", output.textContent);
            };
            const sync = () => {
                hidden.value = toHexAlpha(colorInput.value, Number(slider.value));
                output.textContent = alphaToPercent(Number(slider.value));
                slider.setAttribute("aria-valuetext", output.textContent);
            };
            show(hidden.value || def);
            colorInput.addEventListener("input", sync);
            slider.addEventListener("input", sync);
            // Foundry's "Reset Defaults" writes the default into the stored field and fires `change` there.
            hidden.addEventListener("change", () => show(hidden.value || def));
            const btn = doc.createElement("button");
            btn.type = "button";
            btn.className = "icon";
            const resetLabel = L("BSR.Common.Button.ResetColor");
            btn.dataset.tooltip = resetLabel;
            btn.setAttribute("aria-label", `${name}: ${resetLabel}`);
            const btnIcon = doc.createElement("i");
            btnIcon.className = "fa-solid fa-rotate-left";
            btn.appendChild(btnIcon);
            btn.addEventListener("click", () => { hidden.value = def; show(def); });
            wrapper.append(colorInput, slider, output, btn);
            hidden.parentElement.insertBefore(wrapper, hidden);
        }
    });
});
