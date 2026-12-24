"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Check, Download, Hammer, KeyRound, Play, ShieldCheck, Smartphone, X } from "lucide-react";
import { PixelLoader } from "@/components/brand/pixel-loader";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatBytes, timeAgo } from "@/lib/format";
import { markStepAction, startAndroidBuildAction, startShipTaskAction } from "@/lib/server/ship/actions";
import type { NativeBuildInfo } from "@/lib/ship/types";
import { cn } from "@/lib/utils";
import { QrCode } from "./qr-code";
import { useShip } from "./ship-context";
import { nextStep, Panel, StepFrame } from "./ship-wizard";

const PHASES: { id: string; label: string }[] = [
  { id: "prepare", label: "Preparing the project" },
  { id: "unpack", label: "Unpacking" },
  { id: "gradle", label: "Building with Gradle" },
  { id: "verify", label: "Checking the signature" },
  { id: "done", label: "Done" },
];

export function BuildStep() {
  const { state, act, pending, go, step } = useShip();
  return (
    <StepFrame
      title="Build and test"
      intro="Everything is made from your published web build. Test it on a real phone before it goes anywhere near a store."
      footer={
        <Button
          disabled={pending}
          onClick={async () => {
            const next = nextStep(step);
            if ((await act(() => markStepAction(state.gameId, "build"))) && next) go(next);
          }}
        >
          Continue to release <ArrowRight data-icon="inline-end" />
        </Button>
      }
    >
      <PublishedPanel />
      <PlaytestPanel />
      <AndroidPanel />
      <ProjectsPanel />
    </StepFrame>
  );
}

