"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, Ban, Check, CircleDashed, Download, ExternalLink, Globe, Hand, Link2, Plus, RefreshCw, Unlink, Upload, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { formatBytes, timeAgo } from "@/lib/format";
import { packageBlockers } from "@/lib/portals/rules";
import { PORTAL_META, type PortalCard, type PortalCheck, type PortalId, type PortalsState } from "@/lib/portals/types";
import {
  connectItchAction,
  disconnectItchAction,
  listItchGamesAction,
  saveAllowedOriginsAction,
  savePortalSettingsAction,
  uploadToItchAction,
  type PortalResult,
} from "@/lib/server/portals/actions";
import type { ItchGame } from "@/lib/server/portals/itch";
import { markStepAction } from "@/lib/server/ship/actions";
import { normalizeAllowedOrigin, type OriginPreset } from "@/lib/services/origins";
import { cn } from "@/lib/utils";
import { useShip } from "./ship-context";
import { Panel, StepFrame } from "./parts";

const STATUS_LABEL: Record<PortalCard["status"], string> = {
  blocked: "Needs work",
  ready: "Ready",
  uploading: "Uploading",
  uploaded: "Uploaded",
};

export function PortalsStep() {
  const { state: ship, act: shipAct, pending: shipPending } = useShip();
  const [state, setState] = useState<PortalsState | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<PortalId>("itch");
  const [pending, startTransition] = useTransition();
  const detail = useRef<HTMLDivElement>(null);
  const select = (id: PortalId) => {
    setSelected(id);
    requestAnimationFrame(() => {
      const box = detail.current?.getBoundingClientRect();
      if (box && box.top > window.innerHeight - 120) detail.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  };

  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((r) => r + 1), []);

  useEffect(() => {
    let stale = false;
    fetch(`/api/games/${ship.gameId}/portals`, { cache: "no-store" })
      .then(async (res) => {
        if (stale) return;
        if (!res.ok) throw new Error(String(res.status));
        const next = (await res.json()) as PortalsState;
        if (stale) return;
        setState(next);
        setFailed(false);
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [ship.gameId, revision]);

  const uploading = state?.releases.some((r) => r.status === "uploading") ?? false;
  useEffect(() => {
    if (!uploading) return;
    const id = setInterval(reload, 2500);
    return () => clearInterval(id);
  }, [uploading, reload]);

  const act = useCallback(
    <T,>(fn: () => Promise<PortalResult<T>>, pick: (data: T) => PortalsState, success?: string) =>
      new Promise<T | null>((resolve) => {
        startTransition(async () => {
          const result = await fn();
          if (result.ok) {
            setState(pick(result.data));
            if (success) toast.add({ type: "success", title: success });
            resolve(result.data);
          } else {
            toast.add({ type: "error", title: "Not saved", description: result.error });
            resolve(null);
          }
        });
      }),
    [],
  );

  return (
    <StepFrame
      title="Web portals"
      intro="Send your game to web game sites and chat apps. Every package is made from the published build and checked against that portal's rules."
      footer={
        <Button
          variant="outline"
          disabled={shipPending || ship.project.completedSteps.includes("portals")}
          onClick={() => void shipAct(() => markStepAction(ship.gameId, "portals"), "Marked as done")}
        >
          {ship.project.completedSteps.includes("portals") ? "Done" : "Mark as done"}
        </Button>
      }
    >
      {!state ? (
        failed ? (
          <Panel title="Couldn't load the portals">
            <Button variant="outline" size="sm" onClick={reload}>
              <RefreshCw data-icon="inline-start" /> Try again
            </Button>
          </Panel>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2" aria-busy>
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-28 rounded-lg" />
            ))}
          </div>
        )
      ) : (
        <>
          {!state.published && (
            <Panel title="Publish first" description="Packages are made from the published web build, so they always match what players see on GameSmith.">
              <Link href={`/g/${state.gameId}`} className={buttonVariants({ size: "sm" })}>
                Open the workspace to publish
              </Link>
            </Panel>
          )}
          <PortalGrid state={state} selected={selected} onSelect={select} />
          <div ref={detail} className="scroll-mt-20" />
          <PortalDetail key={selected} state={state} card={state.cards.find((c) => c.id === selected)!} act={act} pending={pending} />
          <OnlineFeatures state={state} act={act} pending={pending} />
        </>
      )}
    </StepFrame>
  );
}

function StatusPill({ status }: { status: PortalCard["status"] }) {
  return (
    <span
      className={cn(
        "label-pixel inline-flex shrink-0 items-center gap-1.5 rounded-sm border px-1.5 py-1",
        status === "uploaded" ? "border-success/40 text-success" : status === "ready" ? "border-foreground/30 text-foreground" : "border-border text-muted-foreground",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-[1px]",
          status === "blocked" ? "border border-current" : status === "uploaded" ? "bg-success" : status === "ready" ? "bg-foreground" : "bg-ember animate-pulse",
        )}
      />
      {STATUS_LABEL[status]}
    </span>
  );
}

function PortalGrid({ state, selected, onSelect }: { state: PortalsState; selected: PortalId; onSelect: (id: PortalId) => void }) {
  return (
    <div role="tablist" aria-label="Portals" className="grid gap-3 sm:grid-cols-2">
      {state.cards.map((card) => {
        const meta = PORTAL_META[card.id];
        const active = card.id === selected;
        const warn = card.checks.filter((c) => c.status === "warn").length;
        return (
          <button
            key={card.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(card.id)}
            className={cn(
              "relative flex min-h-28 flex-col rounded-lg border bg-card p-4 text-left transition-colors",
              active ? "border-foreground/60" : "border-border hover:border-foreground/30",
            )}
          >
            {active && <span aria-hidden className="absolute top-3 bottom-3 left-0 w-0.5 bg-ember" />}
            <span className="flex items-start justify-between gap-2">
              <span className="text-[15px] font-medium">{meta.name}</span>
              <StatusPill status={card.status} />
            </span>
            <span className="mt-1 text-[13px] text-muted-foreground">{meta.tagline}</span>
            <span className="mt-auto flex flex-wrap gap-x-3 pt-3 text-[12px] text-muted-foreground">
              {card.blocking > 0 && <span className="text-destructive">{card.blocking} to fix</span>}
              {warn > 0 && <span>{warn} worth a look</span>}
              {card.packageBytes !== null && <span>{formatBytes(card.packageBytes)} package</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

type Act = <T>(fn: () => Promise<PortalResult<T>>, pick: (data: T) => PortalsState, success?: string) => Promise<T | null>;

function PortalDetail({ state, card, act, pending }: { state: PortalsState; card: PortalCard; act: Act; pending: boolean }) {
  const meta = PORTAL_META[card.id];
  const blockers = packageBlockers(card.checks);
  return (
    <section role="tabpanel" aria-label={meta.name} className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-hairline pb-4">
        <div className="min-w-0">
          <p className="label-pixel text-ember-text">{meta.ads ? "Ads by the portal" : "No ads"}</p>
          <h3 className="mt-1 font-display text-display-sm">{meta.name}</h3>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={blockers.length ? undefined : card.downloadUrl}
            aria-disabled={blockers.length > 0}
            className={cn(buttonVariants({ size: "sm" }), blockers.length > 0 && "pointer-events-none opacity-50")}
            download
          >
            <Download data-icon="inline-start" /> Download zip
          </a>
          <a href={meta.docsUrl} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "ghost", size: "sm", className: "text-muted-foreground" })}>
            Rules <ExternalLink data-icon="inline-end" />
          </a>
        </div>
      </div>
      {card.id === "itch" && <ItchPanel state={state} act={act} pending={pending} />}
      {card.id === "discord" && (
        <SettingField
          state={state}
          act={act}
          pending={pending}
          field="discordClientId"
          label="Discord application ID"
          hint="Developer Portal, your application, General Information. It goes into the package for the SDK handshake."
          placeholder="17 to 20 digits"
          inputMode="numeric"
        />
      )}
      {card.id === "telegram" && (
        <SettingField state={state} act={act} pending={pending} field="telegramBot" label="Bot username" hint="Optional. Used in the setup steps." placeholder="MyGameBot" />
      )}
      <ChecklistPanel checks={card.checks} />
      <Panel title="How to put it live" description={meta.upload === "api" ? "Upload from here, or do it by hand." : "This portal takes uploads on its own site."}>
        <ol className="flex flex-col gap-3">
          {card.setupSteps.map((step, i) => (
            <li key={i} className="flex gap-3 text-sm">
              <span className="label-pixel mt-0.5 w-4 shrink-0 text-ember-text">{i + 1}</span>
              <span className="min-w-0 flex-1 break-words">{step}</span>
            </li>
          ))}
        </ol>
        <a href={meta.submitUrl} target="_blank" rel="noreferrer" className="mt-4 inline-flex items-center gap-1 text-[13px] text-ember-text underline-offset-4 hover:underline">
          Open {meta.name} <ExternalLink className="size-3.5" />
        </a>
      </Panel>
    </section>
  );
}

const CHECK_ICON: Record<PortalCheck["status"], React.ReactNode> = {
  pass: <Check className="mt-0.5 size-4 shrink-0 text-success" aria-label="Passes" />,
  fail: <CircleDashed className="mt-0.5 size-4 shrink-0 text-destructive" aria-label="Must fix" />,
  warn: <AlertTriangle className="mt-0.5 size-4 shrink-0 text-ember-text" aria-label="Worth a look" />,
  manual: <Hand className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-label="You check this" />,
};

function ChecklistPanel({ checks }: { checks: PortalCheck[] }) {
  const groups: { status: PortalCheck["status"]; title: string; className: string }[] = [
    { status: "fail", title: "Must fix", className: "text-destructive" },
    { status: "warn", title: "Worth a look", className: "text-ember-text" },
    { status: "manual", title: "You check this", className: "text-muted-foreground" },
    { status: "pass", title: "Passing", className: "text-muted-foreground" },
  ];
  const fails = checks.filter((c) => c.status === "fail").length;
  return (
    <Panel title="Checklist" description={fails ? `${fails} thing${fails === 1 ? "" : "s"} to fix. Checked automatically against the published build.` : "Nothing blocking. Checked automatically against the published build."}>
      {groups.map((g) => {
        const items = checks.filter((c) => c.status === g.status);
        if (!items.length) return null;
        return (
          <div key={g.status} className="mt-1">
            <p className={cn("label-pixel mt-2", g.className)}>{g.title}</p>
            <ul className="divide-y divide-hairline">
              {items.map((c) => (
                <li key={c.id} className="flex items-start gap-2.5 py-2">
                  {CHECK_ICON[c.status]}
                  <div className="min-w-0 flex-1">
                    <p className={cn("text-sm", c.status === "pass" && "text-muted-foreground")}>{c.label}</p>
                    {c.detail && <p className="text-[13px] break-words text-muted-foreground">{c.detail}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </Panel>
  );
}

function SettingField({
  state,
  act,
  pending,
  field,
  label,
  hint,
  placeholder,
  inputMode,
}: {
  state: PortalsState;
  act: Act;
  pending: boolean;
  field: "discordClientId" | "telegramBot";
  label: string;
  hint: string;
  placeholder: string;
  inputMode?: "numeric";
}) {
  const [value, setValue] = useState(state.settings[field] ?? "");
  const id = `portal-${field}`;
  return (
    <Panel>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => savePortalSettingsAction(state.gameId, { [field]: value }), (s) => s, "Saved");
        }}
      >
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <p className="text-[13px] text-muted-foreground">{hint}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input id={id} value={value} placeholder={placeholder} inputMode={inputMode} maxLength={64} onChange={(e) => setValue(e.target.value)} className="font-mono" />
          <Button type="submit" variant="outline" disabled={pending || value === (state.settings[field] ?? "")}>
            Save
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function ItchPanel({ state, act, pending }: { state: PortalsState; act: Act; pending: boolean }) {
  const connection = state.connections.find((c) => c.kind === "itch");
  const [key, setKey] = useState("");
  const [games, setGames] = useState<ItchGame[] | null>(null);
  const [target, setTarget] = useState(state.settings.itchTarget ?? "");
  const [channel, setChannel] = useState(state.settings.itchChannel ?? "html5");
  const releases = state.releases.filter((r) => r.portal === "itch");
  const card = state.cards.find((c) => c.id === "itch")!;
  const canUpload = state.capabilities.itchUpload && connection && state.settings.itchTarget && card.blocking === 0 && card.status !== "uploading";

  const [loadingGames, startLoadingGames] = useTransition();
  const loadGames = () =>
    startLoadingGames(async () => {
      const result = await listItchGamesAction(state.gameId);
      if (result.ok) setGames(result.data);
      else toast.add({ type: "error", title: "Couldn't load your games", description: result.error });
    });

  return (
    <Panel title="itch.io account" description={state.capabilities.itchUpload ? "Upload builds straight to your game page with butler, itch.io's uploader." : "Direct upload isn't set up on this server yet. Download the zip and upload it on itch.io."}>
      {connection ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-sm">
              <Link2 className="size-4 text-success" aria-hidden /> Connected as <strong className="font-medium">{connection.label}</strong>
            </p>
            <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={pending} onClick={() => void act(() => disconnectItchAction(state.gameId), (s) => s, "Disconnected")}>
              <Unlink data-icon="inline-start" /> Disconnect
            </Button>
          </div>
          <form
            className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              void act(() => savePortalSettingsAction(state.gameId, { itchTarget: target, itchChannel: channel }), (s) => s, "Saved");
            }}
          >
            <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
              <label htmlFor="itch-target" className="text-sm font-medium">
                Game page
              </label>
              {games && games.some((g) => g.target) ? (
                <NativeSelect id="itch-target" value={target} onChange={(e) => setTarget(e.target.value)}>
                  <NativeSelectOption value="">Choose a game</NativeSelectOption>
                  {games
                    .filter((g) => g.target)
                    .map((g) => (
                      <NativeSelectOption key={g.id} value={g.target!}>
                        {g.title} ({g.target})
                      </NativeSelectOption>
                    ))}
                </NativeSelect>
              ) : (
                <div className="flex gap-2">
                  <Input id="itch-target" value={target} placeholder="you/your-game" onChange={(e) => setTarget(e.target.value)} className="font-mono" />
                  <Button type="button" variant="outline" disabled={loadingGames} onClick={loadGames}>
                    {loadingGames ? "Loading" : "My games"}
                  </Button>
                </div>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="itch-channel" className="text-sm font-medium">
                Channel
              </label>
              <Input id="itch-channel" value={channel} onChange={(e) => setChannel(e.target.value)} className="font-mono" />
            </div>
            <Button type="submit" variant="outline" disabled={pending}>
              Save
            </Button>
          </form>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={!canUpload || pending} onClick={() => void act(() => uploadToItchAction(state.gameId), (s) => s, "Upload started")}>
              <Upload data-icon="inline-start" /> {card.status === "uploading" ? "Uploading" : "Upload to itch.io"}
            </Button>
            {state.published && <span className="text-[13px] text-muted-foreground">Sends version {state.published.version} as v{state.published.version}.</span>}
          </div>
        </div>
      ) : (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void act(
              () => connectItchAction(state.gameId, key),
              (d) => {
                setKey("");
                setGames(d.games);
                return d.state;
              },
              "itch.io connected",
            );
          }}
        >
          <label htmlFor="itch-key" className="text-sm font-medium">
            API key
          </label>
          <p className="text-[13px] text-muted-foreground">
            itch.io, Settings, API keys, Generate new API key. It&apos;s stored encrypted and never shown again.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input id="itch-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} className="font-mono" />
            <Button type="submit" variant="outline" disabled={pending || key.trim().length < 20}>
              Connect
            </Button>
          </div>
        </form>
      )}
      {releases.length > 0 && (
        <ul className="mt-4 divide-y divide-hairline border-t border-hairline">
          {releases.slice(0, 4).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[13px]">
              <span className="min-w-0 font-mono break-all">
                v{r.version} to {r.target}
              </span>
              <span className={cn(r.status === "failed" ? "text-destructive" : r.status === "uploaded" ? "text-success" : "text-muted-foreground")}>
                {r.status === "uploading" ? "Uploading" : r.status === "uploaded" ? `Uploaded ${timeAgo(r.finishedAt ?? r.createdAt)}` : (r.error ?? "Failed")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function OnlineFeatures({ state, act, pending }: { state: PortalsState; act: Act; pending: boolean }) {
  const { origins, presets } = state.online;
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = (next: string[], success: string) => act(() => saveAllowedOriginsAction(state.gameId, next), (data) => data, success);
  const presetOn = (preset: OriginPreset) => preset.origins.length > 0 && preset.origins.every((o) => origins.includes(o));
  const add = async () => {
    const check = normalizeAllowedOrigin(draft);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setError(null);
    if (origins.includes(check.origin)) {
      setDraft("");
      return;
    }
    if (await save([...origins, check.origin], `${check.origin} can use online features`)) setDraft("");
  };
  const custom = origins.filter((o) => !presets.some((p) => p.origins.includes(o)));

  return (
    <Panel
      title="Online features on other sites"
      description="Leaderboards, cloud saves and achievements talk to GameSmith from the site your game runs on. Allow each site here. Anywhere else, the game keeps them on the player's device."
    >
      <ul className="flex flex-col divide-y divide-hairline" aria-label="Portal sites">
        {presets.map((preset) => {
          const on = presetOn(preset);
          return (
            <li key={preset.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
              <div className="min-w-0 flex-1 basis-60">
                <p className="text-sm font-medium">{preset.label}</p>
                {preset.origins.length > 0 && <p className="font-mono text-[12px] break-all text-muted-foreground">{preset.origins.join(", ")}</p>}
                <p className="text-[13px] text-muted-foreground">{preset.note}</p>
              </div>
              {preset.kind === "blocked" ? (
                <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
                  <Ban className="size-3.5" aria-hidden /> Device only
                </span>
              ) : preset.kind === "own-host" ? (
                <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
                  <Globe className="size-3.5" aria-hidden /> Add your address below
                </span>
              ) : (
                <Button
                  variant={on ? "outline" : "default"}
                  size="sm"
                  disabled={pending || preset.origins.length === 0}
                  aria-pressed={on}
                  aria-label={`${on ? "Stop allowing" : "Allow"} ${preset.label}`}
                  onClick={() =>
                    void save(
                      on ? origins.filter((o) => !preset.origins.includes(o)) : [...origins, ...preset.origins.filter((o) => !origins.includes(o))],
                      on ? `${preset.label} turned off` : `${preset.label} can use online features`,
                    )
                  }
                >
                  {on ? (
                    <>
                      <Check data-icon="inline-start" /> Allowed
                    </>
                  ) : (
                    "Allow"
                  )}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <form
        className="mt-4 flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <label htmlFor="origin-new" className="text-sm font-medium">
          Your own site
        </label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="origin-new"
            value={draft}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://games.example.com"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "origin-new-error" : "origin-new-hint"}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            className="min-w-0 flex-1 basis-56 font-mono text-[13px]"
          />
          <Button type="submit" variant="outline" disabled={pending || !draft.trim()}>
            <Plus data-icon="inline-start" /> Allow site
          </Button>
        </div>
        {error ? (
          <p id="origin-new-error" role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        ) : (
          <p id="origin-new-hint" className="text-[13px] text-muted-foreground">
            The exact https:// address the game is served from, like your PWA host or Telegram Mini App host. No wildcards.
          </p>
        )}
      </form>
      {custom.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Your allowed sites">
          {custom.map((origin) => (
            <li key={origin} className="inline-flex max-w-full items-center gap-1 rounded-sm border border-border py-0.5 pr-0.5 pl-2 font-mono text-[12px]">
              <span className="truncate">{origin}</span>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={pending}
                aria-label={`Remove ${origin}`}
                onClick={() => void save(origins.filter((o) => o !== origin), `${origin} removed`)}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

