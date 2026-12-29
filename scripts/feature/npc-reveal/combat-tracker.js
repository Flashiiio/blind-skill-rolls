import { dbgWarn } from "../../debug/logger.js";
import { runAction } from "../../ui/run-action.js";
import { FLAG_SCOPE, FLAG_KEY_REVEALED, maskLabel, L, isGM, isMaskingEnabled, isNpcRevealed, isNpcPermanentlyRevealed, viewerSeesRealName, nameToggleIcon, docFromUuidSync } from "./reveal-state.js";
import { isHtmlElement } from "../../ui/windows.js";
// ---- Combat Tracker Dock ----
export function forceRefreshCombatDock({ full = false } = {}) {
    try {
        const dock = ui?.combatDock;
        if (!dock)
            return;
        const hasElement = !!dock.element || !!dock.rendered || !!document.querySelector("#combat-dock");
        if (full && hasElement && typeof dock.setupCombatants === "function") {
            try {
                dock.setupCombatants();
            }
            catch (e) {
                dbgWarn("dock.setupCombatants failed", e);
            }
        }
        if (typeof dock.updateCombatants === "function") {
            try {
                dock.updateCombatants();
            }
            catch (e) {
                dbgWarn("dock.updateCombatants failed", e);
            }
        }
        if (typeof dock.autosize === "function") {
            try {
                dock.autosize();
            }
            catch { /* ignore */ }
        }
        if (!hasElement && typeof dock.render === "function") {
            try {
                dock.render(true);
            }
            catch (e) {
                dbgWarn("dock.render failed", e);
            }
        }
    }
    catch (e) {
        dbgWarn("forceRefreshCombatDock failed", e);
    }
}
export function refreshNativeCombatTracker() {
    try {
        ui.combat?.render();
    }
    catch { /* ignore */ }
}
// ---- Combatant Helpers ----
function getCombatantTokenDoc(combatant) {
    try {
        if (combatant?.token?.documentName === "Token")
            return combatant.token;
    }
    catch { /* ignore */ }
    try {
        const sceneId = combatant?.sceneId || combatant?.combat?.scene?.id || canvas?.scene?.id;
        const tokenId = combatant?.tokenId || combatant?.token?.id;
        if (sceneId && tokenId)
            return docFromUuidSync(`Scene.${sceneId}.Token.${tokenId}`) ?? null;
    }
    catch { /* ignore */ }
    return null;
}
function isCombatantRevealed(combatant) {
    const tokenDoc = getCombatantTokenDoc(combatant);
    return isNpcRevealed(combatant?.actor ?? tokenDoc?.actor ?? null, tokenDoc);
}
/** Foundry resolves `Combatant#name` itself: the combatant's own name, else its token's, else its actor's. */
function getCombatantRealName(combatant) {
    return combatant?.name || getCombatantTokenDoc(combatant)?.name || combatant?.actor?.name || maskLabel();
}
function getTrackerDisplayName(combatant) {
    if (!combatant)
        return maskLabel();
    if (game.user?.isGM)
        return getCombatantRealName(combatant);
    const tokenDoc = getCombatantTokenDoc(combatant);
    const actor = combatant?.actor ?? tokenDoc?.actor ?? null;
    // A combatant without actor and token is no NPC (Combat Tracker Dock creates its events that way).
    if (!actor && !tokenDoc)
        return getCombatantRealName(combatant);
    if (actor?.type === "character" || viewerSeesRealName(actor))
        return getCombatantRealName(combatant);
    return isCombatantRevealed(combatant) ? getCombatantRealName(combatant) : maskLabel();
}
// ---- Dock Patching ----
const DOCK_MOD = "combat-tracker-dock";
export function registerDockPatch() {
    Hooks.once(`${DOCK_MOD}-init`, (api) => {
        try {
            const PortraitClass = api?.CombatantPortrait ?? CONFIG?.combatTrackerDock?.CombatantPortrait;
            if (!PortraitClass?.prototype)
                return;
            const descriptor = Object.getOwnPropertyDescriptor(PortraitClass.prototype, "name");
            if (!descriptor?.get || descriptor.get?._bsrPatched)
                return;
            const originalGetter = descriptor.get;
            const wrappedGetter = function () {
                let dockName;
                try {
                    dockName = originalGetter.call(this);
                }
                catch {
                    dockName = undefined;
                }
                // The Dock hides a name (its `displayName` setting) by returning something other than the combatant's name.
                // That stays hidden; BSR only masks names the Dock would show.
                const shown = this.combatant?.name;
                if (typeof dockName === "string" && (!isMaskingEnabled() || (typeof shown === "string" && dockName !== shown)))
                    return dockName;
                return getTrackerDisplayName(this.combatant);
            };
            wrappedGetter._bsrPatched = true;
            Object.defineProperty(PortraitClass.prototype, "name", { get: wrappedGetter, configurable: true });
            forceRefreshCombatDock();
        }
        catch (e) {
            dbgWarn("failed to patch Combat Tracker Dock", e);
        }
    });
}
// ---- Native Combat Tracker Masking ----
export function maskNativeCombatTracker(html) {
    if (!isHtmlElement(html) || isGM() || !isMaskingEnabled())
        return;
    for (const entry of html.querySelectorAll(".combatant")) {
        const combatant = game.combat?.combatants?.get?.(entry.dataset?.combatantId);
        if (!combatant)
            continue;
        const actor = combatant.actor ?? null;
        if (actor?.type === "character" || viewerSeesRealName(actor))
            continue;
        if (!actor && !combatant.token)
            continue;
        if (!isNpcRevealed(actor, combatant.token ?? null)) {
            const label = maskLabel();
            const nameEl = entry.querySelector(".token-name > .name");
            if (nameEl)
                nameEl.textContent = label;
            entry.querySelector(".token-image")?.setAttribute("alt", label);
        }
    }
}
export function markRevealedInCombatTracker(html) {
    if (!isHtmlElement(html) || !isGM() || !isMaskingEnabled())
        return;
    for (const entry of html.querySelectorAll(".combatant")) {
        entry.querySelectorAll(".bsr-perm-badge").forEach(b => b.remove());
        const combatant = game.combat?.combatants?.get?.(entry.dataset?.combatantId);
        if (!combatant)
            continue;
        const actor = combatant.actor ?? null;
        if (!actor || actor.type === "character")
            continue;
        if (isNpcPermanentlyRevealed(actor)) {
            const nameEl = entry.querySelector(".token-name > .name");
            if (nameEl && !nameEl.querySelector(".bsr-perm-badge")) {
                const badge = document.createElement("i");
                badge.className = "fa-solid fa-eye bsr-perm-badge";
                badge.title = L("BSR.NPC.Label.PermRevealedIndicator");
                badge.setAttribute("aria-label", badge.title);
                nameEl.appendChild(badge);
            }
        }
    }
}
export function addCombatTrackerToggleButtons(html) {
    if (!isHtmlElement(html) || !isGM() || !isMaskingEnabled())
        return;
    for (const entry of html.querySelectorAll(".combatant")) {
        entry.querySelectorAll(".bsr-ct-toggle").forEach(b => b.remove());
        const combatant = game.combat?.combatants?.get?.(entry.dataset?.combatantId);
        if (!combatant)
            continue;
        const actor = combatant.actor ?? null;
        if (!actor || actor.type === "character")
            continue;
        // A permanent reveal outranks the token flag; the toggle would change nothing visible (the badge marks the state).
        if (isNpcPermanentlyRevealed(actor))
            continue;
        // The toggle flips a token flag; a combatant without token only has the permanent reveal in the context menu.
        const tokenDoc = combatant.token ?? null;
        if (!tokenDoc)
            continue;
        const revealed = isNpcRevealed(actor, tokenDoc);
        const btn = document.createElement("a");
        btn.className = "bsr-ct-toggle";
        btn.dataset.combatantId = entry.dataset.combatantId;
        btn.setAttribute("role", "button");
        btn.tabIndex = 0;
        const icon = document.createElement("i");
        icon.className = nameToggleIcon(revealed);
        btn.appendChild(icon);
        const tooltip = revealed ? L("BSR.NPC.Action.HideName") : L("BSR.NPC.Action.RevealName");
        btn.title = tooltip;
        btn.setAttribute("aria-label", tooltip);
        const toggle = (ev) => { ev.preventDefault(); ev.stopPropagation(); runAction(() => toggleRevealFromCombatant(entry)); };
        btn.addEventListener("click", toggle);
        btn.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ")
            toggle(ev); });
        entry.querySelector(".combatant-controls")?.prepend(btn);
    }
}
// ---- Toggle from Combatant ----
/** Flips the token's reveal flag. The `updateToken` hook redraws cards, tracker, and Dock on every client. */
async function toggleRevealFromCombatant(entry) {
    const combatant = game.combat?.combatants?.get?.(entry?.dataset?.combatantId);
    if (!combatant)
        return;
    const tokenDoc = combatant.token ?? null;
    if (!tokenDoc)
        return;
    const actor = combatant.actor ?? tokenDoc.actor ?? null;
    if (isNpcPermanentlyRevealed(actor))
        return;
    await tokenDoc.setFlag(FLAG_SCOPE, FLAG_KEY_REVEALED, !isNpcRevealed(actor, tokenDoc));
}
