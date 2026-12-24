"use client";

import { useRef, useState } from "react";
import { ArrowRight, Camera, Download, RefreshCw, Trash2, Upload } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { PixelLoader } from "@/components/brand/pixel-loader";
import { toast } from "@/components/ui/toast";
import { markStepAction, regenerateIconAction, removeScreenshotAction, startShipTaskAction } from "@/lib/server/ship/actions";
import type { ShipState } from "@/lib/server/ship/state";
import { SCREENSHOT_SPECS } from "@/lib/ship/rules";
import type { ScreenshotDevice } from "@/lib/ship/types";
import { cn } from "@/lib/utils";
import { useShip } from "./ship-context";
import { nextStep, Panel, StepFrame } from "./ship-wizard";

const DEVICE_HINTS: Record<ScreenshotDevice, string> = {
  phone: "Google Play needs 2 to 8. 1080 x 1920.",
  tablet: "Optional. Needed to be featured on tablets.",
  iphone: "Required. 1179 x 2556.",
  ipad: "Required because the app runs on iPad. 2064 x 2752.",
};

async function upload(gameId: string, kind: string, file: File): Promise<ShipState> {
  const form = new FormData();
  form.set("kind", kind);
  form.set("file", file);
  const res = await fetch(`/api/games/${gameId}/ship/assets`, { method: "POST", body: form });
  const body = (await res.json()) as ShipState | { error: string };
  if (!res.ok || "error" in body) throw new Error("error" in body ? body.error : "Upload failed");
  return body;
}

function UploadButton({ kind, label }: { kind: string; label: string }) {
  const { state, setState } = useShip();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setBusy(true);
          try {
            setState(await upload(state.gameId, kind, file));
            toast.add({ type: "success", title: "Uploaded" });
          } catch (error) {
            toast.add({ type: "error", title: "Upload failed", description: error instanceof Error ? error.message : undefined });
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <PixelLoader /> : <Upload data-icon="inline-start" />} {label}
      </Button>
    </>
  );
}

