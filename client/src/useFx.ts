import { useCallback, useEffect, useRef, useState } from "react";
import { emoteList } from "./emotes";
import { socket } from "./socket";

// Particle effects of the open map: token effects / auras, map emitters, and spell-area bursts.
// Also the emoticon of each token (one per token, it stays until turned off).
// (Lasting spell areas are simply drawings with an effect; FxLayer reads them from the drawings.)
export type TokenFx = { list: string[]; aura?: { ft: number; color: string } };
export type Emitter = { id: string; kind: string; x: number; y: number; scale: number; tint?: string }; // tint: paid tiers
export type Burst = { until: number; fx?: string; points?: [number, number][] };
export const BURST_MS = 2500;

type DrawingMsg = { id: string; points: [number, number][]; fx?: string | null; fxMode?: string | null };
const call = (event: string, payload: unknown): Promise<{ ok?: boolean; error?: string }> =>
  new Promise((resolve) => {
    const t = window.setTimeout(() => resolve({ error: "No answer from the server" }), 8000);
    socket.emit(event, payload, (r: { ok?: boolean; error?: string }) => {
      window.clearTimeout(t);
      resolve(r ?? {});
    });
  });

export function useFx() {
  const [tokenFx, setTokenFxState] = useState<Record<string, TokenFx>>({});
  const [emitters, setEmitters] = useState<Emitter[]>([]);
  const [emotes, setEmotes] = useState<Record<string, string[]>>({}); // up to 3 per token
  const [draft, setDraft] = useState<{ kind: string; scale: number; tint?: string } | null>(null);
  const [canTint, setCanTint] = useState(false); // GM on a paid tier: effect colours // GM: an emitter waiting for its spot
  const [selected, select] = useState<string | null>(null); // GM: the emitter picked on the map
  const bursts = useRef<Record<string, Burst>>({});

  useEffect(() => {
    const hello = () =>
      socket.emit("fxHello", (r: { tokenFx?: Record<string, TokenFx>; emitters?: Emitter[]; emotes?: Record<string, string[] | string>; canTint?: boolean }) => {
        setCanTint(r?.canTint === true);
        setTokenFxState(r?.tokenFx ?? {});
        setEmitters(r?.emitters ?? []);
        setEmotes(Object.fromEntries(Object.entries(r?.emotes ?? {}).map(([k, v]) => [k, emoteList(v)])));
      });
    const onScene = () => {
      select(null);
      setDraft(null);
      for (const k of Object.keys(bursts.current)) delete bursts.current[k];
      hello();
    };
    const onTokenFx = ({ tokenId, fx }: { tokenId: string; fx: TokenFx | null }) =>
      setTokenFxState((all) => {
        const next = { ...all };
        if (fx) next[tokenId] = fx;
        else delete next[tokenId];
        return next;
      });
    const onEmote = ({ tokenId, emote, emotes: list }: { tokenId: string; emote: string | null; emotes?: string[] }) =>
      setEmotes((all) => {
        const next = { ...all };
        const l = list ? emoteList(list) : emote ? [emote] : [];
        if (l.length) next[tokenId] = l;
        else delete next[tokenId];
        return next;
      });
    const onAdded = (e: Emitter) => setEmitters((all) => (all.some((x) => x.id === e.id) ? all : [...all, e]));
    const onUpdated = (e: Emitter) => setEmitters((all) => all.map((x) => (x.id === e.id ? e : x)));
    const onRemoved = (id: string) => {
      setEmitters((all) => all.filter((x) => x.id !== id));
      select((s) => (s === id ? null : s));
    };
    // a new spell area plays its burst on every screen
    const onDrawing = (d: DrawingMsg) => {
      if (d.fx && d.fxMode !== "lasting") bursts.current[d.id] = { until: performance.now() + BURST_MS, fx: d.fx, points: d.points };
    };
    const onDrawingFx = (d: { id: string; fx: string | null; fxMode: string | null }) => {
      if (d.fx && d.fxMode !== "lasting") bursts.current[d.id] = { until: performance.now() + BURST_MS };
    };
    const onPlay = ({ id }: { id: string }) => {
      bursts.current[id] = { until: performance.now() + BURST_MS };
    };
    socket.on("tokenFx", onTokenFx);
    socket.on("tokenEmote", onEmote);
    socket.on("emitterAdded", onAdded);
    socket.on("emitterRemoved", onRemoved);
    socket.on("emitterUpdated", onUpdated);
    socket.on("drawingAdded", onDrawing);
    socket.on("drawingFx", onDrawingFx);
    socket.on("fxPlay", onPlay);
    socket.on("scene", onScene);
    socket.on("connect", hello);
    hello();
    return () => {
      socket.off("tokenFx", onTokenFx);
      socket.off("tokenEmote", onEmote);
      socket.off("emitterAdded", onAdded);
      socket.off("emitterRemoved", onRemoved);
      socket.off("emitterUpdated", onUpdated);
      socket.off("drawingAdded", onDrawing);
      socket.off("drawingFx", onDrawingFx);
      socket.off("fxPlay", onPlay);
      socket.off("scene", onScene);
      socket.off("connect", hello);
    };
  }, []);

  const pruneBursts = useCallback((now: number) => {
    for (const [id, b] of Object.entries(bursts.current)) if (b.until < now - 3000) delete bursts.current[id];
  }, []);
  const setTokenFx = useCallback((tokenId: string, fx: TokenFx) => call("setTokenFx", { tokenId, ...fx }), []);
  const setDrawingFx = useCallback((id: string, fx: string | null, fxMode: string) => call("drawingFx", { id, fx, fxMode }), []);
  const play = useCallback((id: string) => call("fxPlay", { id }), []);
  const addEmitter = useCallback((e: { kind: string; scale: number; x: number; y: number; tint?: string }) => call("emitterAdd", e), []);
  const tintEmitter = useCallback((id: string, tint: string | null) => call("emitterTint", { id, tint }), []);
  const removeEmitter = useCallback((id: string) => call("emitterDelete", { id }), []);
  // the same emoticon again turns it off (the server decides)
  const setEmote = useCallback((tokenId: string, emote: string) => call("tokenEmote", { tokenId, emote }), []);

  return {
    tokenFx, emitters, bursts: bursts.current, pruneBursts, setTokenFx, setDrawingFx, play,
    draft, setDraft, selected, select, addEmitter, removeEmitter, emotes, setEmote, canTint, tintEmitter,
  };
}
export type FxApi = ReturnType<typeof useFx>;
