import { MOD } from "../constants.js";
import { dbgInfo } from "../../debug/logger.js";
Hooks.once("init", () => {
    game.settings.register(MOD, "bsrTheme", {
        name: "BSR.General.Settings.Theme.Name",
        hint: "BSR.General.Settings.Theme.Hint",
        scope: "world",
        config: false,
        type: String,
        choices: {
            light: "BSR.General.Option.ThemeLight",
            dark: "BSR.General.Option.ThemeDark"
        },
        default: "light",
        onChange: (value) => { dbgInfo(`theme changed to: ${value}`); }
    });
    dbgInfo("theme setting registered");
});