function PublishedPanel() {
  const { state } = useShip();
  const p = state.published;
  const behind = p && p.version < state.currentVersion;
  return (
    <Panel title="Published build">
      {p ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            <span className="font-medium">v{p.version}</span>
            <span className="text-muted-foreground">
              {" "}
              · {formatBytes(p.bytes)}
              {p.publishedAt && (
                <>
                  {" "}
                  · published <time suppressHydrationWarning>{timeAgo(p.publishedAt)}</time>
                </>
              )}
            </span>
          </p>
          {behind && (
            <Link href={`/g/${state.gameId}?panel=share`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Publish v{state.currentVersion} first
            </Link>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Nothing published yet. Apps, screenshots and playtests use the published build.</p>
          <Link href={`/g/${state.gameId}?panel=share`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            Publish from Share
          </Link>
        </div>
      )}
    </Panel>
  );
}

function PlaytestPanel() {
  const { state, act, pending } = useShip();
  const result = state.project.playtest;
  const running = state.project.activity?.status === "running" && state.project.activity.kind === "playtest";
  const failedRun = state.project.activity?.kind === "playtest" && state.project.activity.status === "failed" ? state.project.activity.error : null;
  return (
    <Panel
      title="Mobile playtest"
      description="Loads the game as a 360 px touch phone, taps it, sends it to the background, and checks what reviewers and players notice."
    >
      {state.capabilities.playtest ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" disabled={pending || running || !state.published} onClick={() => void act(() => startShipTaskAction(state.gameId, "playtest"))}>
            {running ? <PixelLoader /> : <Play data-icon="inline-start" />} {running ? "Playing…" : result ? "Run again" : "Run the playtest"}
          </Button>
          {result && (
            <span className={cn("text-sm", result.ok ? "text-success" : "text-destructive")}>
              {result.ok ? "Passed" : "Needs work"} · v{result.gameVersion} · <time suppressHydrationWarning>{timeAgo(result.at)}</time>
            </span>
          )}
          {failedRun && (
            <span role="alert" className="text-[13px] text-destructive">
              {failedRun}
            </span>
          )}
        </div>
      ) : (
        <p className="text-[13px] text-muted-foreground">Automatic playtests aren&apos;t set up on this server. Install the test build below and play it start to finish.</p>
      )}
      {result && (
        <ul className="mt-4 grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {result.checks.map((c) => (
            <li key={c.id} className="flex items-start gap-2 text-sm">
              {c.ok ? (
                <Check className="mt-0.5 size-4 shrink-0 text-success" aria-label="Passed" />
              ) : c.blocking ? (
                <X className="mt-0.5 size-4 shrink-0 text-destructive" aria-label="Failed" />
              ) : (
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-ember-text" aria-label="Advice" />
              )}
              <span>
                {c.label}
                {c.detail && !c.ok && <span className="block text-[13px] text-muted-foreground">{c.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {result && !result.ok && (
        <p className="mt-4 text-[13px] text-muted-foreground">
          Tell Smith what failed (copy the lines above), publish again, then rerun. Reviewers reject games that ignore touch or crash.
        </p>
      )}
    </Panel>
  );
}

function BuildLog({ gameId, build }: { gameId: string; build: NativeBuildInfo }) {
  const [log, setLog] = useState("");
  const [open, setOpen] = useState(build.status !== "succeeded");
  const offset = useRef(0);
  const box = useRef<HTMLPreElement>(null);
  const live = build.status === "queued" || build.status === "building";
  useEffect(() => {
    let stop = false;
    const pull = async () => {
      const res = await fetch(`/api/games/${gameId}/ship/builds/${build.id}?since=${offset.current}`, { cache: "no-store" }).catch(() => null);
      if (!res?.ok || stop) return;
      const body = (await res.json()) as { log: string; logLength: number; reset: boolean };
      // Only apply a chunk that starts where we are (overlapping polls must not repeat lines).
      if (!body.reset && body.logLength - body.log.length !== offset.current) return;
      offset.current = body.logLength;
      setLog((prev) => (body.reset ? body.log : prev + body.log));
    };
    void pull();
    if (!live) return;
    const id = setInterval(pull, 1500);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [gameId, build.id, live]);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [log]);
  return (
    <div className="mt-4">
      <button type="button" onClick={() => setOpen((o) => !o)} className="text-[13px] text-muted-foreground underline-offset-4 hover:underline" aria-expanded={open}>
        {open ? "Hide" : "Show"} build log
      </button>
      {open && (
        <pre
          ref={box}
          tabIndex={0}
          aria-label="Build log"
          className="dark mt-2 max-h-72 overflow-auto rounded-md bg-night p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-bone-200"
        >
          {log || "Waiting for the builder…"}
        </pre>
      )}
    </div>
  );
}

function AndroidPanel() {
  const { state, act, pending } = useShip();
  const latest = state.builds[0] ?? null;
  const live = latest && (latest.status === "queued" || latest.status === "building");
  const lastGood = state.builds.find((b) => b.status === "succeeded") ?? null;
  const phaseIndex = latest ? Math.max(0, PHASES.findIndex((p) => p.id === (latest.phase ?? "prepare"))) : -1;

  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <Smartphone className="size-4" /> Android app
        </span>
      }
      description="A signed AAB for Google Play and an APK you can install on any Android phone. Takes a few minutes."
    >
      {!state.capabilities.androidBuilds ? (
        <p className="text-[13px] text-muted-foreground">Android builds aren&apos;t set up on this server. Download the Android Studio project below and build it there.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={pending || Boolean(live) || !state.published} onClick={() => void act(() => startAndroidBuildAction(state.gameId))}>
              {live ? <PixelLoader /> : <Hammer data-icon="inline-start" />}
              {live ? "Building…" : lastGood ? `Build ${state.project.versionName} (${Math.max(state.project.versionCode, state.project.lastBuiltCode + 1)})` : "Build the Android app"}
            </Button>
            {!state.published && <span className="text-[13px] text-muted-foreground">Publish the web version first.</span>}
          </div>
          {latest && (
            <div className="mt-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-medium">
                  {latest.versionName} ({latest.versionCode}) from v{latest.gameVersion}
                </p>
                <span className="text-[13px] text-muted-foreground">
                  <time suppressHydrationWarning>{timeAgo(latest.createdAt)}</time>
                </span>
              </div>
              {live && (
                <ol className="mt-3 flex flex-col gap-1.5" aria-label="Build progress">
                  {PHASES.slice(0, -1).map((p, i) => (
                    <li key={p.id} className={cn("flex items-center gap-2 text-sm", i > phaseIndex && "text-muted-foreground")}>
                      {i < phaseIndex ? <Check className="size-4 text-success" /> : i === phaseIndex ? <PixelLoader size="sm" /> : <span className="size-4" />}
                      {p.label}
                    </li>
                  ))}
                </ol>
              )}
              {latest.status === "failed" && (
                <p role="alert" className="mt-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {latest.error ?? "The build failed."}
                </p>
              )}
              <BuildLog key={latest.id} gameId={state.gameId} build={latest} />
            </div>
          )}
          {lastGood && <BuildResult build={lastGood} />}
        </>
      )}
      <KeystoreNotice />
    </Panel>
  );
}

function BuildResult({ build }: { build: NativeBuildInfo }) {
  const { state } = useShip();
  const base = `/api/games/${state.gameId}/ship/builds/${build.id}`;
  return (
    <div className="mt-5 grid gap-5 border-t border-hairline pt-5 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div>
        <p className="flex items-center gap-2 text-sm font-medium">
          <ShieldCheck className="size-4 text-success" /> Signed and verified · {build.versionName} ({build.versionCode})
        </p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
          <dt className="text-muted-foreground">Target SDK</dt>
          <dd>Android API {build.report?.targetSdk ?? "?"} (min {build.report?.minSdk ?? "?"})</dd>
          <dt className="text-muted-foreground">Permissions</dt>
          <dd>{build.report?.permissions?.length ? build.report.permissions.map((p) => p.replace("android.permission.", "")).join(", ") : "None"}</dd>
          <dt className="text-muted-foreground">Sizes</dt>
          <dd>
            AAB {build.aabBytes ? formatBytes(build.aabBytes) : "?"} · APK {build.apkBytes ? formatBytes(build.apkBytes) : "?"}
          </dd>
        </dl>
        <div className="mt-4 flex flex-wrap gap-2">
          <a href={`${base}/app.aab`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Download data-icon="inline-start" /> AAB for Google Play
          </a>
          <a href={`${base}/app.apk`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Download data-icon="inline-start" /> APK to test
          </a>
        </div>
      </div>
      {build.installUrl && (
        <figure className="flex flex-col items-center gap-2">
          <QrCode value={build.installUrl} label="QR code to install the test build on an Android phone" />
          <figcaption className="max-w-40 text-center text-xs text-muted-foreground">Scan with your Android phone to install this build</figcaption>
        </figure>
      )}
    </div>
  );
}

function KeystoreNotice() {
  const { state, setState } = useShip();
  const p = state.project;
  const [busy, setBusy] = useState(false);
  if (!p.hasKeystore) {
    return (
      <p className="mt-5 flex items-start gap-2 border-t border-hairline pt-4 text-[13px] text-muted-foreground">
        <KeyRound className="mt-0.5 size-3.5 shrink-0" />
        The first build creates this game&apos;s upload key. It&apos;s stored encrypted and only used to sign your builds.
      </p>
    );
  }
  return (
    <div className={cn("mt-5 rounded-md border px-3 py-3 text-[13px]", p.keystoreBackedUpAt ? "border-border" : "border-ember/40 bg-ember-soft/60")}>
      <p className="flex items-center gap-2 font-medium">
        <KeyRound className="size-4" /> {p.keystoreBackedUpAt ? "Upload key backed up" : "Download a backup of your upload key"}
      </p>
      <p className="mt-1 text-muted-foreground">
        Every update must be signed with the same key. Keep the backup in a password manager. In the Play Console, turn on Play App Signing (the default for new apps): Google then
        holds the key that signs what players install, and a lost upload key can be reset.
      </p>
      {p.keystoreSha256 && <p className="mt-1 font-mono text-[11px] break-all text-muted-foreground">SHA-256 {p.keystoreSha256}</p>}
      <Button
        className="mt-3"
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const res = await fetch(`/api/games/${state.gameId}/ship/keystore`, { method: "POST" });
            if (!res.ok) throw new Error();
            const blob = await res.blob();
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "upload-key.zip";
            a.click();
            URL.revokeObjectURL(a.href);
            const fresh = await fetch(`/api/games/${state.gameId}/ship`, { cache: "no-store" });
            if (fresh.ok) setState(await fresh.json());
          } finally {
            setBusy(false);
          }
        }}
      >
        <Download data-icon="inline-start" /> {p.keystoreBackedUpAt ? "Download again" : "Download key backup"}
      </Button>
    </div>
  );
}

function ProjectsPanel() {
  const { state } = useShip();
  const disabled = !state.published;
  return (
    <Panel title="Projects to download" description="Complete Capacitor projects with your game, icons, splash, app id and version, plus an installable web app. Yours to open, change and build.">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <a
          aria-disabled={disabled}
          href={disabled ? undefined : `/api/games/${state.gameId}/ship/project/android`}
          className={cn("rounded-md border border-border p-3 transition-colors hover:bg-muted", disabled && "pointer-events-none opacity-50")}
        >
          <p className="flex items-center gap-2 text-sm font-medium">
            <Download className="size-4" /> Android Studio project
          </p>
          <p className="mt-1 text-[13px] text-muted-foreground">Open in Android Studio 2026.1.4+. Run on a phone or emulator.</p>
        </a>
        <a
          aria-disabled={disabled}
          href={disabled ? undefined : `/api/games/${state.gameId}/ship/project/ios`}
          className={cn("rounded-md border border-border p-3 transition-colors hover:bg-muted", disabled && "pointer-events-none opacity-50")}
        >
          <p className="flex items-center gap-2 text-sm font-medium">
            <Download className="size-4" /> Xcode project
          </p>
          <p className="mt-1 text-[13px] text-muted-foreground">Needs a Mac with Xcode 27+, or the included GitHub Actions workflow.</p>
        </a>
        <a
          aria-disabled={disabled}
          href={disabled ? undefined : `/api/games/${state.gameId}/ship/project/pwa`}
          className={cn("rounded-md border border-border p-3 transition-colors hover:bg-muted", disabled && "pointer-events-none opacity-50")}
        >
          <p className="flex items-center gap-2 text-sm font-medium">
            <Download className="size-4" /> Installable web app
          </p>
          <p className="mt-1 text-[13px] text-muted-foreground">A PWA: host it anywhere with HTTPS, players add it to their home screen and play offline.</p>
        </a>
      </div>
    </Panel>
  );
}
