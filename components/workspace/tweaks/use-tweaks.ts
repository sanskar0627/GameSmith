"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { GameVersion } from "@/lib/games/types";
import { tuneMessage, type OutboundMessage } from "@/lib/tweaks/bridge";
import type { ObjectOverride, ObjectOverrides, Tunable, TunableFile, TunableValue } from "@/lib/tweaks/types";

type Change = { id: string; from: TunableValue; to: TunableValue; at: number };

export type TweakStatus = "idle" | "loading" | "ready" | "error";

export type Tweaks = ReturnType<typeof useTweaks>;

const COALESCE_MS = 700;

export function sameTunableValue(a: TunableValue | undefined, b: TunableValue | undefined): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => v === b[i]);
  return a === b;
}

export function mergeObjectChange(current: ObjectOverrides, name: string, change: ObjectOverride): ObjectOverrides {
  const before = current[name] ?? {};
  const next: ObjectOverride = { ...before };
  if (change.scale !== undefined) next.scale = Number(((before.scale ?? 1) * change.scale).toPrecision(6));
  if (change.color !== undefined) next.color = change.color;
  if (change.hidden !== undefined) next.hidden = change.hidden;
  if (change.copies?.length) next.copies = [...(before.copies ?? []), ...change.copies];
  return { ...current, [name]: next };
}

export function useTweaks(gameId: string | undefined, send: (message: OutboundMessage) => void) {
  const [status, setStatus] = useState<TweakStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<TunableFile[]>([]);
  const [values, setValues] = useState<Record<string, TunableValue>>({});
  const [baseline, setBaseline] = useState<Record<string, TunableValue>>({});
  const [history, setHistory] = useState<Change[]>([]);
  const [objects, setObjects] = useState<ObjectOverrides>({});
  const [saving, setSaving] = useState(false);
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });

  const byId = useMemo(() => {
    const map = new Map<string, Tunable>();
    for (const f of files) for (const t of f.tunables) map.set(t.id, t);
    return map;
  }, [files]);

  const load = useCallback(async () => {
    if (!gameId) return;
    setStatus("loading");
    setError(null);
    try {
      const response = await fetch(`/api/games/${gameId}/tweaks`, { cache: "no-store" });
      const body = (await response.json().catch(() => ({}))) as { files?: TunableFile[]; error?: string };
      if (!response.ok || !body.files) throw new Error(body.error ?? "Couldn't read the game's settings.");
      const initial: Record<string, TunableValue> = {};
      for (const f of body.files) for (const t of f.tunables) initial[t.id] = t.value;
      setFiles(body.files);
      setValues(initial);
      setBaseline(initial);
      setHistory([]);
      setStatus("ready");
    } catch (e) {
      setError((e as Error).message);
      setStatus("error");
    }
  }, [gameId]);

  const apply = useCallback(
    (id: string, value: TunableValue) => {
      const tunable = byId.get(id);
      if (!tunable) return;
      setValues((v) => ({ ...v, [id]: value }));
      sendRef.current(tuneMessage(tunable, value));
    },
    [byId],
  );

  const set = useCallback(
    (id: string, value: TunableValue) => {
      const from = values[id];
      if (from === undefined || sameTunableValue(from, value)) return;
      apply(id, value);
      const now = Date.now();
      setHistory((h) => {
        const last = h[h.length - 1];
        if (last && last.id === id && now - last.at < COALESCE_MS) return [...h.slice(0, -1), { ...last, to: value, at: now }];
        return [...h, { id, from, to: value, at: now }];
      });
    },
    [apply, values],
  );

  const undo = useCallback(() => {
    const last = history[history.length - 1];
    if (!last) return;
    apply(last.id, last.from);
    setHistory((h) => h.slice(0, -1));
  }, [apply, history]);

  const reset = useCallback(
    (ids?: string[]) => {
      const targets = ids ?? Object.keys(baseline);
      for (const id of targets) {
        if (!sameTunableValue(values[id], baseline[id])) apply(id, baseline[id]!);
      }
      setHistory((h) => (ids ? h.filter((c) => !ids.includes(c.id)) : []));
    },
    [apply, baseline, values],
  );

  const changed = useMemo(
    () => [...byId.values()].filter((t) => !sameTunableValue(values[t.id], baseline[t.id])),
    [baseline, byId, values],
  );

  const resend = useCallback(() => {
    for (const t of changed) sendRef.current(tuneMessage(t, values[t.id]!));
  }, [changed, values]);

  const recordObject = useCallback((name: string, change: ObjectOverride) => {
    setObjects((o) => mergeObjectChange(o, name, change));
  }, []);

  const discardObjects = useCallback(() => setObjects({}), []);

  const objectCount = Object.keys(objects).length;
  const dirty = changed.length + objectCount;

  const save = useCallback(async (): Promise<GameVersion> => {
    if (!gameId) throw new Error("Save the game first.");
    setSaving(true);
    try {
      const response = await fetch(`/api/games/${gameId}/tweaks`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          edits: changed.map((t) => ({ file: t.file, path: t.path, value: values[t.id] })),
          objects,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { version?: GameVersion; error?: string };
      if (!response.ok || !body.version) throw new Error(body.error ?? "Couldn't save the changes.");
      setBaseline(values);
      setHistory([]);
      setObjects({});
      return body.version;
    } finally {
      setSaving(false);
    }
  }, [changed, gameId, objects, values]);

  return {
    status,
    error,
    files,
    values,
    baseline,
    changed,
    dirty,
    objects,
    objectCount,
    canUndo: history.length > 0,
    saving,
    load,
    set,
    undo,
    reset,
    resend,
    recordObject,
    discardObjects,
    save,
  };
}
