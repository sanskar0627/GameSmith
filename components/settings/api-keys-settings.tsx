"use client";

import { type ReactNode, useId, useState, useTransition } from "react";
import Link from "next/link";
import { ExternalLink, Lock, Plus, RefreshCw, ShieldCheck, X } from "lucide-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { isUsableKey, type ProviderKeySummary } from "@/lib/ai/keys";
import { PROVIDER_INFO, type ProviderId } from "@/lib/ai/models";
import { timeAgo } from "@/lib/format";
import {
  addCustomModelAction,
  removeCustomModelAction,
  removeKeyAction,
  reverifyKeyAction,
  saveKeyAction,
  setKeyEnabledAction,
  type CustomModelSummary,
} from "@/lib/server/keys-actions";
import { cn } from "@/lib/utils";
import { SectionHeading, SettingsIntro, StatusChip, type StatusTone } from "./settings-ui";

export type ProviderRow = {
  provider: ProviderId;
  key: ProviderKeySummary | null;
  platform: boolean;
  lastUsedAt?: string | null;
};

const BLURB: Partial<Record<ProviderId, string>> = {
  anthropic: "Claude models for building and editing games.",
  openai: "GPT models for building and editing games.",
  openrouter: "Hundreds of models behind one key, plus your own picks.",
  fal: "Textures, sprites and sounds for your games.",
};

export function ApiKeysSettings({ rows, customModels }: { rows: ProviderRow[]; customModels: CustomModelSummary[] }) {
  const [live, setLive] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(rows.map((r) => [r.provider, isUsableKey(r.key ?? undefined)])),
  );
  const report = (provider: ProviderId, key: ProviderKeySummary | null) =>
    setLive((s) => ({ ...s, [provider]: isUsableKey(key ?? undefined) }));
  const chat = rows.filter((r) => PROVIDER_INFO[r.provider].role === "chat");
  const assets = rows.filter((r) => PROVIDER_INFO[r.provider].role === "assets");
  const connected = rows.filter((r) => live[r.provider]).length;

  return (
    <div className="flex flex-col gap-10">
      <SettingsIntro
        eyebrow="Bring your own key"
        title="API keys"
        description={
          <>
            Runs on your own key bill your provider directly and use no sparks. Without a key, models run on sparks from
            your{" "}
            <Link href="/settings/billing" className="font-medium text-foreground underline-offset-4 hover:underline">
              plan
            </Link>
            .
          </>
        }
        aside={
          <div className="flex flex-col gap-2 @2xl:items-end">
            <p className="text-ui text-muted-foreground">
              <span className="font-display text-display-sm text-foreground tabular-nums">{connected}</span>
              <span className="ml-1">of {rows.length} connected</span>
            </p>
            <div aria-hidden className="flex gap-1">
              {rows.map((r) => (
                <span
                  key={r.provider}
                  className={cn("h-1.5 w-6 rounded-[1px]", live[r.provider] ? "bg-success" : "bg-muted")}
                />
              ))}
            </div>
          </div>
        }
      >
        <p className="flex items-start gap-2 px-5 py-3 text-caption text-muted-foreground sm:px-6">
          <ShieldCheck className="mt-px size-3.5 shrink-0" />
          Keys are checked with the provider, then encrypted before they are stored. They are only used on our servers
          and never shown again, only their last 4 characters.
        </p>
      </SettingsIntro>

      <section>
        <SectionHeading title="Model providers" description="The agent that builds your games runs on these." />
        <div className="flex flex-col gap-3">
          {chat.map((row) => (
            <ProviderKeyCard
              key={row.provider}
              row={row}
              onChange={(k) => report(row.provider, k)}
              extra={row.provider === "openrouter" ? <CustomModels initial={customModels} /> : undefined}
            />
          ))}
        </div>
      </section>

      <section>
        <SectionHeading title="Game assets" description="Textures, sprites and sounds the agent generates for your games." />
        <div className="flex flex-col gap-3">
          {assets.map((row) => (
            <ProviderKeyCard key={row.provider} row={row} onChange={(k) => report(row.provider, k)} />
          ))}
        </div>
      </section>
    </div>
  );
}

