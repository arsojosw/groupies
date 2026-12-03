import { useCallback, useEffect, useState } from "react";
import { socket } from "./socket";
import type { ContentEntry, EngineInfo, Reply, RollRef, RollReply, SheetChange, SheetsHello, SheetView } from "./sheetTypes";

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
  const [meGm, setMeGm] = useState(false); // is this browser the GM (known from the server, used by the sheet tab)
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
        setMeGm(r.isGm === true);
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
  const changes = useCallback((id: string, list: SheetChange[]) => call("sheetChanges", { id, changes: list }) as Promise<Reply & { applied?: number; failed?: string[] }>, []);
  const use = useCallback((id: string, list: string, row: string) => call("sheetUse", { id, list, row }), []);
  const linkToken = useCallback((tokenId: string, sheetId: string | null) => call("linkToken", { tokenId, sheetId }), []);
  const createToken = useCallback((id: string) => call("sheetToken", { id }), []);
  const duplicate = useCallback((id: string) => call("sheetDuplicate", { id }), []);
  const sheetForToken = useCallback((tokenId: string) => call("tokenSheet", { tokenId }), []);
  const clearPortrait = useCallback((id: string) => call("sheetPortraitClear", { id }), []);
  const contentAdd = useCallback((list: string, values: Record<string, unknown>, hidden?: boolean) => call("contentAdd", { list, values, hidden }), []);
  const contentHidden = useCallback((id: string, hidden: boolean) => call("contentHidden", { id, hidden }), []); // batch 83
  const contentUpdate = useCallback((id: string, values: Record<string, unknown>) => call("contentUpdate", { id, values }), []);
  const contentDelete = useCallback((id: string) => call("contentDelete", { id }), []);
  const contentToSheet = useCallback((id: string, sheetId: string) => call("contentToSheet", { id, sheetId }), []);
  const remove = useCallback((id: string) => call("sheetDelete", { id }), []);

  return {
    ...info, sheets, ready, content, meGm, openId, openSheet: setOpenId,
    setEngine, create, change, assign, lock, remove, roll, use, changes, linkToken, createToken, sheetForToken, duplicate, clearPortrait, contentAdd, contentUpdate, contentDelete, contentToSheet, contentHidden,
  };
}

export type SheetsApi = ReturnType<typeof useSheets>;
