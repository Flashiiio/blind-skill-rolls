import { L } from "../core/i18n.js";
import { dbgWarn } from "../debug/logger.js";
/**
 * Runs a GM action that writes documents. A failed write is logged and reported to the user instead of ending as an
 * unhandled rejection.
 */
export function runAction(action) {
    const failed = (error) => {
        dbgWarn("action failed", error);
        try {
            ui.notifications?.error(L("BSR.Common.Error.ActionFailed"));
        }
        catch { /* ignore */ }
    };
    try {
        Promise.resolve(action()).catch(failed);
    }
    catch (error) {
        failed(error);
    }
}