function keyStatus(key: ProviderKeySummary | null): { label: string; tone: StatusTone } {
  if (!key) return { label: "Not set", tone: "idle" };
  if (key.needsReentry) return { label: "Re-enter key", tone: "bad" };
  if (key.status === "invalid") return { label: "Invalid", tone: "bad" };
  if (!key.enabled) return { label: "Paused", tone: "idle" };
  if (key.status === "unverified") return { label: "Unverified", tone: "warn" };
  return { label: "Connected", tone: "ok" };
}

function keyNote(key: ProviderKeySummary): string | null {
  if (key.needsReentry) return "This key can no longer be read. Paste it again to keep using it.";
  if (key.status === "invalid") return "The provider rejected this key, so runs don't use it. Replace it with a working key.";
  if (key.status === "unverified") return "We couldn't reach the provider to check this key yet. It is used as is.";
  return null;
}

function verifiedText(key: ProviderKeySummary) {
  if (key.status !== "valid") return "Not verified";
  if (!key.verifiedAt || Date.now() - Date.parse(key.verifiedAt) < 60_000) return "Just now";
  return timeAgo(key.verifiedAt);
}

function Monogram({ label, active }: { label: string; active: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-md border font-pixel text-base uppercase transition-colors",
        active ? "border-foreground/15 bg-foreground text-background" : "border-border bg-muted text-muted-foreground",
      )}
    >
      {label.slice(0, 2)}
    </span>
  );
}

