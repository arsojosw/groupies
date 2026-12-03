import type { Ruleset } from "./engineTypes";

// What the server sends about character sheets (the calculations are done on the server)
export type EngineOption = { id: string; name: string };
export type Bindings = { name?: string; hp?: string; hpMax?: string; initiative?: string };
export type EngineInfo = {
  engine: string; // "default" (tokens only) or "dnd5e"
  engines: EngineOption[];
  attribution: string | null;
  bindings: Bindings; // which field ids hold the name and the HP
  ruleset: Ruleset | null; // the screen is drawn from this (null with the default engine)
};
export type SheetView = {
  id: string; engine: string; ownerId: string | null; // null = the GM
  name: string; summary: string; hp: number | null; hpMax: number | null;
  values: Record<string, unknown>; // saved values
  derived: Record<string, number>; // calculated: modifiers, AC, proficiency...
  locked: string[]; // what the GM locked for the player; "*" = everything
  updatedAt: number;
};
// One entry of the Library Contents (a trait, class feature, item, spell...): values are one row of the list `list`
export type ContentEntry = {
  id: string; list: string; name: string; values: Record<string, string | number | boolean>;
  createdAt: number; updatedAt: number; hidden?: boolean; // batch 83: the GM hid it from players
};
export type SheetsHello = EngineInfo & { sheets: SheetView[]; content?: ContentEntry[]; isGm?: boolean };

export type SheetChange =
  | { set: string; value: unknown }
  | { list: string; add: Record<string, unknown> }
  | { list: string; row: string; set: string; value: unknown }
  | { list: string; row: string; remove: true };

export type Reply = { ok?: boolean; error?: string; id?: string };

// Which roll button was pressed: a roll of the sheet, or a roll of one row of a list
export type RollRef = { roll: string } | { list: string; row: string; roll: string };
export type RollReply = Reply & { total?: number };
