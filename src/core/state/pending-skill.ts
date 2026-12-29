import { createPendingRollStore } from "./pending-roll-store.js";

const store = createPendingRollStore();

export const setPendingSkill = store.set;
export const peekPendingSkill = store.peek;
export const clearPendingSkill = store.clear;
export const clearPendingSkillsForActor = store.clearForActor;
