import { useCallback, useEffect, useState } from "react";
import { socket } from "./socket";
import type { ContentEntry, EngineInfo, RollRef, RollReply, SheetChange, SheetsHello, SheetView } from "./sheetTypes";

const NO_ENGINE: EngineInfo = {
  engine: "default",
  engines: [{ id: "default", name: "Default (tokens only)" }],
  attribution: null,
  bindings: {},
  ruleset: null,
};

// Sends an event and waits for the server's answer (never waits forever)
function call(event: string, payload: unknown): Promise<RollReply> {
  return new Promise((resolve) => {
    let done = false;
    const timer = window.setTimeout(() => {
      if (!done) {
        done = true;
        resolve({ error: "No answer from the server" });
      }
    }, 8000);
    socket.emit(event, payload, (r: RollReply) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      resolve(r ?? {});
    });
  });
}

// The game engine of this table and the character sheets this person may see
export function useSheets() {
  const [info, setInfo] = useState<EngineInfo>(NO_ENGINE);
  const [sheets, setSheets] = useState<Record<string, SheetView>>({});
  const [content, setContent] = useState<ContentEntry[]>([]); // Library Contents
  const [ready, setReady] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null); // the sheet shown in the sheet window

  useEffect(() => {
    const toMap = (list: SheetView[]) => {
      const m: Record<string, SheetView> = {};
      for (const s of list) m[s.id] = s;
      return m;
    };
    const hello = () =>
      socket.emit("sheetsHello", (r: SheetsHello) => {
        if (!r || !Array.isArray(r.sheets)) return;
        setInfo({
          engine: r.engine, engines: r.engines, attribution: r.attribution, bindings: r.bindings ?? {},
          ruleset: r.ruleset ?? null,
        });
        setSheets(toMap(r.sheets));
        setContent(r.content ?? []);
        setReady(true);
      });
    const onEngine = (i: EngineInfo) => setInfo(i);
    const onSheets = (list: SheetView[]) => setSheets(toMap(list));
    const onSheet = (v: SheetView) => setSheets((all) => ({ ...all, [v.id]: v }));
    const onRemoved = (id: string) =>
      setSheets((all) => {
        if (!(id in all)) return all;
        const next = { ...all };
        delete next[id];
        return next;
      });

    socket.on("engine", onEngine);
    socket.on("sheets", onSheets);
    socket.on("sheet", onSheet);
    const onContent = (list: ContentEntry[]) => setContent(Array.isArray(list) ? list : []);
    socket.on("sheetRemoved", onRemoved);
    socket.on("content", onContent);
    socket.on("connect", hello); // again after a lost connection
    hello();
    return () => {
      socket.off("engine", onEngine);
      socket.off("sheets", onSheets);
      socket.off("sheet", onSheet);
      socket.off("sheetRemoved", onRemoved);
      socket.off("content", onContent);
      socket.off("connect", hello);
    };
  }, []);

  const setEngine = useCallback((engine: string) => call("setEngine", { engine }), []);
  const create = useCallback((ownerId: string | null) => call("sheetCreate", { ownerId }), []);
  const change = useCallback((id: string, c: SheetChange) => call("sheetChange", { id, change: c }), []);
  const assign = useCallback((id: string, ownerId: string | null) => call("sheetAssign", { id, ownerId }), []);
  const lock = useCallback((id: string, target: string, locked: boolean) => call("sheetLock", { id, target, locked }), []);
  const roll = useCallback(
    (id: string, ref: RollRef, adv: "adv" | "dis" | undefined, gmOnly: boolean) =>
      call("sheetRoll", { id, roll: ref, adv, gmOnly }),
    []
  );
  const linkToken = useCallback((tokenId: string, sheetId: string | null) => call("linkToken", { tokenId, sheetId }), []);
  const createToken = useCallback((id: string) => call("sheetToken", { id }), []);
  const clearPortrait = useCallback((id: string) => call("sheetPortraitClear", { id }), []);
  const contentAdd = useCallback((list: string, values: Record<string, unknown>) => call("contentAdd", { list, values }), []);
  const contentUpdate = useCallback((id: string, values: Record<string, unknown>) => call("contentUpdate", { id, values }), []);
  const contentDelete = useCallback((id: string) => call("contentDelete", { id }), []);
  const contentToSheet = useCallback((id: string, sheetId: string) => call("contentToSheet", { id, sheetId }), []);
  const remove = useCallback((id: string) => call("sheetDelete", { id }), []);

  return {
    ...info, sheets, ready, content, openId, openSheet: setOpenId,
    setEngine, create, change, assign, lock, remove, roll, linkToken, createToken, clearPortrait, contentAdd, contentUpdate, contentDelete, contentToSheet,
  };
}

export type SheetsApi = ReturnType<typeof useSheets>;
