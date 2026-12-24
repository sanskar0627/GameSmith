"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AudioLines, Box, Download, Grid3x3, Music, RefreshCw, Shapes, Sunrise, Trash2, TriangleAlert, Upload, X } from "lucide-react";
import { PixelLoader } from "@/components/brand/pixel-loader";
import { Spark } from "@/components/brand/spark";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { formatUsd } from "@/lib/ai/cost";
import { ASSET_KINDS, ASSET_SPECS, type AssetKind } from "@/lib/assets/catalog";
import type { AssetPanelState } from "@/lib/server/assets/http";
import type { AssetView } from "@/lib/server/assets/service";
import { cn } from "@/lib/utils";

/**
 * Assets panel: everything generated or uploaded for this game, with what it
 * cost. Generate a new asset (the view's one ember action), regenerate or
 * replace one in place (same file path, so the game's code keeps working),
 * use your own file, preview, download or remove.
 */

const ICONS: Record<AssetKind, typeof Box> = {
  model: Box,
  texture: Grid3x3,
  skybox: Sunrise,
  icon: Shapes,
  sfx: AudioLines,
  music: Music,
};

const PLACEHOLDERS: Record<AssetKind, string> = {
  model: "A chunky low-poly delivery robot with orange panels and one big round eye",
  texture: "Wet cobblestone street with moss between the stones",
  skybox: "Golden hour sky over a calm ocean with soft pink clouds",
  icon: "A glowing blue shield power-up",
  sfx: "A bright coin pickup chime",
  music: "Upbeat synthwave chase with punchy drums",
};

class AssetsApiError extends Error {}

async function api<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, { ...init, cache: "no-store" });
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new AssetsApiError(body.error ?? "Something went wrong. Try again.");
  return body as T;
}

const pending = (a: AssetView) => a.status === "queued" || a.status === "generating" || a.status === "processing";

function priceLabel(state: AssetPanelState, kind: AssetKind): string {
  const e = state.estimates[kind];
  if (state.availability.mode === "byok") return `About ${formatUsd(e.costMicroUsd)} on your Fal key`;
  return `About ${e.sparks.toLocaleString("en-US")} sparks`;
}

function costLabel(a: AssetView): string | null {
  if (a.source === "uploaded") return "Uploaded";
  if (a.paidWith === "byok") return a.costMicroUsd ? `${formatUsd(a.costMicroUsd)} on your Fal key` : null;
  if (a.sparksCharged) return `${a.sparksCharged.toLocaleString("en-US")} sparks`;
  return a.status === "failed" ? "Not charged" : null;
}

