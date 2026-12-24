"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ChevronDown, Eye, RotateCcw, Save, TriangleAlert } from "lucide-react";
import { PixelLoader } from "@/components/brand/pixel-loader";
import { Spark } from "@/components/brand/spark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { toast } from "@/components/ui/toast";
import { timeAgo } from "@/lib/format";
import {
  decodeText,
  FilesApiError,
  listVersions,
  readVersionFile,
  restoreVersion,
  saveVersion,
  versionDetail,
  type FileDiff,
  type VersionDetail,
} from "@/lib/games/files-api";
import type { GameVersion } from "@/lib/games/types";
import { cn } from "@/lib/utils";

/**
 * Version history. Every build is a version. Restoring never rewrites
 * history: it brings the old files back as a NEW version (and keeps any
 * unsaved edits as their own version first). Each version can be opened to
 * see what changed and read its files. The review route (/g/demo) restores
 * locally.
 */
export function VersionHistory({
  open,
  onOpenChange,
  title,
  versions: initial,
  gameId,
  busy = false,
  onRestored,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  versions: GameVersion[];
  /** A saved game (omit for the review fixtures). */
  gameId?: string;
  /** The agent is working: restoring and saving wait until it's done. */
  busy?: boolean;
  /** A version was restored; the sandbox restarted with its files. */
  onRestored?: (version: GameVersion) => void;
}) {
  const [versions, setVersions] = useState(initial);
  const [confirming, setConfirming] = useState<number | null>(null);
  const [restoring, setRestoring] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [viewing, setViewing] = useState<{ version: number; path: string } | null>(null);
  const current = versions[0]?.version;
  const live = Boolean(gameId);

  // The agent may have saved versions since the page loaded.
  useEffect(() => {
    if (!open || !gameId) return;
    let cancelled = false;
    listVersions(gameId).then(
      (list) => !cancelled && setVersions(list),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [open, gameId]);

  const added = (list: GameVersion[]) => setVersions((vs) => [...list, ...vs.filter((v) => !list.some((n) => n.version === v.version))]);

  const restore = async (v: GameVersion) => {
    setConfirming(null);
    if (!gameId) {
      const next: GameVersion = {
        ...v,
        version: (current ?? 0) + 1,
        label: `Restored v${v.version}`,
        prompt: `Restore v${v.version}: ${v.label}`,
        createdAt: new Date().toISOString(),
      };
      added([next]);
      toast.add({ title: `Restored v${v.version}`, description: `Saved as v${next.version}. Nothing was deleted.` });
      return;
    }
    setRestoring(v.version);
    try {
      const result = await restoreVersion(gameId, v.version);
      added(result.kept ? [result.version, result.kept] : [result.version]);
      toast.add({
        title: `Restored v${v.version}`,
        description: result.kept
          ? `Your unsaved edits are kept as v${result.kept.version}. The restore is v${result.version.version}.`
          : `Saved as v${result.version.version}. Nothing was deleted.`,
      });
      onRestored?.(result.version);
    } catch (error) {
      toast.add({ type: "error", title: "Couldn’t restore", description: messageOf(error) });
    } finally {
      setRestoring(null);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b border-hairline px-5 pt-5 pb-4">
          <span className="label-pixel text-ember-text">Version history</span>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            Every build is saved. Restoring creates a new version, so nothing is
            lost.
          </SheetDescription>
          {gameId && <SaveVersionForm gameId={gameId} busy={busy} onSaved={(v) => added([v])} />}
        </SheetHeader>

        {viewing && gameId ? (
          <FileViewer gameId={gameId} version={viewing.version} path={viewing.path} onBack={() => setViewing(null)} />
        ) : (
          <>
            {versions.length === 0 && (
              <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
                <Spark size={21} className="text-muted-foreground" />
                <p className="mt-4 font-display text-display-sm">No versions yet.</p>
                <p className="mt-1 max-w-xs text-sm text-muted-foreground">
                  Each time the game builds, a version is saved here.
                </p>
              </div>
            )}
            <ol className="flex-1 overflow-y-auto px-5 py-4">
              {versions.map((v, i) => {
                const isCurrent = v.version === current;
                return (
                  <li key={`${v.version}-${v.createdAt}`} className="relative flex gap-3.5 pb-5 last:pb-0">
                    {/* Timeline rail */}
                    {i < versions.length - 1 && (
                      <span aria-hidden className="absolute top-6 bottom-0 left-[11px] w-px bg-border" />
                    )}
                    <span
                      className={cn(
                        "relative z-10 grid size-6 shrink-0 place-items-center rounded-sm border",
                        isCurrent ? "border-ember/50 bg-ember-soft" : "border-border bg-background",
                      )}
                    >
                      {v.status === "error" ? (
                        <TriangleAlert className="size-3 text-destructive" />
                      ) : (
                        <Spark size={7} className={isCurrent ? "" : "text-muted-foreground"} />
                      )}
                    </span>
                    <div className="min-w-0 flex-1 pt-0.5">
                      <div className="flex items-center gap-2">
                        <span className="label-pixel text-ember-text">v{v.version}</span>
                        <span className="truncate text-sm font-medium">{v.label}</span>
                        {isCurrent && (
                          <span className="label-pixel ml-auto rounded-sm border border-border px-1 py-0.5 text-muted-foreground">
                            Current
                          </span>
                        )}
                      </div>
                      {v.prompt && (
                        <p className="mt-1 line-clamp-2 text-[13px] text-muted-foreground italic">&ldquo;{v.prompt}&rdquo;</p>
                      )}
                      <p className="mt-1.5 text-[12px] text-muted-foreground">
                        {v.filesChanged} {v.filesChanged === 1 ? "file" : "files"} changed ·{" "}
                        <time dateTime={v.createdAt} suppressHydrationWarning>
                          {timeAgo(v.createdAt)}
                        </time>
                        {v.status === "error" && <span className="text-destructive"> · crashed</span>}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        {!isCurrent &&
                          v.restorable &&
                          (confirming === v.version ? (
                            <>
                              <Button size="xs" onClick={() => void restore(v)}>
                                Restore as v{(current ?? 0) + 1}
                              </Button>
                              <Button size="xs" variant="ghost" onClick={() => setConfirming(null)}>
                                Cancel
                              </Button>
                            </>
                          ) : (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy || restoring !== null}
                              title={busy ? "Wait for Smith to finish first" : undefined}
                              onClick={() => setConfirming(v.version)}
                            >
                              {restoring === v.version ? (
                                <>
                                  <PixelLoader size="sm" label="Restoring" /> Restoring…
                                </>
                              ) : (
                                <>
                                  <RotateCcw data-icon="inline-start" /> Restore
                                </>
                              )}
                            </Button>
                          ))}
                        {live && v.restorable && (
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-expanded={expanded === v.version}
                            className="text-muted-foreground"
                            onClick={() => setExpanded((e) => (e === v.version ? null : v.version))}
                          >
                            <ChevronDown
                              data-icon="inline-start"
                              className={cn("transition-transform", expanded === v.version && "rotate-180")}
                            />
                            Changes
                          </Button>
                        )}
                      </div>
                      {expanded === v.version && gameId && (
                        <VersionChanges
                          gameId={gameId}
                          version={v.version}
                          onView={(path) => setViewing({ version: v.version, path })}
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function messageOf(error: unknown): string {
  return error instanceof FilesApiError ? error.message : "Something went wrong. Try again.";
}

function SaveVersionForm({ gameId, busy, onSaved }: { gameId: string; busy: boolean; onSaved: (v: GameVersion) => void }) {
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const version = await saveVersion(gameId, label);
      onSaved(version);
      setLabel("");
      toast.add({ title: `Saved v${version.version}`, description: "You can come back to these files any time." });
    } catch (error) {
      toast.add({ type: "error", title: "Couldn’t save a version", description: messageOf(error) });
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} className="mt-3 flex gap-2">
      <Input
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        maxLength={60}
        placeholder="Name this version (optional)"
        aria-label="Version name"
        className="h-8 text-[13px]"
      />
      <Button type="submit" size="sm" variant="outline" disabled={saving || busy} className="h-8 shrink-0">
        {saving ? <PixelLoader size="sm" label="Saving" /> : <Save data-icon="inline-start" />}
        Save version
      </Button>
    </form>
  );
}

const STATUS_STYLE: Record<FileDiff["status"], string> = {
  added: "text-ember-text",
  changed: "text-foreground",
  removed: "text-destructive line-through",
};
const STATUS_MARK: Record<FileDiff["status"], string> = { added: "+", changed: "~", removed: "−" };

/** What changed in a version, and its files (each opens read-only). */
function VersionChanges({ gameId, version, onView }: { gameId: string; version: number; onView: (path: string) => void }) {
  const [detail, setDetail] = useState<VersionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    versionDetail(gameId, version).then(
      (d) => !cancelled && setDetail(d),
      (e: unknown) => !cancelled && setError(messageOf(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [gameId, version]);

  if (error) return <p className="mt-2 text-[12px] text-destructive">{error}</p>;
  if (!detail) {
    return (
      <div className="mt-2 flex items-center gap-2 text-[12px] text-muted-foreground">
        <PixelLoader size="sm" label="Loading" /> Loading changes…
      </div>
    );
  }
  const changes = detail.diff?.files ?? [];
  return (
    <div className="mt-2 rounded-md border border-border bg-muted/30 p-2.5">
      {detail.diff ? (
        <p className="label-pixel text-muted-foreground">
          Since v{detail.comparedTo}: {detail.diff.changed} changed · {detail.diff.added} added · {detail.diff.removed} removed
        </p>
      ) : (
        <p className="label-pixel text-muted-foreground">First saved version</p>
      )}
      {changes.length > 0 && (
        <ul className="mt-1.5 flex flex-col">
          {changes.map((f) => (
            <li key={f.path}>
              <button
                type="button"
                disabled={f.status === "removed"}
                onClick={() => onView(f.path)}
                className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left font-mono text-[12px] hover:bg-muted disabled:hover:bg-transparent"
              >
                <span aria-hidden className={cn("w-3 shrink-0", STATUS_STYLE[f.status])}>
                  {STATUS_MARK[f.status]}
                </span>
                <span className={cn("min-w-0 truncate", STATUS_STYLE[f.status])}>{f.path}</span>
                <span className="sr-only">{f.status}</span>
                {(f.added > 0 || f.removed > 0) && (
                  <span className="ml-auto shrink-0 text-muted-foreground">
                    +{f.added} −{f.removed}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={() => setShowAll((s) => !s)}
        className="mt-2 inline-flex items-center gap-1 text-[12px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        <Eye className="size-3" /> {showAll ? "Hide files" : `All ${detail.files.length} files`}
      </button>
      {showAll && (
        <ul className="mt-1 flex max-h-48 flex-col overflow-y-auto">
          {detail.files.map((f) => (
            <li key={f.path}>
              <button
                type="button"
                onClick={() => onView(f.path)}
                className="w-full truncate rounded px-1 py-0.5 text-left font-mono text-[12px] text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {f.path}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FileViewer({ gameId, version, path, onBack }: { gameId: string; version: number; path: string; onBack: () => void }) {
  const [state, setState] = useState<{ text: string | null } | { error: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    readVersionFile(gameId, version, path).then(
      (bytes) => !cancelled && setState({ text: decodeText(bytes) }),
      (e: unknown) => !cancelled && setState({ error: messageOf(e) }),
    );
    return () => {
      cancelled = true;
    };
  }, [gameId, version, path]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-hairline px-3">
        <Button variant="ghost" size="icon-sm" aria-label="Back to versions" onClick={onBack} className="text-muted-foreground">
          <ArrowLeft />
        </Button>
        <span className="label-pixel text-ember-text">v{version}</span>
        <span className="truncate font-mono text-[12.5px]">{path}</span>
        <span className="label-pixel ml-auto text-muted-foreground">Read only</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-card">
        {!state && (
          <div className="grid h-full place-items-center">
            <PixelLoader label="Opening file" />
          </div>
        )}
        {state && "error" in state && <p className="p-4 text-sm text-destructive">{state.error}</p>}
        {state && "text" in state && (
          <pre className="p-4 font-mono text-[12.5px] leading-relaxed whitespace-pre">
            {state.text ?? "Not a text file. Images and sounds can’t be shown here."}
          </pre>
        )}
      </div>
    </div>
  );
}
