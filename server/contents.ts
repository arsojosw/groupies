// Library Contents of a table: entries (traits, class features, items, spells...) the GM types once,
// and everybody can search and add to a character sheet. No sockets here, so it is easy to test.
import { randomUUID } from "node:crypto";
import type { Campaign, ContentEntry } from "./store";
import { cleanField } from "./engine/sheet";
import type { ListDef } from "./engine/types";
import { engineOf, rulesetOfCamp, changeSheet, sheetsOf, type Actor, type Result } from "./sheets";

export const MAX_CONTENT = 500; // entries per table
export const MAX_ENTRY_BYTES = 16 * 1024;
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

export const contentOf = (camp: Campaign): ContentEntry[] => (camp.content ??= []);

// Entries of the engine in use, newest last
export const visibleContent = (camp: Campaign): ContentEntry[] =>
  contentOf(camp).filter((e) => e.engine === engineOf(camp));

function listFor(camp: Campaign, listId: unknown): ListDef | null {
  const rs = rulesetOfCamp(camp);
  if (!rs || typeof listId !== "string") return null;
  if (!rs.library?.some((l) => l.list === listId)) return null;
  return rs.lists.find((l) => l.id === listId) ?? null;
}

// Cleans what came from a browser with the same rules as a row of the sheet
function cleanValues(ld: ListDef, raw: unknown): Record<string, string | number | boolean> | string {
  if (!isObj(raw)) return "That entry is not valid";
  const values: Record<string, string | number | boolean> = {};
  for (const col of ld.columns) values[col.id] = cleanField(col, raw[col.id]);
  const name = String(values[ld.titleField ?? "name"] ?? "").trim();
  if (!name) return "Give it a name";
  if (Buffer.byteLength(JSON.stringify(values)) > MAX_ENTRY_BYTES) return "This entry is too large";
  return values;
}

const nameOf = (ld: ListDef, values: Record<string, string | number | boolean>) =>
  String(values[ld.titleField ?? "name"] ?? "").trim().slice(0, 80);

export function addContent(camp: Campaign, listId: unknown, raw: unknown, actor: Actor): Result<{ entry: ContentEntry }> {
  if (!actor.isGm) return { error: "Only the GM can do that" };
  const ld = listFor(camp, listId);
  if (!ld) return { error: "That type cannot be kept in the library" };
  if (contentOf(camp).length >= MAX_CONTENT) return { error: `The library holds ${MAX_CONTENT} entries at most` };
  const values = cleanValues(ld, raw);
  if (typeof values === "string") return { error: values };
  const now = Date.now();
  const entry: ContentEntry = {
    id: randomUUID(), engine: engineOf(camp), list: ld.id, name: nameOf(ld, values), values, createdAt: now, updatedAt: now,
  };
  contentOf(camp).push(entry);
  return { ok: true, entry };
}

export function updateContent(camp: Campaign, id: unknown, raw: unknown, actor: Actor): Result<{ entry: ContentEntry }> {
  if (!actor.isGm) return { error: "Only the GM can do that" };
  const entry = contentOf(camp).find((e) => e.id === id && e.engine === engineOf(camp));
  if (!entry) return { error: "That entry no longer exists" };
  const ld = listFor(camp, entry.list);
  if (!ld) return { error: "That type cannot be kept in the library" };
  const values = cleanValues(ld, raw);
  if (typeof values === "string") return { error: values };
  entry.values = values;
  entry.name = nameOf(ld, values);
  entry.updatedAt = Date.now();
  return { ok: true, entry };
}

export function deleteContent(camp: Campaign, id: unknown, actor: Actor): Result {
  if (!actor.isGm) return { error: "Only the GM can do that" };
  const list = contentOf(camp);
  const i = list.findIndex((e) => e.id === id);
  if (i < 0) return { error: "That entry no longer exists" };
  list.splice(i, 1);
  return { ok: true };
}

// Copies an entry into a sheet as a new row. The sheet's own rules apply (permissions, locks, limits).
export function contentToSheet(camp: Campaign, entryId: unknown, sheetId: unknown, actor: Actor): Result {
  const entry = contentOf(camp).find((e) => e.id === entryId && e.engine === engineOf(camp));
  if (!entry) return { error: "That entry no longer exists" };
  const sheet = typeof sheetId === "string" ? sheetsOf(camp)[sheetId] : undefined;
  if (!sheet) return { error: "That sheet no longer exists" };
  return changeSheet(camp, sheet, { list: entry.list, add: { ...entry.values } }, actor);
}
