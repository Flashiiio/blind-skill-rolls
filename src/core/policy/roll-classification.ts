export interface RollMetadata {
  type: string | null;
  skill: string | null;
  ability: string | null;
  tool: string | null;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

function id(...values: unknown[]): string | null {
  return values.find((value): value is string => typeof value === "string" && value.length > 0) ?? null;
}

export function getRollMetadata(message: unknown): RollMetadata {
  const source = record(message);
  const system = record(source.system);
  // dnd5e 6 uses typed ChatMessages; flags remain relevant for existing world messages.
  if (typeof source.type === "string" && source.type !== "base") {
    const skill = id(system.skill);
    const tool = id(system.tool);
    let type = source.type;
    if (type === "save" && system.type === "death") type = "death";
    else if (type === "check") type = skill ? "skill" : tool ? "tool" : system.type === "initiative" ? "initiative" : "check";
    return { type, skill, tool, ability: id(system.ability) };
  }

  const d5 = record(record(source.flags).dnd5e);
  const roll = record(d5.roll);
  const context = record(roll.context ?? d5.context);
  const skill = id(roll.skillId, roll.skill, d5.skillId, d5.skill, context.skill);
  return {
    type: skill ? "skill" : id(roll.type, d5.type, d5.rollType),
    skill,
    ability: id(roll.abilityId, roll.ability, d5.abilityId, d5.ability, context.ability),
    tool: id(roll.tool, d5.tool, context.tool)
  };
}

/** True when a message under creation carries at least one roll. Plain chat text and whispers never do. */
export function hasRolls(...sources: unknown[]): boolean {
  return sources.some(source => {
    const rolls = record(source).rolls;
    return Array.isArray(rolls) && rolls.length > 0;
  });
}

/**
 * The roll type dnd5e stamps on its rolls (`roll.options.rollType`: "check", "save", ...), read from the first roll of
 * a message under creation that carries one. A `/roll` formula, a table draw, or a macro roll has none.
 */
export function rollTypeOf(message: unknown): string | null {
  const rolls = record(message).rolls;
  if (!Array.isArray(rolls)) return null;
  for (const roll of rolls) {
    const type = record(record(roll).options).rollType;
    if (typeof type === "string" && type) return type;
  }
  return null;
}

function deathSaveLabels(): string[] {
  const labels = ["Death Saving Throw"];
  try {
    const localized = game.i18n.localize("DND5E.DeathSavingThrow");
    if (localized && localized !== "DND5E.DeathSavingThrow") labels.push(localized);
  } catch { /* i18n not ready */ }
  return labels;
}

function isDeathSaveSource(message: unknown): boolean {
  if (getRollMetadata(message).type === "death") return true;
  // Untyped messages only carry the flavor, which dnd5e writes in the client's language.
  const flavor = record(message).flavor;
  if (typeof flavor !== "string" || !flavor) return false;
  return deathSaveLabels().some(label => flavor.includes(label));
}

/** True when one of the sources (a message, its creation data) is a death saving throw. */
export function isDeathSaveMessage(...sources: unknown[]): boolean {
  return sources.some(isDeathSaveSource);
}

/** dnd5e lists every hook family a roll passes through in `config.hookNames`. */
export function hasHookName(config: unknown, ...names: string[]): boolean {
  const hookNames = record(config).hookNames;
  return Array.isArray(hookNames) && names.some(name => hookNames.includes(name));
}

export function isDeathSaveConfig(config: unknown): boolean {
  return hasHookName(config, "deathSave");
}

/** Actor id of a roll configuration. Attack and damage rolls pass the activity as subject; only an Actor subject carries the id itself. */
export function resolveActorId(config: unknown): string | null {
  const source = record(config);
  const subject = record(source.subject);
  const fromSubject = subject.documentName === "Actor" ? subject.id : record(subject.actor).id;
  return id(fromSubject, source.actorId);
}

/** dnd5e sends concentration rolls as saving throws with `system.type = "concentration"`; they are not governed by the save entries. */
export function isConcentrationMessage(message: unknown): boolean {
  const source = record(message);
  return source.type === "save" && record(source.system).type === "concentration";
}
