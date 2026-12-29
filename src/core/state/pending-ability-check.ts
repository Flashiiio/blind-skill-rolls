import { createPendingRollStore } from "./pending-roll-store.js";

const store = createPendingRollStore();

export const setPendingAbilityCheck = store.set;
export const peekPendingAbilityCheck = store.peek;
export const clearPendingAbilityCheck = store.clear;
export const clearPendingAbilityChecksForActor = store.clearForActor;