export function AssetsSheet({
  open,
  onOpenChange,
  gameId,
  title,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  gameId: string;
  title: string;
}) {
  const [state, setState] = useState<AssetPanelState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [kind, setKind] = useState<AssetKind>("model");
  const [prompt, setPrompt] = useState("");
  const [replacing, setReplacing] = useState<AssetView | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadTarget = useRef<{ kind: AssetKind; replaceId?: string } | null>(null);
  const base = `/api/games/${gameId}/assets`;

  const load = useCallback(async () => {
    try {
      setState(await api<AssetPanelState>(base));
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof AssetsApiError ? error.message : "Couldn't load assets.");
    }
  }, [base]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    api<AssetPanelState>(base).then(
      (next) => {
        if (cancelled) return;
        setState(next);
        setLoadError(null);
      },
      (error: unknown) => !cancelled && setLoadError(error instanceof AssetsApiError ? error.message : "Couldn't load assets."),
    );
    return () => {
      cancelled = true;
    };
  }, [open, base]);

  // Follow assets that are still being made.
  const working = state?.assets.some(pending) ?? false;
  useEffect(() => {
    if (!open || !working) return;
    const timer = setInterval(() => void load(), 2500);
    return () => clearInterval(timer);
  }, [open, working, load]);

  const available = state ? state.availability.kinds[kind] : null;

  const generate = async (e: FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    setSubmitting(true);
    try {
      await api(base, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, prompt: prompt.trim(), ...(replacing ? { replaceId: replacing.id } : {}) }),
      });
      setPrompt("");
      setReplacing(null);
      await load();
    } catch (error) {
      toast.add({ type: "error", title: "Couldn't start that asset", description: error instanceof AssetsApiError ? error.message : undefined });
    } finally {
      setSubmitting(false);
    }
  };

  const chooseFile = (target: { kind: AssetKind; replaceId?: string }) => {
    uploadTarget.current = target;
    if (fileInput.current) {
      fileInput.current.accept = ASSET_SPECS[target.kind].uploads.map((x) => `.${x}`).join(",");
      fileInput.current.value = "";
      fileInput.current.click();
    }
  };

  const upload = async (file: File) => {
    const target = uploadTarget.current;
    if (!target) return;
    const form = new FormData();
    form.set("file", file);
    form.set("kind", target.kind);
    if (target.replaceId) form.set("replaceId", target.replaceId);
    try {
      await api(`${base}/upload`, { method: "POST", body: form });
      toast.add({ title: target.replaceId ? "Replacing the asset" : "Adding your file", description: "It's being checked and optimized." });
      await load();
    } catch (error) {
      toast.add({ type: "error", title: "Couldn't upload that file", description: error instanceof AssetsApiError ? error.message : undefined });
    }
  };

  const remove = async (a: AssetView) => {
    setConfirmDelete(null);
    try {
      await api(`${base}/${a.id}`, { method: "DELETE" });
      setState((s) => (s ? { ...s, assets: s.assets.filter((x) => x.id !== a.id) } : s));
      toast.add({ title: `Removed ${a.name}`, description: a.path ? `Code that loads ${a.path.replace(/^public/, "")} needs a new file.` : undefined });
    } catch (error) {
      toast.add({ type: "error", title: "Couldn't remove it", description: error instanceof AssetsApiError ? error.message : undefined });
    }
  };

  const startRegenerate = (a: AssetView) => {
    setKind(a.kind);
    setPrompt(a.prompt);
    setReplacing(a);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-lg">
        <SheetHeader className="border-b border-hairline px-5 pt-5 pb-4">
          <span className="label-pixel text-ember-text">Assets</span>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            Models, art and sound made for this game. They live in <code className="font-mono text-[12px]">public/assets/gen</code>.
          </SheetDescription>
          {state && state.totals.costMicroUsd > 0 && (
            <p className="text-[12px] text-muted-foreground">
              Spent on this game:{" "}
              {state.totals.sparks > 0 ? `${state.totals.sparks.toLocaleString("en-US")} sparks` : formatUsd(state.totals.costMicroUsd)}
            </p>
          )}
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {loadError && (
            <div className="m-5 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
              <span>{loadError}</span>
            </div>
          )}
          {!state && !loadError && (
            <div className="grid flex-1 place-items-center py-16">
              <PixelLoader label="Loading assets" />
            </div>
          )}
          {state && (
            <>
              <form onSubmit={generate} className="flex flex-col gap-3 border-b border-hairline px-5 py-4">
                <div role="radiogroup" aria-label="Kind of asset" className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                  {ASSET_KINDS.map((k) => {
                    const Icon = ICONS[k];
                    const selected = k === kind;
                    return (
                      <button
                        key={k}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={!!replacing && replacing.kind !== k}
                        onClick={() => setKind(k)}
                        className={cn(
                          "flex flex-col items-center gap-1 rounded-md border px-1.5 py-2 text-[11px] leading-tight transition-colors disabled:opacity-40",
                          selected ? "border-ember/50 bg-ember-soft text-foreground" : "border-border text-muted-foreground hover:bg-muted",
                        )}
                      >
                        <Icon className="size-4" aria-hidden />
                        {ASSET_SPECS[k].label}
                      </button>
                    );
                  })}
                </div>
                {replacing && (
                  <div className="flex items-center gap-2 rounded-sm bg-muted px-2.5 py-1.5 text-[12px]">
                    <RefreshCw className="size-3.5 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">
                      Regenerating <strong className="font-medium">{replacing.name}</strong>. The new file keeps its path.
                    </span>
                    <Button type="button" size="icon-xs" variant="ghost" aria-label="Cancel regenerate" onClick={() => { setReplacing(null); setPrompt(""); }}>
                      <X />
                    </Button>
                  </div>
                )}
                <Textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  maxLength={600}
                  rows={3}
                  aria-label="Describe the asset"
                  placeholder={PLACEHOLDERS[kind]}
                  disabled={!available?.available}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void generate(e);
                  }}
                />
                {available && !available.available ? (
                  <p className="text-[12px] text-muted-foreground">
                    {available.reason} Smith uses the built-in asset library until then. You can still use your own file.
                  </p>
                ) : (
                  <p className="text-[12px] text-muted-foreground">{ASSET_SPECS[kind].blurb} {priceLabel(state, kind)}.</p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" variant="ember" size="sm" disabled={!available?.available || !prompt.trim() || submitting}>
                    {submitting ? <PixelLoader size="sm" label="Starting" /> : <Spark size={7} />}
                    {replacing ? "Regenerate" : "Generate"}
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => chooseFile({ kind })}>
                    <Upload data-icon="inline-start" /> Use your own
                  </Button>
                </div>
              </form>

              {state.assets.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
                  <Spark size={21} className="text-muted-foreground" />
                  <p className="mt-4 font-display text-display-sm">No assets yet.</p>
                  <p className="mt-1 max-w-xs text-sm text-muted-foreground">
                    Smith makes hero assets while it builds, or describe one above.
                  </p>
                </div>
              ) : (
                <ul className="grid grid-cols-1 gap-3 px-5 py-4 min-[420px]:grid-cols-2">
                  {state.assets.map((a) => (
                    <AssetCard
                      key={a.id}
                      asset={a}
                      base={base}
                      confirming={confirmDelete === a.id}
                      onConfirm={() => setConfirmDelete(a.id)}
                      onCancel={() => setConfirmDelete(null)}
                      onDelete={() => void remove(a)}
                      onRegenerate={state.availability.kinds[a.kind].available && a.source === "generated" ? () => startRegenerate(a) : undefined}
                      onReplace={() => chooseFile({ kind: a.kind, replaceId: a.id })}
                    />
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
        <input
          ref={fileInput}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
          }}
        />
      </SheetContent>
    </Sheet>
  );
}

function AssetCard({
  asset: a,
  base,
  confirming,
  onConfirm,
  onCancel,
  onDelete,
  onRegenerate,
  onReplace,
}: {
  asset: AssetView;
  base: string;
  confirming: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onDelete: () => void;
  onRegenerate?: () => void;
  onReplace: () => void;
}) {
  const Icon = ICONS[a.kind];
  const busy = pending(a);
  const cost = costLabel(a);
  const audio = (a.kind === "sfx" || a.kind === "music") && a.status === "ready";
  const step = a.status === "queued" ? "Queued" : a.status === "generating" ? "Generating" : "Optimizing";
  return (
    <li className="flex min-w-0 flex-col overflow-hidden rounded-md border border-border bg-card">
      <div className={cn("relative grid place-items-center bg-muted", a.kind === "skybox" ? "aspect-[2/1]" : "aspect-square")}>
        {a.hasThumbnail && a.status === "ready" ? (
          // eslint-disable-next-line @next/next/no-img-element -- private, per-user image served by our API
          <img src={`${base}/${a.id}/thumb`} alt="" className="size-full object-cover" loading="lazy" />
        ) : busy ? (
          <div className="flex flex-col items-center gap-2 text-[12px] text-muted-foreground">
            <PixelLoader label={step} />
            {step}
          </div>
        ) : a.status === "failed" ? (
          <TriangleAlert className="size-6 text-destructive" aria-hidden />
        ) : (
          <Icon className="size-8 text-muted-foreground" aria-hidden />
        )}
        <span className="label-pixel absolute top-1.5 left-1.5 rounded-sm bg-background/85 px-1 py-0.5 text-muted-foreground">
          {ASSET_SPECS[a.kind].label}
        </span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-2.5">
        <span className="truncate text-sm font-medium" title={a.name}>{a.name}</span>
        {a.status === "failed" ? (
          <p className="line-clamp-3 text-[12px] text-destructive">{a.error ?? "This asset failed."}</p>
        ) : (
          <>
            {a.path && <code className="truncate font-mono text-[11px] text-muted-foreground" title={a.path}>{a.path.replace(/^public/, "")}</code>}
            {a.facts.length > 0 && <p className="text-[12px] text-muted-foreground">{a.facts.join(" · ")}</p>}
          </>
        )}
        {cost && <p className="text-[12px] text-muted-foreground">{cost}</p>}
        {audio && (
          <audio controls preload="none" src={`${base}/${a.id}/file`} className="mt-1 h-8 w-full">
            <track kind="captions" />
          </audio>
        )}
        {!busy && (
          <div className="mt-auto flex flex-wrap items-center gap-1 pt-1.5">
            {confirming ? (
              <>
                <Button size="xs" variant="destructive" onClick={onDelete}>
                  Remove
                </Button>
                <Button size="xs" variant="ghost" onClick={onCancel}>
                  Keep
                </Button>
              </>
            ) : (
              <>
                {onRegenerate && (
                  <Button size="icon-xs" variant="ghost" aria-label={`Regenerate ${a.name}`} title="Regenerate" onClick={onRegenerate}>
                    <RefreshCw />
                  </Button>
                )}
                <Button size="icon-xs" variant="ghost" aria-label={`Replace ${a.name} with your own file`} title="Replace with your own file" onClick={onReplace}>
                  <Upload />
                </Button>
                {a.status === "ready" && (
                  <a
                    href={`${base}/${a.id}/file?download`}
                    aria-label={`Download ${a.name}`}
                    title="Download"
                    className="inline-grid size-6 place-items-center rounded-md text-foreground hover:bg-muted [&_svg]:size-3"
                  >
                    <Download />
                  </a>
                )}
                <Button size="icon-xs" variant="ghost" aria-label={`Remove ${a.name}`} title="Remove" className="ml-auto text-muted-foreground" onClick={onConfirm}>
                  <Trash2 />
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