export function ArtStep() {
  const { state, act, pending, go, step } = useShip();
  const p = state.project;
  const running = p.activity?.status === "running" && p.activity.kind === "screenshots";
  const wanted = SCREENSHOT_SPECS.filter((s) => (s.store === "google_play" ? state.targets.includes("android") : state.targets.includes("ios")));
  const specs = wanted.length ? wanted : SCREENSHOT_SPECS.filter((s) => s.store === "google_play");
  const iconUrl = p.iconUrl ?? "";

  return (
    <StepFrame
      title="Icon and screenshots"
      intro="Made from your published game, so the store shows real gameplay, not a template. Swap in your own any time."
      footer={
        <Button
          onClick={async () => {
            const next = nextStep(step);
            if ((await act(() => markStepAction(state.gameId, "art"))) && next) go(next);
          }}
          disabled={pending}
        >
          Looks good, continue <ArrowRight data-icon="inline-end" />
        </Button>
      }
    >
      <Panel title="App icon" description={p.iconSource === "uploaded" ? "Your own icon, used at every size." : "A crop of your gameplay on your brand color. Every size and the adaptive icon are made from it."}>
        <div className="flex flex-wrap items-end gap-6">
          <figure className="flex flex-col items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={iconUrl} alt="App icon" width={112} height={112} className="size-28 rounded-[24%] shadow-float ring-1 ring-border" />
            <figcaption className="text-xs text-muted-foreground">iPhone</figcaption>
          </figure>
          <figure className="flex flex-col items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={iconUrl} alt="" width={80} height={80} className="size-20 rounded-full ring-1 ring-border" />
            <figcaption className="text-xs text-muted-foreground">Android</figcaption>
          </figure>
          <figure className="flex flex-col items-center gap-2">
            <div className="flex size-20 items-center justify-center rounded-[28%] ring-1 ring-border" style={{ background: p.brandColor }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={iconUrl} alt="" width={56} height={56} className="size-14 rounded-[22%]" />
            </div>
            <figcaption className="text-xs text-muted-foreground">Splash</figcaption>
          </figure>
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={pending} onClick={() => void act(() => regenerateIconAction(state.gameId), "New icon made")}>
            <RefreshCw data-icon="inline-start" /> Make from gameplay
          </Button>
          <UploadButton kind="icon" label="Upload your own" />
          <a href={`/api/games/${state.gameId}/ship/icon?size=512&download`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            <Download data-icon="inline-start" /> 512 px for Play
          </a>
        </div>
        <p className="mt-3 text-[13px] text-muted-foreground">Square, at least 1024 px, no text: icons are tiny on a phone. Transparency is filled with your brand color (Apple requires it).</p>
      </Panel>

      <Panel
        title="Screenshots"
        description={
          state.capabilities.playtest
            ? "Captured from the published build at each store's required size, after tapping past the start screen."
            : "Upload screenshots from your phone or the play page. Automatic capture isn't set up on this server."
        }
      >
        {state.capabilities.playtest && (
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              disabled={pending || running || !state.published}
              onClick={() => void act(() => startShipTaskAction(state.gameId, "screenshots"))}
            >
              {running ? <PixelLoader /> : <Camera data-icon="inline-start" />} {running ? "Capturing…" : "Capture from the game"}
            </Button>
            {!state.published && <span className="text-[13px] text-muted-foreground">Publish the web version first.</span>}
            {p.activity?.kind === "screenshots" && p.activity.status === "failed" && (
              <span role="alert" className="text-[13px] text-destructive">
                {p.activity.error}
              </span>
            )}
          </div>
        )}
        <div className="flex flex-col gap-6">
          {specs.map((spec) => {
            const shots = p.screenshots.filter((s) => s.device === spec.device);
            return (
              <div key={spec.device}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="text-sm font-medium">{spec.label}</h4>
                  <span className="text-[13px] text-muted-foreground">{DEVICE_HINTS[spec.device]}</span>
                </div>
                <div className="mt-2 flex gap-3 overflow-x-auto pb-2">
                  {shots.map((s) => (
                    <figure key={s.id} className="group relative shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={s.url}
                        alt={`${spec.label} screenshot`}
                        className={cn("rounded-md object-cover ring-1 ring-border", s.width > s.height ? "h-28 w-auto" : "h-44 w-auto")}
                        loading="lazy"
                      />
                      <div className="absolute top-1 right-1 flex gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                        <a href={`${s.url}&download`} aria-label="Download screenshot" className="flex size-7 items-center justify-center rounded-md bg-background/90 text-foreground ring-1 ring-border">
                          <Download className="size-3.5" />
                        </a>
                        <button
                          type="button"
                          aria-label="Remove screenshot"
                          onClick={() => void act(() => removeScreenshotAction(state.gameId, s.id))}
                          className="flex size-7 items-center justify-center rounded-md bg-background/90 text-foreground ring-1 ring-border"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                      <figcaption className="sr-only">{s.source === "uploaded" ? "Uploaded" : "Captured"}</figcaption>
                    </figure>
                  ))}
                  {shots.length === 0 && (
                    <div className="flex h-44 w-24 shrink-0 items-center justify-center rounded-md border border-dashed border-border text-center text-xs text-muted-foreground">
                      None yet
                    </div>
                  )}
                </div>
                <div className="mt-1">
                  <UploadButton kind={spec.device} label="Add your own" />
                </div>
              </div>
            );
          })}
        </div>
      </Panel>

      {state.targets.includes("android") && (
        <Panel title="Feature graphic" description="The banner at the top of your Google Play listing. 1024 x 500.">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.featureGraphicUrl} alt="Feature graphic" className="aspect-[1024/500] w-full max-w-lg rounded-md object-cover ring-1 ring-border" />
          <a href={`${p.featureGraphicUrl}&download`} className={buttonVariants({ variant: "ghost", size: "sm", className: "mt-3" })}>
            <Download data-icon="inline-start" /> Download
          </a>
        </Panel>
      )}
    </StepFrame>
  );
}
