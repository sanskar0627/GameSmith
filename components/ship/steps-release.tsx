"use client";

import { useState } from "react";
import { AlertTriangle, Check, CircleDashed, ExternalLink, Link2, Unlink, Upload } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { timeAgo } from "@/lib/format";
import {
  connectAppStoreAction,
  connectGooglePlayAction,
  removeConnectionAction,
  setPlayFirstUploadAction,
  setStoreStageAction,
  uploadToPlayAction,
} from "@/lib/server/ship/actions";
import type { ChecklistItem, StoreKind } from "@/lib/ship/types";
import { cn } from "@/lib/utils";
import { useShip } from "./ship-context";
import { STEP_LABELS } from "./ship-wizard";
import { Panel, StatusChip, StepFrame, STORE_NAMES } from "./ship-wizard";

const TRACKS = [
  { id: "internal", label: "Internal testing", hint: "Up to 100 testers you invite. Live in minutes, no review." },
  { id: "alpha", label: "Closed testing", hint: "The track for Google's 12 testers for 14 days rule." },
  { id: "beta", label: "Open testing", hint: "Anyone can join from your listing. Reviewed by Google." },
  { id: "production", label: "Production", hint: "Everyone on Google Play. Reviewed by Google." },
] as const;

export function ReleaseStep() {
  const { state } = useShip();
  const [store, setStore] = useState<StoreKind>(state.targets.includes("ios") && !state.targets.includes("android") ? "app_store" : "google_play");
  return (
    <StepFrame
      title="Release"
      intro="Your launch checklist for each store, the honest list of what each one requires, and the upload itself."
    >
      <div role="tablist" aria-label="Store" className="grid grid-cols-2 gap-1 rounded-lg border border-border p-1 sm:inline-grid sm:w-auto">
        {(["google_play", "app_store"] as const).map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={store === s}
            onClick={() => setStore(s)}
            className={cn(
              "flex min-h-9 items-center justify-center gap-2 rounded-md px-4 text-sm transition-colors",
              store === s ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {STORE_NAMES[s]}
          </button>
        ))}
      </div>
      {store === "google_play" ? <GooglePlay /> : <AppStore />}
    </StepFrame>
  );
}

export function Checklist({ store }: { store: StoreKind }) {
  const { state, go } = useShip();
  const items = state.stores[store].checklist;
  const blocking = items.filter((i) => !i.ok && i.blocking);
  const warnings = items.filter((i) => !i.ok && !i.blocking);
  const done = items.filter((i) => i.ok);
  const Row = ({ item }: { item: ChecklistItem }) => (
    <li className="flex items-start gap-2.5 py-2">
      {item.ok ? (
        <Check className="mt-0.5 size-4 shrink-0 text-success" aria-label="Done" />
      ) : item.blocking ? (
        <CircleDashed className="mt-0.5 size-4 shrink-0 text-destructive" aria-label="Must fix" />
      ) : (
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-ember-text" aria-label="Worth doing" />
      )}
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm", item.ok && "text-muted-foreground")}>{item.label}</p>
        {!item.ok && item.hint && <p className="text-[13px] text-muted-foreground">{item.hint}</p>}
      </div>
      {!item.ok && item.step && (
        <button type="button" onClick={() => go(item.step!)} className="shrink-0 text-[13px] text-ember-text underline-offset-4 hover:underline">
          {STEP_LABELS[item.step]}
        </button>
      )}
    </li>
  );
  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center justify-between gap-2">
          Launch checklist <StatusChip store={store} />
        </span>
      }
      description={
        blocking.length === 0 ? "Everything that blocks an upload is done." : `${blocking.length} must-fix item${blocking.length === 1 ? "" : "s"} before uploading. Warnings won't stop you.`
      }
    >
      {blocking.length > 0 && (
        <>
          <p className="label-pixel mt-1 text-destructive">Must fix</p>
          <ul className="divide-y divide-hairline">
            {blocking.map((i) => (
              <Row key={i.id} item={i} />
            ))}
          </ul>
        </>
      )}
      {warnings.length > 0 && (
        <>
          <p className="label-pixel mt-4 text-ember-text">Worth doing</p>
          <ul className="divide-y divide-hairline">
            {warnings.map((i) => (
              <Row key={i.id} item={i} />
            ))}
          </ul>
        </>
      )}
      {done.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-[13px] text-muted-foreground">{done.length} done</summary>
          <ul className="divide-y divide-hairline">
            {done.map((i) => (
              <Row key={i.id} item={i} />
            ))}
          </ul>
        </details>
      )}
    </Panel>
  );
}