function ProviderKeyCard({
  row,
  extra,
  onChange,
}: {
  row: ProviderRow;
  extra?: ReactNode;
  onChange: (key: ProviderKeySummary | null) => void;
}) {
  const info = PROVIDER_INFO[row.provider];
  const [key, setKeyState] = useState(row.key);
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pending, startTransition] = useTransition();
  const titleId = useId();

  const setKey = (next: ProviderKeySummary | null) => {
    setKeyState(next);
    onChange(next);
  };

  const fallback =
    info.role === "assets"
      ? row.platform
        ? "Without a key, assets are paid with sparks."
        : "Add a key to generate assets."
      : row.platform
        ? "Without a key, its models run on sparks."
        : "Its models need your key.";

  const toggle = (enabled: boolean) => {
    if (!key) return;
    const previous = key;
    setKey({ ...key, enabled });
    startTransition(async () => {
      const result = await setKeyEnabledAction(row.provider, enabled);
      if (result.ok) setKey(result.data);
      else {
        setKey(previous);
        toast.add({ type: "error", title: "Couldn’t update the key", description: result.error });
      }
    });
  };

  const recheck = () => {
    startTransition(async () => {
      const result = await reverifyKeyAction(row.provider);
      if (!result.ok) {
        toast.add({ type: "error", title: "Couldn’t check the key", description: result.error });
        return;
      }
      setKey(result.data);
      toast.add(
        result.data.status === "valid"
          ? { title: `${info.label} accepted the key` }
          : result.data.status === "invalid"
            ? { type: "error", title: `${info.label} rejected the key`, description: "Replace it with a working key." }
            : { title: `Couldn't reach ${info.label}`, description: "The key is unchanged. Try again later." },
      );
    });
  };

  const remove = () => {
    startTransition(async () => {
      const result = await removeKeyAction(row.provider);
      setConfirmRemove(false);
      if (result.ok) {
        setKey(null);
        toast.add({ title: `${info.label} key removed` });
      } else toast.add({ type: "error", title: "Couldn’t remove the key", description: result.error });
    });
  };

  const status = keyStatus(key);
  const note = key ? keyNote(key) : null;

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "overflow-hidden rounded-xl border bg-card transition-colors",
        status.tone === "bad" ? "border-destructive/40" : "border-border",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:p-5">
        <Monogram label={info.label} active={status.tone === "ok"} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={titleId} className="text-sm font-medium">
              {info.label}
            </h3>
            <StatusChip tone={status.tone}>{status.label}</StatusChip>
          </div>
          <p className="mt-0.5 text-ui text-muted-foreground">
            {key ? BLURB[row.provider] ?? fallback : `${BLURB[row.provider] ?? ""} ${fallback}`.trim()}
          </p>
        </div>
        {!editing && (
          <div className="flex items-center gap-1.5">
            {key ? (
              <>
                {key.status !== "valid" && !key.needsReentry && (
                  <Button variant="ghost" size="sm" onClick={recheck} disabled={pending} aria-label={`Check the ${info.label} key again`}>
                    <RefreshCw data-icon="inline-start" className={cn(pending && "animate-spin")} /> Check again
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setEditing(true)} disabled={pending}>
                  Replace
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => setConfirmRemove(true)}
                  disabled={pending}
                >
                  Remove
                </Button>
              </>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                <Plus data-icon="inline-start" /> Add key
              </Button>
            )}
          </div>
        )}
      </div>

      {key && (
        <dl className="grid grid-cols-1 border-t border-hairline text-ui sm:grid-cols-3 sm:divide-x sm:divide-hairline">
          <Meta label="Key">
            <span className="font-mono text-foreground" aria-label={`Key ending in ${key.last4}`}>
              ••••&thinsp;••••&thinsp;{key.last4}
            </span>
          </Meta>
          <Meta label="Verified">
            <span suppressHydrationWarning>{verifiedText(key)}</span>
          </Meta>
          <Meta label="Last used">
            <span suppressHydrationWarning>{row.lastUsedAt ? timeAgo(row.lastUsedAt) : "Not used yet"}</span>
          </Meta>
        </dl>
      )}

      {note && !editing && (
        <p
          role="status"
          className={cn(
            "flex items-start gap-2 border-t border-hairline px-4 py-3 text-ui sm:px-5",
            status.tone === "bad" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          <Lock className="mt-0.5 size-3.5 shrink-0" />
          {note}
        </p>
      )}

      {key && !editing && (
        <label className="flex cursor-pointer items-center justify-between gap-4 border-t border-hairline px-4 py-3 text-ui sm:px-5">
          <span>
            <span className="block font-medium">Use for my games</span>
            <span className="block text-muted-foreground">
              {key.enabled ? "Runs on this provider use your key." : `Off: ${fallback.charAt(0).toLowerCase()}${fallback.slice(1)}`}
            </span>
          </span>
          <Switch checked={key.enabled} onCheckedChange={toggle} disabled={pending} aria-label={`Use my ${info.label} key`} />
        </label>
      )}

      {extra && <div className="border-t border-hairline">{extra}</div>}

      {editing && (
        <KeyForm
          provider={row.provider}
          replacing={!!key}
          onCancel={() => setEditing(false)}
          onSaved={(saved) => {
            setKey(saved);
            setEditing(false);
            toast.add(
              saved.status === "valid"
                ? { title: `${info.label} key saved`, description: "Verified with the provider." }
                : {
                    title: `${info.label} key saved`,
                    description: `We couldn't reach ${info.label} to check it. It will be used as is.`,
                  },
            );
          }}
        />
      )}

      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove your {info.label} key?</AlertDialogTitle>
            <AlertDialogDescription>
              It is deleted from GameSmith. {fallback} The key itself stays active at {info.label}; revoke it there if
              you no longer need it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={remove} disabled={pending}>
              Remove key
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5 sm:block sm:px-5 sm:py-3">
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="sm:mt-0.5">{children}</dd>
    </div>
  );
}

