// The list of game engines a table can choose. "default" has no character sheets (tokens only).
import type { Ruleset } from "../engine/types";
import { dnd5e } from "./dnd5e";

export const ENGINES = [
  { id: "default", name: "Default (tokens only)" },
  { id: "dnd5e", name: dnd5e.name },
] as const;

export type EngineId = (typeof ENGINES)[number]["id"];

const rulesets: Record<string, Ruleset> = { dnd5e };

export function isEngineId(x: unknown): x is EngineId {
  return typeof x === "string" && ENGINES.some((e) => e.id === x);
}

// null for "default": no sheets
export function rulesetFor(engine: string | undefined): Ruleset | null {
  return (engine && rulesets[engine]) || null;
}