function Steps({ items }: { items: React.ReactNode[] }) {
  return (
    <ol className="flex flex-col gap-3">
      {items.map((item, i) => (
        <li key={i} className="flex gap-3 text-sm">
          <span className="label-pixel mt-0.5 w-4 shrink-0 text-ember-text">{i + 1}</span>
          <div className="min-w-0 flex-1">{item}</div>
        </li>
      ))}
    </ol>
  );
}

function StageControl({ store }: { store: StoreKind }) {
  const { state, act, pending } = useShip();
  const status = state.stores[store].status;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[13px] text-muted-foreground">Where it stands in the console:</span>
      {(["none", "in_review", "live"] as const).map((stage) => {
        const current = stage === "none" ? status !== "in_review" && status !== "live" : status === stage;
        return (
          <Button
            key={stage}
            variant={current ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={current}
            disabled={pending}
            onClick={() => void act(() => setStoreStageAction(state.gameId, store, stage))}
          >
            {stage === "none" ? "Not submitted" : stage === "in_review" ? "In review" : "Live"}
          </Button>
        );
      })}
    </div>
  );
}

function GooglePlay() {
  const { state, act, pending } = useShip();
  const connection = state.connections.find((c) => c.store === "google_play");
  const [json, setJson] = useState("");
  const [track, setTrack] = useState<(typeof TRACKS)[number]["id"]>("internal");
  const [notes, setNotes] = useState("");
  const blocking = state.stores.google_play.blocking;
  const lastGood = state.builds.find((b) => b.status === "succeeded");
  const releases = state.releases.filter((r) => r.store === "google_play");

  return (
    <>
      <Checklist store="google_play" />
      <Panel title="What Google Play requires" description="Checked against Google's current rules. GameSmith handles what it can; the rest happens in the Play Console.">
        <Steps
          items={[
            <>
              A Google Play developer account: <strong className="font-medium">US$25, one time</strong>, with identity verification.{" "}
              <a href="https://play.google.com/console/signup" target="_blank" rel="noreferrer" className="text-ember-text underline underline-offset-4">
                Sign up
              </a>
            </>,
            <>
              New personal accounts (created after Nov 13, 2023) must run a <strong className="font-medium">closed test with at least 12 testers for 14 days</strong> before they can apply for
              production. Start it early: share the internal test link or the QR install link with friends.
            </>,
            <>
              Create the app in the Play Console with package name <code className="font-mono text-[13px] break-all">{state.project.packageId}</code>. Fill in App content: privacy policy (
              <span className="font-mono text-[13px] break-all">{state.privacyUrl}</span>), ads (No), content rating questionnaire, target audience, data safety.
            </>,
            <>
              <strong className="font-medium">Upload the first AAB by hand</strong> (Testing &gt; Internal testing &gt; Create release). Google&apos;s API can&apos;t create an app or its first
              release. Keep Play App Signing on.
              <label className="mt-2 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--ember)]"
                  checked={state.project.playFirstUploadDone}
                  disabled={pending}
                  onChange={(e) => void act(() => setPlayFirstUploadAction(state.gameId, e.target.checked))}
                />
                I&apos;ve uploaded the first build in the Play Console
              </label>
            </>,
            <>Connect your account below, and every later build uploads from here to the track you choose.</>,
          ]}
        />
      </Panel>

      <Panel
        title="Google Play account"
        description="A service account key from Google Cloud with access to your app in Play Console (Users and permissions). It's checked, encrypted, and never shown again."
      >
        {connection ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm">
                <Link2 className="size-4 text-success" />
                <span className="truncate font-mono text-[13px]">{connection.label}</span>
              </p>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                {connection.status === "valid" ? "Checked" : "Saved, not checked yet"}
                {connection.verifiedAt && (
                  <>
                    {" "}
                    · <time suppressHydrationWarning>{timeAgo(connection.verifiedAt)}</time>
                  </>
                )}
              </p>
            </div>
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => void act(() => removeConnectionAction(state.gameId, "google_play"), "Disconnected")}>
              <Unlink data-icon="inline-start" /> Disconnect
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <Textarea
              aria-label="Service account JSON key"
              rows={4}
              placeholder='{"type": "service_account", "client_email": "...", "private_key": "..."}'
              value={json}
              onChange={(e) => setJson(e.target.value)}
              className="font-mono text-[12px]"
              spellCheck={false}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={pending || json.trim().length < 20}
                onClick={async () => {
                  const result = await connectGooglePlayAction(state.gameId, json);
                  if (result.ok) {
                    setJson("");
                    await act(async () => ({ ok: true, data: result.data.state }));
                    toast.add({
                      type: result.data.appAccess === false ? "warning" : "success",
                      title: result.data.appAccess === false ? "Connected, but it can't see this app yet" : "Google Play connected",
                      description: result.data.appAccess === false ? "Invite the service account in Play Console > Users and permissions." : undefined,
                    });
                  } else toast.add({ type: "error", title: "Not connected", description: result.error });
                }}
              >
                Check and connect
              </Button>
              <a
                href="https://developers.google.com/android-publisher/getting_started"
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ variant: "ghost", size: "sm" })}
              >
                How to make a key <ExternalLink data-icon="inline-end" />
              </a>
            </div>
          </div>
        )}
      </Panel>

      <Panel title="Upload to Google Play">
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="track" className="text-sm font-medium">
                Track
              </label>
              <NativeSelect id="track" value={track} onChange={(e) => setTrack(e.target.value as typeof track)} className="w-full">
                {TRACKS.map((t) => (
                  <NativeSelectOption key={t.id} value={t.id}>
                    {t.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <p className="text-[13px] text-muted-foreground">{TRACKS.find((t) => t.id === track)?.hint}</p>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">Build</span>
              <p className="flex h-8 items-center text-sm">{lastGood ? `${lastGood.versionName} (${lastGood.versionCode})` : <span className="text-muted-foreground">Build the app first</span>}</p>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="notes" className="text-sm font-medium">
              What&apos;s new (optional)
            </label>
            <Textarea id="notes" rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="New levels, smoother controls…" />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="ember"
              disabled={pending || blocking > 0 || !connection || !state.project.playFirstUploadDone || !lastGood}
              onClick={() => void act(() => uploadToPlayAction(state.gameId, { track, releaseNotes: notes || undefined }), "Uploaded to Google Play")}
            >
              <Upload data-icon="inline-start" /> Upload to {TRACKS.find((t) => t.id === track)?.label}
            </Button>
            {blocking > 0 && <span className="text-[13px] text-muted-foreground">Fix the must-fix items in the checklist first.</span>}
            {blocking === 0 && !state.project.playFirstUploadDone && <span className="text-[13px] text-muted-foreground">Tick step 4 once the first build is in the console.</span>}
          </div>
          {releases.length > 0 && (
            <ul className="divide-y divide-hairline border-t border-hairline">
              {releases.map((r) => (
                <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm">
                  <span>
                    Build {r.versionCode} → {TRACKS.find((t) => t.id === r.track)?.label ?? r.track}
                    {r.releaseStatus === "draft" && <span className="text-muted-foreground"> (draft: finish it in the console)</span>}
                  </span>
                  <span className={cn("text-[13px]", r.status === "failed" ? "text-destructive" : "text-muted-foreground")}>
                    {r.status === "uploaded" ? "Uploaded" : r.status === "failed" ? r.error : "Uploading…"} · <time suppressHydrationWarning>{timeAgo(r.createdAt)}</time>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
            <StageControl store="google_play" />
            <a href="https://play.google.com/console" target="_blank" rel="noreferrer" className={buttonVariants({ variant: "ghost", size: "sm" })}>
              Play Console <ExternalLink data-icon="inline-end" />
            </a>
          </div>
        </div>
      </Panel>
    </>
  );
}

function AppStore() {
  const { state, act, pending } = useShip();
  const connection = state.connections.find((c) => c.store === "app_store");
  const [keyId, setKeyId] = useState("");
  const [issuerId, setIssuerId] = useState("");
  const [p8, setP8] = useState("");

  return (
    <>
      <Checklist store="app_store" />
      <Panel title="What the App Store requires" description="Apple builds need a Mac with Xcode. GameSmith gives you the Xcode project and a workflow that builds on GitHub's Macs, so you don't need one.">
        <Steps
          items={[
            <>
              Apple Developer Program membership: <strong className="font-medium">US$99 a year</strong>.{" "}
              <a href="https://developer.apple.com/programs/enroll/" target="_blank" rel="noreferrer" className="text-ember-text underline underline-offset-4">
                Enroll
              </a>
            </>,
            <>
              In App Store Connect, create the app with bundle id <code className="font-mono text-[13px] break-all">{state.project.packageId}</code>. Add the privacy policy URL, support URL (
              <span className="font-mono text-[13px] break-all">{state.supportUrl}</span>) and App Privacy: {state.project.dataSafety.collectsData ? "declare your data types" : "Data Not Collected"}.
            </>,
            <>
              Download the Xcode project (Build and test step). On a Mac: open it, pick your team, Product &gt; Archive. No Mac: push it to a private GitHub repo; the included workflow
              builds and uploads to TestFlight.
            </>,
            <>
              Apple reviews every app. Guideline 4.2 rejects apps that feel like a repackaged website, so the game needs touch controls, a start screen, pause and restart, and no
              browser leftovers. The playtest and checklist cover these.
            </>,
            <>Test it in TestFlight on your own iPhone, then submit for review from App Store Connect.</>,
          ]}
        />
        <div className="mt-4 flex flex-wrap gap-2">
          <a
            href={state.published ? `/api/games/${state.gameId}/ship/project/ios` : undefined}
            aria-disabled={!state.published}
            className={buttonVariants({ variant: "outline", size: "sm", className: cn(!state.published && "pointer-events-none opacity-50") })}
          >
            Download Xcode project + workflow
          </a>
        </div>
      </Panel>

      <Panel
        title="App Store Connect API key"
        description="Optional here. GameSmith checks the key works and shows exactly which GitHub secrets to set. Users and Access > Integrations > App Store Connect API (App Manager role)."
      >
        {connection ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-sm">
                <Link2 className="size-4 text-success" /> {connection.label} · {connection.status === "valid" ? "checked" : "saved, not checked"}
              </p>
              <Button variant="ghost" size="sm" disabled={pending} onClick={() => void act(() => removeConnectionAction(state.gameId, "app_store"), "Disconnected")}>
                <Unlink data-icon="inline-start" /> Disconnect
              </Button>
            </div>
            <div className="rounded-md bg-muted px-3 py-2.5 text-[13px]">
              <p className="font-medium">GitHub repository secrets for the workflow</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 font-mono text-muted-foreground">
                <li>ASC_KEY_ID</li>
                <li>ASC_ISSUER_ID</li>
                <li>ASC_KEY_P8 (the .p8 file&apos;s contents)</li>
                <li>APPLE_TEAM_ID</li>
              </ul>
              <p className="mt-1 text-muted-foreground">Paste the same values you saved here. GameSmith never sends your key anywhere else.</p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input aria-label="Key id" placeholder="Key id (2X9R4HXF34)" value={keyId} onChange={(e) => setKeyId(e.target.value)} className="font-mono" />
              <Input aria-label="Issuer id" placeholder="Issuer id" value={issuerId} onChange={(e) => setIssuerId(e.target.value)} className="font-mono" />
            </div>
            <Textarea aria-label="Private key (.p8)" rows={4} placeholder="-----BEGIN PRIVATE KEY-----" value={p8} onChange={(e) => setP8(e.target.value)} className="font-mono text-[12px]" spellCheck={false} />
            <div>
              <Button
                variant="outline"
                size="sm"
                disabled={pending || !keyId || !issuerId || !p8}
                onClick={async () => {
                  const result = await connectAppStoreAction(state.gameId, { keyId, issuerId, privateKey: p8 });
                  if (result.ok) {
                    setP8("");
                    await act(async () => ({ ok: true, data: result.data.state }));
                    toast.add({ type: "success", title: result.data.connection.status === "valid" ? "Key checked and saved" : "Saved (App Store Connect didn't answer)" });
                  } else toast.add({ type: "error", title: "Not saved", description: result.error });
                }}
              >
                Check and save
              </Button>
            </div>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
          <StageControl store="app_store" />
          <a href="https://appstoreconnect.apple.com" target="_blank" rel="noreferrer" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            App Store Connect <ExternalLink data-icon="inline-end" />
          </a>
        </div>
      </Panel>
    </>
  );
}
