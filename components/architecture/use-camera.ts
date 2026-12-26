"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import type { Rect } from "./board";
import { frameView } from "./story";

type View = { x: number; y: number; k: number; glide: boolean };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function useCamera(target: Rect, pick: (width: number, height: number) => Rect = () => target) {
  const box = useRef<HTMLDivElement>(null);
  const size = useRef({ w: 0, h: 0 });
  const pointers = useRef(new Map<number, [number, number]>());
  const moved = useRef(false);
  const wanted = useRef({ target, pick });
  const [view, setView] = useState<View | null>(null);
  const [width, setWidth] = useState(0);

  const frame = useCallback((glide: boolean) => {
    const { w, h } = size.current;
    if (!w || !h) return;
    setView({ ...frameView(wanted.current.pick(w, h), w, h), glide });
  }, []);

  const zoom = useCallback((factor: number, at?: [number, number]) => {
    setView((v) => {
      if (!v) return v;
      const [cx, cy] = at ?? [size.current.w / 2, size.current.h / 2];
      const k = clamp(v.k * factor, 0.2, 2.5);
      return { k, glide: !at, x: cx - (cx - v.x) * (k / v.k), y: cy - (cy - v.y) * (k / v.k) };
    });
  }, []);

  useEffect(() => {
    wanted.current = { target, pick };
    frame(true);
  }, [target, pick, frame]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(([entry]) => {
      size.current = { w: entry.contentRect.width, h: entry.contentRect.height };
      setWidth(entry.contentRect.width);
      frame(false);
    });
    watch.observe(el);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY * 0.01), [e.clientX - r.left, e.clientY - r.top]);
      else setView((v) => v && { ...v, glide: false, x: v.x - e.deltaX, y: v.y - e.deltaY });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      watch.disconnect();
      el.removeEventListener("wheel", wheel);
    };
  }, [frame, zoom]);

  const wasDrag = useCallback(() => moved.current, []);
  const fit = useCallback(() => frame(true), [frame]);

  const handlers = useMemo(() => {
    const end = (e: ReactPointerEvent) => {
      pointers.current.delete(e.pointerId);
    };
    return {
      onPointerDown: (e: ReactPointerEvent) => {
        pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
        if (pointers.current.size === 1) moved.current = false;
      },
      onPointerMove: (e: ReactPointerEvent) => {
        const before = pointers.current.get(e.pointerId);
        if (!before) return;
        const dx = e.clientX - before[0];
        const dy = e.clientY - before[1];
        if (!moved.current && pointers.current.size === 1 && Math.hypot(dx, dy) < 6) return;
        if (!moved.current) e.currentTarget.setPointerCapture(e.pointerId);
        moved.current = true;
        const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
        pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
        if (!other) {
          setView((v) => v && { ...v, glide: false, x: v.x + dx, y: v.y + dy });
          return;
        }
        const r = e.currentTarget.getBoundingClientRect();
        const was = Math.hypot(before[0] - other[0], before[1] - other[1]);
        const now = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
        if (was > 0) zoom(now / was, [(e.clientX + other[0]) / 2 - r.left, (e.clientY + other[1]) / 2 - r.top]);
      },
      onPointerUp: end,
      onPointerCancel: end,
    };
  }, [zoom]);

  const world = {
    transform: view ? `translate(${view.x}px, ${view.y}px) scale(${view.k})` : undefined,
    transition: view?.glide ? undefined : "none",
    visibility: view ? ("visible" as const) : ("hidden" as const),
  };
  return { box, handlers, world, zoom, fit, wasDrag, width, scale: view?.k ?? 1 };
}
