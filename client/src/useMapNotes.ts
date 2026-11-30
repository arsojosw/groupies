import { useCallback, useEffect, useState } from "react";
import { socket } from "./socket";

export type MapNote = { id: string; icon: string; text: string; color: string; x: number; y: number };

// The notes of the open map. The GM adds and deletes them; everybody receives them.
// Which texts are shown is only on this screen (click a note to show its text, click again to hide it).
export function useMapNotes() {
  const [notes, setNotes] = useState<MapNote[]>([]);
  const [open, setOpen] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null); // the note the GM opened last

  useEffect(() => {
    const hello = () =>
      socket.emit("notesHello", (list: unknown) => {
        if (Array.isArray(list)) setNotes(list as MapNote[]);
      });
    const onScene = () => {
      setOpen([]);
      setSelected(null);
      hello(); // another map has its own notes
    };
    const onAdded = (n: MapNote) => setNotes((all) => (all.some((x) => x.id === n.id) ? all : [...all, n]));
    const onRemoved = (id: string) => {
      setNotes((all) => all.filter((x) => x.id !== id));
      setOpen((all) => all.filter((x) => x !== id));
      setSelected((s) => (s === id ? null : s));
    };
    socket.on("noteAdded", onAdded);
    socket.on("noteRemoved", onRemoved);
    socket.on("connect", hello); // again after a lost connection
    socket.on("scene", onScene);
    hello();
    return () => {
      socket.off("noteAdded", onAdded);
      socket.off("noteRemoved", onRemoved);
      socket.off("connect", hello);
      socket.off("scene", onScene);
    };
  }, []);

  const toggle = useCallback((id: string) => {
    setOpen((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]));
    setSelected((s) => (s === id ? null : id));
  }, []);

  // Drop the selection (the note's text stays shown); used when a drawing gets selected
  const deselect = useCallback(() => setSelected(null), []);

  const send = useCallback(
    (event: string, payload: unknown): Promise<{ error?: string }> =>
      new Promise((resolve) => {
        const t = window.setTimeout(() => resolve({ error: "No answer from the server" }), 8000);
        socket.emit(event, payload, (r: { error?: string }) => {
          window.clearTimeout(t);
          resolve(r ?? {});
        });
      }),
    []
  );
  const add = useCallback((n: Omit<MapNote, "id">) => send("noteAdd", n), [send]);
  const remove = useCallback((id: string) => send("noteDelete", { id }), [send]);

  return { notes, open, selected: selected && open.includes(selected) ? selected : null, toggle, deselect, add, remove };
}
export type MapNotesApi = ReturnType<typeof useMapNotes>;
