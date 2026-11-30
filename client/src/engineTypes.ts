// The shape of a ruleset (a copy of server/engine/types.ts: the server sends the ruleset, the screen is drawn from it).
// If you change server/engine/types.ts, copy it here again.

export type Option = { value: string | number; label: string };

type FieldBase = { id: string; label: string; hint?: string; system?: boolean }; // system: only the server sets it (e.g. the portrait)

export type FieldDef =
  | (FieldBase & { type: "text"; default?: string; max?: number; formula?: boolean })
  | (FieldBase & { type: "longtext"; default?: string; max?: number })
  | (FieldBase & {
      type: "number";
      default?: number;
      min?: number;
      max?: number;
      maxFormula?: string; // the value can never be above this formula, e.g. "@hpMax"
    })
  | (FieldBase & { type: "check"; default?: boolean })
  | (FieldBase & { type: "select"; options: Option[]; default?: string | number });

// A number that is always calculated and never saved
export type DerivedDef = { id: string; label: string; formula: string };

// A roll button on every row of a list. The formula is typed in a column of the row.
export type RowRoll = { id: string; label: string; field: string };

export type ListDef = {
  id: string;
  label: string;
  max: number; // most rows allowed
  columns: FieldDef[];
  titleField?: string; // the column shown as the name of a row
  totals?: { id: string; label: string; sum: string }[]; // sum of a formula over all rows
  rolls?: RowRoll[];
  // Rows that can be used up: a "Use" button shows while the check column is on and the number column is above 0.
  // Using one takes 1 from the number; at 0 the row is removed.
  consumable?: { flag: string; qty: string; label?: string };
};

export type RollDef = { id: string; label: string; formula: string };

export type LayoutNode =
  | { kind: "group"; title?: string; badge?: string; showIf?: string; items: LayoutNode[] } // badge: a calculated number shown beside the title; showIf: shown only while this field or number is on / not 0

  | { kind: "columns"; items: LayoutNode[]; widths?: number[] } // children side by side (stacked on a narrow screen); widths = relative sizes, e.g. [2, 3]
  | { kind: "stack"; items: LayoutNode[] } // children one above the other, no frame of its own
  | { kind: "grid"; columns?: number; compact?: boolean; showIf?: string; fields: string[] } // stored fields or derived ids
  | { kind: "statrow"; label: string; inputs?: string[]; value?: string; roll?: string; signed?: boolean }
  | { kind: "list"; id: string }
  | { kind: "portrait" }
  | { kind: "import"; formats: string[] }; // a box to bring in a character made elsewhere (files made by other tools); formats = which ones

export type TabDef = { id: string; label: string; items: LayoutNode[] };

export type Ruleset = {
  id: string;
  name: string;
  version: number;
  attribution?: string;
  fields: FieldDef[];
  derived: DerivedDef[];
  lists: ListDef[];
  rolls: RollDef[];
  tabs: TabDef[];
  // Which ids the rest of the app reads (token HP bar, character name, initiative roll)
  bindings: { name?: string; hp?: string; hpMax?: string; initiative?: string; portrait?: string };
  // The one-line description shown in lists: these values, joined with " · ", each with an optional prefix
  summary?: { id: string; prefix?: string }[];
  // Lists whose rows can be kept in the table's Library Contents (typed by the GM, added to sheets by anyone).
  // The form for each type is the row form of the list. label = the type tag shown in the library.
  library?: { list: string; label: string }[];
};

// What is saved for a character: only the base values
export type Row = { id: string } & Record<string, string | number | boolean>;
export type Values = Record<string, string | number | boolean | Row[]>;

export type Change =
  | { set: string; value: unknown }
  | { list: string; add: Record<string, unknown> }
  | { list: string; row: string; set: string; value: unknown }
  | { list: string; row: string; remove: true };

export type DiceGroup = { n: number; sides: number; keep?: { mode: "kh" | "kl"; count: number } };
export type RollPlan = { groups: DiceGroup[]; mod: number; notation: string };

export type RollRef = { roll: string } | { list: string; row: string; roll: string };