function KeyForm({
  provider,
  replacing,
  onCancel,
  onSaved,
}: {
  provider: ProviderId;
  replacing: boolean;
  onCancel: () => void;
  onSaved: (key: ProviderKeySummary) => void;
}) {
  const info = PROVIDER_INFO[provider];
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const inputId = useId();
  const errorId = useId();

  return (
    <form
      className="flex flex-col gap-2 border-t border-hairline bg-muted/30 p-4 sm:p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!value.trim() || pending) return;
        setError(null);
        startTransition(async () => {
          const result = await saveKeyAction(provider, value);
          if (result.ok) {
            setValue("");
            onSaved(result.data);
          } else setError(result.error);
        });
      }}
    >
      <label htmlFor={inputId} className="text-ui font-medium">
        {replacing ? `New ${info.label} API key` : `${info.label} API key`}
      </label>
      <Input
        id={inputId}
        type="password"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        data-1p-ignore
        data-lpignore="true"
        autoFocus
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        placeholder={info.keyPrefixes?.[0] ? `${info.keyPrefixes[0]}…` : "Paste your key"}
        className="h-10 bg-background font-mono"
      />
      {error && (
        <p id={errorId} role="alert" className="text-ui text-destructive">
          {error}
        </p>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Button type="submit" variant="ember" size="sm" disabled={!value.trim() || pending}>
          {pending ? "Checking…" : "Save and verify"}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <a
          href={info.keysUrl}
          target="_blank"
          rel="noreferrer"
          className="ml-auto inline-flex items-center gap-1 text-ui text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          Get a key from {info.label} <ExternalLink className="size-3" />
        </a>
      </div>
    </form>
  );
}

const perMillion = (micro: number) => `$${(micro / 1_000_000).toFixed(micro < 100_000 ? 3 : 2)}`;

function CustomModels({ initial }: { initial: CustomModelSummary[] }) {
  const [models, setModels] = useState(initial);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const inputId = useId();
  const errorId = useId();

  const add = () => {
    if (!value.trim() || pending) return;
    setError(null);
    startTransition(async () => {
      const result = await addCustomModelAction(value);
      if (result.ok) {
        setModels((m) => [...m, result.data]);
        setValue("");
        toast.add({ title: `${result.data.label} added`, description: "Pick it from the model menu in any game." });
      } else setError(result.error);
    });
  };

  const remove = (apiId: string) => {
    startTransition(async () => {
      const result = await removeCustomModelAction(apiId);
      if (result.ok) setModels((m) => m.filter((x) => x.apiId !== apiId));
      else toast.add({ type: "error", title: "Couldn’t remove the model", description: result.error });
    });
  };

  return (
    <div className="p-4 sm:px-5 sm:pl-[4.75rem]">
      <p className="text-ui font-medium">Custom models</p>
      <p className="mt-0.5 text-ui text-muted-foreground">
        Add any model from openrouter.ai/models by its id. It runs on your OpenRouter key at OpenRouter&rsquo;s price.
      </p>
      {models.length > 0 && (
        <ul className="mt-3 flex flex-col divide-y divide-hairline border-y border-hairline">
          {models.map((m) => (
            <li key={m.apiId} className="flex items-center gap-3 py-2 text-ui">
              <span className="min-w-0 flex-1">
                <span className="block truncate">{m.label}</span>
                <span className="block truncate font-mono text-caption text-muted-foreground">{m.apiId}</span>
              </span>
              <span className="shrink-0 text-right text-caption text-muted-foreground tabular-nums">
                {perMillion(m.inputPrice)} in · {perMillion(m.outputPrice)} out
                <span className="block">per million tokens</span>
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => remove(m.apiId)}
                disabled={pending}
                aria-label={`Remove ${m.label}`}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="mt-3 flex flex-wrap items-start gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          OpenRouter model id
        </label>
        <Input
          id={inputId}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="vendor/model-name"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="h-9 min-w-0 flex-1 font-mono text-ui"
        />
        <Button type="submit" variant="outline" size="sm" className="h-9" disabled={!value.trim() || pending}>
          <Plus data-icon="inline-start" /> {pending ? "Checking…" : "Add model"}
        </Button>
        {error && (
          <p id={errorId} role="alert" className="basis-full text-ui text-destructive">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}
