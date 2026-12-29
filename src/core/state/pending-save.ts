import { createPendingRollStore } from "./pending-roll-store.js";

const store = createPendingRollStore();

export const setPendingSave = store.set;
export const peekPendingSave = store.peek;
export const clearPendingSave = store.clear;
export const clearPendingSavesForActor = store.clearForActor;
