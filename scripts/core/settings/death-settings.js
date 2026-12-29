import { MOD, DEATH_MODE_BLIND, DEATH_MODE_PRIVATE, DEATH_MODE_PUBLIC, DEATH_MODES } from "../constants.js";
import { readDeathSaveMode } from "../policy/roll-visibility.js";
import { applyThemeToElement } from "../../ui/theme.js";
import { L, getSetting, assertGmMayOpen, bindSettingsForm, setMany } from "../../ui/settings-helpers.js";
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
Hooks.once("init", () => {
    game.settings.register(MOD, "bsrDeathSavesMode", {
        name: "BSR.DeathSaves.Settings.Mode.Name",
        hint: "BSR.DeathSaves.Settings.Mode.Hint",
        scope: "world", config: false, type: String, default: DEATH_MODE_BLIND,
        choices: {
            [DEATH_MODE_PUBLIC]: "BSR.DeathSaves.Option.Public",
            [DEATH_MODE_PRIVATE]: "BSR.DeathSaves.Option.PrivateRoll",
            [DEATH_MODE_BLIND]: "BSR.DeathSaves.Option.BlindRoll"
        }
    });
    game.settings.register(MOD, "blindRollersDeathSaveChat", {
        name: "BSR.DeathSaves.Settings.HideFromRoller.Name",
        hint: "BSR.DeathSaves.Settings.HideFromRoller.Hint",
        scope: "world", config: false, type: Boolean, default: true
    });
    class BSRMenuDeathSaves extends HandlebarsApplicationMixin(ApplicationV2) {
        _canRender() { assertGmMayOpen(); }
        static DEFAULT_OPTIONS = {
            id: "bsr-death-saves-config",
            classes: ["bsr-death-dialog", "bsr-theme"],
            window: { title: "BSR.DeathSaves.Title", icon: "fa-solid fa-heart-pulse", resizable: true },
            position: { width: 720, height: "auto" },
            actions: {
                cancel: BSRMenuDeathSaves.prototype._onCancelAction
            }
        };
        static PARTS = {
            form: { template: `modules/${MOD}/templates/settings-death.hbs` }
        };
        async _prepareContext(options) {
            const context = await super._prepareContext(options);
            // The same reading as the roll policy: a stored value outside the three options counts as Blind GM and shows as such.
            const mode = readDeathSaveMode();
            return {
                ...context,
                modePublic: mode === DEATH_MODE_PUBLIC,
                modePrivate: mode === DEATH_MODE_PRIVATE,
                modeBlind: mode === DEATH_MODE_BLIND,
                values: { public: DEATH_MODE_PUBLIC, private: DEATH_MODE_PRIVATE, blind: DEATH_MODE_BLIND },
                blindRollersDeathSaveChat: !!getSetting("blindRollersDeathSaveChat", true),
                labels: {
                    deathSaves: L("BSR.DeathSaves.Section.DeathSaves"),
                    modeHint: L("BSR.DeathSaves.Settings.Mode.Hint"),
                    modeName: L("BSR.DeathSaves.Settings.Mode.Name"),
                    modePublic: L("BSR.DeathSaves.Option.Public"),
                    modePrivate: L("BSR.DeathSaves.Option.PrivateRoll"),
                    modeBlind: L("BSR.DeathSaves.Option.BlindRoll"),
                    blindRollersChatLegend: L("BSR.DeathSaves.Section.HiddenChats"),
                    blindRollersChatName: L("BSR.DeathSaves.Settings.HideFromRoller.Name"),
                    blindRollersChatHint: L("BSR.DeathSaves.Settings.HideFromRoller.Hint"),
                    cancel: L("BSR.Common.Button.Cancel"),
                    save: L("BSR.Common.Button.Save")
                }
            };
        }
        _onRender(context, options) {
            super._onRender(context, options);
            applyThemeToElement(this.element);
            bindSettingsForm(this, "death-settings", async (fd) => {
                const mode = String(fd.dsMode ?? "");
                await setMany([
                    ["bsrDeathSavesMode", DEATH_MODES.includes(mode) ? mode : DEATH_MODE_BLIND],
                    ["blindRollersDeathSaveChat", !!fd.blindRollersDeathSaveChat]
                ]);
            });
        }
        _onCancelAction() { void this.close(); }
    }
    game.settings.registerMenu(MOD, "menuDeathSaves", { name: "BSR.DeathSaves.Title", label: "BSR.DeathSaves.Button.Open", hint: "BSR.DeathSaves.Note.MenuHint", icon: "fa-solid fa-heart-pulse", type: BSRMenuDeathSaves, restricted: true });
});
