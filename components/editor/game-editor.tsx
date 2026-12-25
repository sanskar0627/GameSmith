"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  ExternalLink,
  FileCode2,
  FileJson,
  FileText,
  MoreHorizontal,
  Plus,
  RotateCw,
  Save,
  TriangleAlert,
} from "lucide-react";
import { PixelLoader } from "@/components/brand/pixel-loader";
import { Spark } from "@/components/brand/spark";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSandboxPreview, type SandboxPreview } from "@/components/workspace/use-sandbox-preview";
import { useIsMobile, useMediaQuery } from "@/hooks/use-mobile";
import { useSidebar } from "@/components/ui/sidebar";
import {
  activeRunId,
  decodeText,
  deleteFile,
  FilesApiError,
  listFiles,
  MAX_FILE_BYTES,
  readFile,
  renameFile,
  writeFile,
  type FileEntry,
} from "@/lib/games/files-api";
import type { RunEvent } from "@/lib/workspace/events";
import { cn } from "@/lib/utils";
import { DeleteFileDialog, PathDialog } from "./editor-dialogs";
import { useEditorSession } from "./editor-session";

const CodeEditor = dynamic(() => import("./code-editor").then((m) => m.CodeEditor), {
  ssr: false,
  loading: () => <div className="h-full w-full bg-background" aria-hidden />,
});

type Doc =
  | { status: "loading" }
  | { status: "binary" }
  | { status: "error"; message: string }
  | { status: "ready"; content: string; saved: string };

type Conflict = { kind: "changed"; remote: string } | { kind: "deleted" };

type DialogState = { kind: "create" } | { kind: "rename"; path: string } | { kind: "delete"; path: string } | null;

const AUTOSAVE_MS = 700;
const LOCKED_RETRY_MS = 3000;
const LOCKED_RETRIES = 5;
const RUN_POLL_MS = 4000;
const LOCKED = new Set(["package.json"]);
const WRITE_TOOLS = new Set(["write_file", "replace_text", "delete_file"]);

const isDirty = (doc: Doc | undefined) => doc?.status === "ready" && doc.content !== doc.saved;

function messageOf(error: unknown): string {
  return error instanceof FilesApiError ? error.message : "Something went wrong. Try again.";
}

function sortFiles(files: FileEntry[]): FileEntry[] {
  return [...files].sort((a, b) => {
    const da = a.path.includes("/") ? 0 : 1;
    const db = b.path.includes("/") ? 0 : 1;
    return da - db || a.path.localeCompare(b.path);
  });
}

function defaultFile(files: FileEntry[]): string | null {
  return (
    files.find((f) => f.path === "src/main.ts")?.path ??
    files.find((f) => f.path.startsWith("src/"))?.path ??
    files[0]?.path ??
    null
  );
}

function cleanPath(path: string): string {
  return path
    .split("/")
    .filter((p) => p !== "" && p !== ".")
    .join("/");
}

function fileName(path: string): string {
  return path.split("/").pop() || path;
}

export function GameEditor({ gameId }: { gameId: string }) {
  const phone = useIsMobile();
  const { state: sidebarState } = useSidebar();
  const narrowWithSidebar = useMediaQuery("(max-width: 1115px)");
  const narrowWithRail = useMediaQuery("(max-width: 907px)");
  const isMobile = phone || (sidebarState === "expanded" ? narrowWithSidebar : narrowWithRail);
  const session = useEditorSession();
  const [files, setFiles] = useState<FileEntry[] | null>(null);
  const [listError, setListError] = useState<{ message: string; unavailable: boolean } | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [docs, setDocs] = useState<Record<string, Doc>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [waiting, setWaiting] = useState<Record<string, boolean>>({});
  const [conflicts, setConflicts] = useState<Record<string, Conflict>>({});
  const [agentRun, setAgentRun] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState<"code" | "preview">("code");
  const preview = useSandboxPreview(gameId, files !== null);

  const docsRef = useRef(docs);
  const conflictsRef = useRef(conflicts);
  const agentRef = useRef(agentRun);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const inflight = useRef(new Map<string, Promise<boolean>>());
  const lockedTries = useRef(new Map<string, number>());
  const recheckPreview = useRef(preview.recheck);

  useEffect(() => {
    docsRef.current = docs;
    conflictsRef.current = conflicts;
    agentRef.current = agentRun;
    recheckPreview.current = preview.recheck;
  });

  const { setAgentBusy } = session;
  useEffect(() => {
    setAgentBusy(agentRun !== null);
  }, [agentRun, setAgentBusy]);

  const open = useCallback(
    async (path: string) => {
      setActive(path);
      if (docsRef.current[path] && docsRef.current[path].status !== "error") return;
      setDocs((d) => ({ ...d, [path]: { status: "loading" } }));
      try {
        const text = decodeText(await readFile(gameId, path));
        setDocs((d) => ({ ...d, [path]: text === null ? { status: "binary" } : { status: "ready", content: text, saved: text } }));
      } catch (error) {
        setDocs((d) => ({ ...d, [path]: { status: "error", message: messageOf(error) } }));
      }
    },
    [gameId],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = sortFiles(await listFiles(gameId));
        if (cancelled) return;
        setFiles(list);
        const first = defaultFile(list);
        if (first) void open(first);
      } catch (error) {
        if (!cancelled) {
          setListError({ message: messageOf(error), unavailable: error instanceof FilesApiError && error.status === 503 });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [gameId, open]);

  const saveRef = useRef<(path: string) => Promise<boolean>>(async () => false);
  const save = useCallback(
    async (path: string): Promise<boolean> => {
      clearTimeout(timers.current.get(path));
      timers.current.delete(path);
      const running = inflight.current.get(path);
      if (running) await running;

      const doc = docsRef.current[path];
      if (doc?.status !== "ready" || doc.content === doc.saved) return true;
      if (agentRef.current || conflictsRef.current[path]) return false;
      const sent = doc.content;
      if (new TextEncoder().encode(sent).byteLength > MAX_FILE_BYTES) {
        setFailed((f) => ({ ...f, [path]: true }));
        toast.add({ type: "error", title: "File too large", description: "Files can be up to 2 MB." });
        return false;
      }

      const attempt = (async () => {
        setSaving((s) => ({ ...s, [path]: true }));
        try {
          await writeFile(gameId, path, sent);
          setDocs((d) => {
            const current = d[path];
            return current?.status === "ready" ? { ...d, [path]: { ...current, saved: sent } } : d;
          });
          setFailed((f) => ({ ...f, [path]: false }));
          setWaiting((w) => ({ ...w, [path]: false }));
          lockedTries.current.delete(path);
          recheckPreview.current();
          return true;
        } catch (error) {
          if (error instanceof FilesApiError && error.code === "busy") {
            setAgentRun((r) => r ?? "starting");
            return false;
          }
          if (error instanceof FilesApiError && error.code === "locked") {
            const tries = (lockedTries.current.get(path) ?? 0) + 1;
            lockedTries.current.set(path, tries);
            if (tries <= LOCKED_RETRIES) {
              setWaiting((w) => ({ ...w, [path]: true }));
              if (tries === 1) {
                toast.add({
                  title: `Saving ${fileName(path)} in a moment`,
                  description: "Another save, restore or publish is finishing. Your edit is kept and saves on its own in a few seconds.",
                });
              }
              timers.current.set(
                path,
                setTimeout(() => void saveRef.current(path), LOCKED_RETRY_MS),
              );
              return false;
            }
            lockedTries.current.delete(path);
            setWaiting((w) => ({ ...w, [path]: false }));
            setFailed((f) => ({ ...f, [path]: true }));
            toast.add({
              type: "error",
              title: `Couldn’t save ${fileName(path)}`,
              description: "This game stayed busy for a while. Your edit is still here. Press Save to try again.",
            });
            return false;
          }
          setFailed((f) => ({ ...f, [path]: true }));
          toast.add({ type: "error", title: `Couldn’t save ${path}`, description: messageOf(error) });
          return false;
        } finally {
          setSaving((s) => ({ ...s, [path]: false }));
          inflight.current.delete(path);
        }
      })();
      inflight.current.set(path, attempt);
      return attempt;
    },
    [gameId],
  );

  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  const flushAll = useCallback(async () => {
    const dirtyPaths = Object.keys(docsRef.current).filter((p) => isDirty(docsRef.current[p]));
    const results = await Promise.all(dirtyPaths.map((p) => save(p)));
    return results.every(Boolean);
  }, [save]);

  const { registerFlush } = session;
  useEffect(() => {
    registerFlush(flushAll);
  }, [registerFlush, flushAll]);

  const change = (path: string, content: string) => {
    setDocs((d) => {
      const current = d[path];
      return current?.status === "ready" ? { ...d, [path]: { ...current, content } } : d;
    });
    clearTimeout(timers.current.get(path));
    if (agentRef.current) return;
    timers.current.set(
      path,
      setTimeout(() => void save(path), AUTOSAVE_MS),
    );
  };

  useEffect(() => {
    const pending = timers.current;
    const warn = (e: BeforeUnloadEvent) => {
      if (Object.values(docsRef.current).some(isDirty)) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      for (const [path, timer] of pending) {
        clearTimeout(timer);
        void save(path);
      }
    };
  }, [save]);

  const refreshList = useCallback(async () => {
    try {
      const list = sortFiles(await listFiles(gameId));
      setFiles(list);
      const paths = new Set(list.map((f) => f.path));
      for (const [path, doc] of Object.entries(docsRef.current)) {
        if (paths.has(path)) continue;
        if (isDirty(doc)) setConflicts((c) => ({ ...c, [path]: { kind: "deleted" } }));
        else
          setDocs((d) => {
            const next = { ...d };
            delete next[path];
            return next;
          });
      }
      setActive((a) => (a && !paths.has(a) && !isDirty(docsRef.current[a]) ? defaultFile(list) : a));
    } catch {
    }
  }, [gameId]);

  const syncFile = useCallback(
    async (path: string) => {
      if (docsRef.current[path]?.status !== "ready") return;
      let text: string | null;
      try {
        text = decodeText(await readFile(gameId, path));
      } catch (error) {
        if (error instanceof FilesApiError && error.status === 404) void refreshList();
        return;
      }
      const now = docsRef.current[path];
      if (text === null || now?.status !== "ready" || text === now.saved) return;
      if (now.content === now.saved || now.content === text) {
        setDocs((d) => ({ ...d, [path]: { status: "ready", content: text, saved: text } }));
        setConflicts((c) => {
          if (!c[path]) return c;
          const next = { ...c };
          delete next[path];
          return next;
        });
      } else {
        setConflicts((c) => ({ ...c, [path]: { kind: "changed", remote: text } }));
      }
    },
    [gameId, refreshList],
  );

  const settleAfterRun = useCallback(async () => {
    await refreshList();
    for (const path of Object.keys(docsRef.current)) {
      await syncFile(path);
      if (isDirty(docsRef.current[path]) && !conflictsRef.current[path]) void save(path);
    }
    recheckPreview.current();
  }, [refreshList, syncFile, save]);

  useEffect(() => {
    let cancelled = false;
    let source: EventSource | null = null;
    let following: string | null = null;
    const pending = new Set<string>();
    let flushTimer: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      const paths = [...pending];
      pending.clear();
      void refreshList();
      for (const path of paths) void syncFile(path);
    };
    const stop = () => {
      source?.close();
      source = null;
      following = null;
      clearTimeout(flushTimer);
      if (cancelled) return;
      flush();
      setAgentRun(null);
      void settleAfterRun();
    };
    const follow = (runId: string) => {
      following = runId;
      setAgentRun(runId);
      source = new EventSource(`/api/games/${encodeURIComponent(gameId)}/runs/${encodeURIComponent(runId)}/events`);
      source.onmessage = (e) => {
        let event: RunEvent;
        try {
          event = JSON.parse(e.data as string) as RunEvent;
        } catch {
          return;
        }
        if (event.type === "part" && event.part.type === "tool" && event.part.state === "done" && WRITE_TOOLS.has(event.part.tool)) {
          pending.add(cleanPath(event.part.path));
          clearTimeout(flushTimer);
          flushTimer = setTimeout(flush, 250);
        } else if (event.type === "done") {
          stop();
        }
      };
      source.onerror = () => {
        if (source?.readyState === EventSource.CLOSED) stop();
      };
    };
    const poll = async () => {
      if (cancelled || following || document.visibilityState !== "visible") return;
      try {
        const runId = await activeRunId(gameId);
        if (cancelled || following) return;
        if (runId) follow(runId);
        else if (agentRef.current === "starting") setAgentRun(null);
      } catch {
      }
    };

    void poll();
    const timer = setInterval(() => void poll(), RUN_POLL_MS);
    window.addEventListener("focus", poll);
    return () => {
      cancelled = true;
      clearInterval(timer);
      clearTimeout(flushTimer);
      window.removeEventListener("focus", poll);
      source?.close();
    };
  }, [gameId, refreshList, syncFile, settleAfterRun]);

  useEffect(() => {
    if (agentRun !== "starting") return;
    let cancelled = false;
    void activeRunId(gameId).then(
      (id) => {
        if (!cancelled && !id) setAgentRun(null);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [agentRun, gameId]);

  const resolveConflict = (path: string, keep: "mine" | "theirs") => {
    const conflict = conflictsRef.current[path];
    if (!conflict) return;
    const doc = docsRef.current[path];
    setConflicts((c) => {
      const next = { ...c };
      delete next[path];
      return next;
    });
    conflictsRef.current = { ...conflictsRef.current };
    delete conflictsRef.current[path];
    if (keep === "theirs") {
      if (conflict.kind === "changed") {
        setDocs((d) => ({ ...d, [path]: { status: "ready", content: conflict.remote, saved: conflict.remote } }));
      } else {
        setDocs((d) => {
          const next = { ...d };
          delete next[path];
          return next;
        });
        if (active === path) setActive(files ? defaultFile(files) : null);
      }
      return;
    }
    if (doc?.status !== "ready") return;
    const base = conflict.kind === "changed" ? conflict.remote : "\u0000deleted";
    const next = { ...doc, saved: base };
    docsRef.current = { ...docsRef.current, [path]: next };
    setDocs((d) => ({ ...d, [path]: next }));
    void save(path).then((ok) => {
      if (ok && conflict.kind === "deleted") void refreshList();
    });
  };

  const create = async (path: string) => {
    setDialog(null);
    try {
      await writeFile(gameId, path, "");
      setFiles((list) => sortFiles([...(list ?? []).filter((f) => f.path !== path), { path, size: 0, mtime: Date.now() }]));
      setDocs((d) => ({ ...d, [path]: { status: "ready", content: "", saved: "" } }));
      setActive(path);
      preview.recheck();
    } catch (error) {
      toast.add({ type: "error", title: "Couldn’t create that file", description: messageOf(error) });
    }
  };

  const rename = async (from: string, to: string) => {
    setDialog(null);
    if (!(await save(from))) return;
    try {
      const moved = await renameFile(gameId, from, to);
      setFiles((list) => sortFiles((list ?? []).map((f) => (f.path === from ? { ...f, path: moved } : f))));
      setDocs((d) => {
        const { [from]: doc, ...rest } = d;
        return doc ? { ...rest, [moved]: doc } : rest;
      });
      setActive((a) => (a === from ? moved : a));
      toast.add({ title: "Renamed", description: `Now at ${moved}.` });
    } catch (error) {
      toast.add({ type: "error", title: "Couldn’t rename that file", description: messageOf(error) });
    }
  };

  const remove = async (path: string) => {
    setDialog(null);
    clearTimeout(timers.current.get(path));
    timers.current.delete(path);
    try {
      await deleteFile(gameId, path);
      const rest = (files ?? []).filter((f) => f.path !== path);
      setFiles(rest);
      setDocs((d) => {
        const next = { ...d };
        delete next[path];
        return next;
      });
      if (active === path) {
        const next = defaultFile(rest);
        setActive(null);
        if (next) void open(next);
      }
    } catch (error) {
      toast.add({ type: "error", title: "Couldn’t delete that file", description: messageOf(error) });
    }
  };

  const dirty = useMemo(() => new Set(Object.keys(docs).filter((p) => isDirty(docs[p]))), [docs]);
  const paths = useMemo(() => (files ?? []).map((f) => f.path), [files]);

  if (listError && !files) {
    return <Notice title={listError.unavailable ? "Sandboxes aren’t running." : "Couldn’t load the files."} body={listError.message} />;
  }
  if (!files) {
    return (
      <div role="status" aria-label="Waking the sandbox" className="grid min-h-0 flex-1 md:grid-cols-[240px_minmax(0,1fr)]">
        <div className="hidden flex-col gap-2.5 border-r border-hairline bg-surface p-3 md:flex">
          <Skeleton className="h-3 w-12" />
          {[70, 55, 80, 60, 45, 65].map((w, i) => (
            <Skeleton key={i} className="h-3.5" style={{ width: `${w}%` }} />
          ))}
        </div>
        <div className="flex min-h-0 flex-col">
          <div className="flex h-10 items-center gap-2 border-b border-hairline px-3 text-caption text-muted-foreground">
            <PixelLoader size="sm" label="Waking the sandbox" /> Waking the sandbox
          </div>
          <div className="flex flex-col gap-2.5 p-4">
            {[40, 65, 52, 30, 72, 58, 44, 66].map((w, i) => (
              <Skeleton key={i} className="h-3" style={{ width: `${w}%` }} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  const busy = agentRun !== null;
  const activeDoc = active ? docs[active] : undefined;
  const editor = (
    <EditorPane
      path={active}
      doc={activeDoc}
      saving={active ? !!saving[active] : false}
      failed={active ? !!failed[active] : false}
      waiting={active ? !!waiting[active] : false}
      held={busy}
      conflict={active ? conflicts[active] : undefined}
      onResolve={(keep) => active && resolveConflict(active, keep)}
      onChange={(content) => active && change(active, content)}
      onSave={() => active && void save(active)}
      onRetry={() => active && void open(active)}
    />
  );
  const stage = <PreviewPane preview={preview} reloadKey={reloadKey} onReload={() => setReloadKey((k) => k + 1)} />;
  const tree = (
    <FileTree
      files={files}
      active={active}
      dirty={dirty}
      onOpen={(p) => {
        void open(p);
        setTab("code");
      }}
      onCreate={() => setDialog({ kind: "create" })}
      onRename={(path) => setDialog({ kind: "rename", path })}
      onDelete={(path) => setDialog({ kind: "delete", path })}
    />
  );
  const banner = busy && (
    <div role="status" className="flex shrink-0 items-center gap-2 border-b border-ember/30 bg-ember-soft/40 px-3 py-1.5 text-ui">
      <PixelLoader size="sm" label="Smith is working" />
      <span className="min-w-0 flex-1">
        Smith is editing this game. Files update here as it writes; your own changes wait and save when it&rsquo;s done.
      </span>
      <Link href={`/g/${gameId}`} className="shrink-0 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
        Watch in chat
      </Link>
    </div>
  );

  return (
    <>
      {banner}
      {isMobile ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-2 border-b border-hairline p-2">
            <label className="min-w-0 flex-1">
              <span className="sr-only">File</span>
              <select
                value={active ?? ""}
                onChange={(e) => {
                  void open(e.target.value);
                  setTab("code");
                }}
                className="h-9 w-full rounded-md border border-input bg-card px-2 font-mono text-ui"
              >
                {files.map((f) => (
                  <option key={f.path} value={f.path}>
                    {dirty.has(f.path) ? `● ${f.path}` : f.path}
                  </option>
                ))}
              </select>
            </label>
            <Button variant="outline" size="icon" aria-label="New file" onClick={() => setDialog({ kind: "create" })}>
              <Plus />
            </Button>
          </div>
          <div role="tablist" aria-label="Editor view" className="grid shrink-0 grid-cols-2 gap-1 border-b border-hairline p-1.5">
            {(["code", "preview"] as const).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cn(
                  "flex h-8 items-center justify-center rounded-md text-sm font-medium transition-colors",
                  tab === t ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t === "code" ? "Code" : "Preview"}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1">{tab === "code" ? editor : stage}</div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[240px_minmax(0,1fr)]">
          {tree}
          <ResizablePanelGroup orientation="horizontal" className="min-h-0">
            <ResizablePanel defaultSize="55%" minSize={320}>
              {editor}
            </ResizablePanel>
            <ResizableHandle withHandle aria-label="Resize editor and preview" className="bg-hairline" />
            <ResizablePanel minSize={280}>{stage}</ResizablePanel>
          </ResizablePanelGroup>
        </div>
      )}

      <PathDialog
        open={dialog?.kind === "create" || dialog?.kind === "rename"}
        onOpenChange={(o) => !o && setDialog(null)}
        mode={dialog?.kind === "rename" ? "rename" : "create"}
        initial={dialog?.kind === "rename" ? dialog.path : "src/"}
        existing={paths}
        onSubmit={(path) => {
          if (dialog?.kind === "rename") void rename(dialog.path, path);
          else void create(path);
        }}
      />
      <DeleteFileDialog
        open={dialog?.kind === "delete"}
        onOpenChange={(o) => !o && setDialog(null)}
        path={dialog?.kind === "delete" ? dialog.path : ""}
        onDelete={() => dialog?.kind === "delete" && void remove(dialog.path)}
      />
    </>
  );
}

const ICONS: Record<string, typeof FileCode2> = { json: FileJson, md: FileText, txt: FileText };

function iconFor(path: string) {
  return ICONS[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? FileCode2;
}

function FileTree({
  files,
  active,
  dirty,
  onOpen,
  onCreate,
  onRename,
  onDelete,
}: {
  files: FileEntry[];
  active: string | null;
  dirty: Set<string>;
  onOpen: (path: string) => void;
  onCreate: () => void;
  onRename: (path: string) => void;
  onDelete: (path: string) => void;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, FileEntry[]>();
    for (const f of files) {
      const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "";
      map.set(dir, [...(map.get(dir) ?? []), f]);
    }
    return [...map.entries()];
  }, [files]);

  return (
    <nav aria-label="Files" className="flex min-h-0 flex-col border-r border-hairline bg-surface">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-hairline pr-1.5 pl-3">
        <span className="label-meta text-muted-foreground">Files</span>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button variant="ghost" size="icon-sm" aria-label="New file" className="text-muted-foreground" onClick={onCreate} />
            }
          >
            <Plus />
          </TooltipTrigger>
          <TooltipContent>New file</TooltipContent>
        </Tooltip>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {files.length === 0 && <p className="px-2 py-3 text-ui text-muted-foreground">No files yet.</p>}
        {groups.map(([dir, items]) => (
          <div key={dir || "root"} className="mb-2">
            {dir && <p className="label-meta truncate px-2 pt-2 pb-1 text-muted-foreground">{dir}/</p>}
            <ul>
              {items.map((f) => {
                const Icon = iconFor(f.path);
                const name = f.path.slice(f.path.lastIndexOf("/") + 1);
                const isActive = f.path === active;
                const locked = LOCKED.has(f.path);
                return (
                  <li key={f.path} className="group/file relative">
                    <button
                      type="button"
                      onClick={() => onOpen(f.path)}
                      aria-current={isActive ? "true" : undefined}
                      className={cn(
                        "relative flex w-full items-center gap-2 rounded-md py-1.5 pr-8 pl-2 text-left font-mono text-ui transition-colors",
                        isActive
                          ? "bg-sidebar-accent text-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-ember"
                          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
                      )}
                    >
                      <Icon className="size-3.5 shrink-0" />
                      <span className="truncate">{name}</span>
                      {dirty.has(f.path) && (
                        <>
                          <span aria-hidden className="ml-auto size-1.5 shrink-0 rounded-[1px] bg-ember" />
                          <span className="sr-only">, unsaved changes</span>
                        </>
                      )}
                    </button>
                    {!locked && (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Actions for ${f.path}`}
                              className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
                            />
                          }
                        >
                          <MoreHorizontal />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-36">
                          <DropdownMenuItem onClick={() => onRename(f.path)}>Rename</DropdownMenuItem>
                          <DropdownMenuItem variant="destructive" onClick={() => onDelete(f.path)}>
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}

function EditorPane({
  path,
  doc,
  saving,
  failed,
  waiting,
  held,
  conflict,
  onResolve,
  onChange,
  onSave,
  onRetry,
}: {
  path: string | null;
  doc: Doc | undefined;
  saving: boolean;
  failed: boolean;
  waiting: boolean;
  held: boolean;
  conflict?: Conflict;
  onResolve: (keep: "mine" | "theirs") => void;
  onChange: (content: string) => void;
  onSave: () => void;
  onRetry: () => void;
}) {
  if (!path) {
    return <Notice title="Pick a file." body="Choose a file on the left, or make a new one." />;
  }
  const dirty = isDirty(doc);
  const status = saving
    ? "Saving…"
    : conflict
      ? "Conflict"
      : held && dirty
        ? "Waiting for Smith"
        : waiting && dirty
          ? "Waiting to save"
          : failed && dirty
            ? "Not saved"
            : dirty
              ? "Unsaved"
              : "Saved";

  return (
    <section aria-label={path} className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-hairline px-3">
        <span className="truncate font-mono text-ui">{path}</span>
        {doc?.status === "ready" && (
          <span
            role="status"
            className={cn(
              "ml-auto flex shrink-0 items-center gap-1.5 text-caption",
              (failed && dirty) || conflict ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {saving && <PixelLoader size="sm" label="Saving" />}
            {status}
          </span>
        )}
        {doc?.status === "ready" && (
          <Button
            variant="ghost"
            size="xs"
            onClick={onSave}
            disabled={!dirty || saving || held || Boolean(conflict)}
            className="text-muted-foreground"
          >
            <Save data-icon="inline-start" /> Save
          </Button>
        )}
      </div>
      {conflict && (
        <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-destructive/30 bg-destructive/5 px-3 py-2 text-ui">
          <TriangleAlert className="size-3.5 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1">
            {conflict.kind === "changed"
              ? "Smith changed this file while you were editing it. Which version do you want?"
              : "Smith deleted this file while you were editing it."}
          </span>
          <Button size="xs" variant="outline" onClick={() => onResolve("theirs")}>
            {conflict.kind === "changed" ? "Use Smith’s" : "Let it go"}
          </Button>
          <Button size="xs" onClick={() => onResolve("mine")}>
            Keep mine
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 bg-card">
        {(!doc || doc.status === "loading") && (
          <div className="grid h-full place-items-center">
            <PixelLoader label="Opening file" />
          </div>
        )}
        {doc?.status === "binary" && <Notice title="Not a text file." body="Images and sounds can’t be edited here." />}
        {doc?.status === "error" && (
          <Notice
            title="Couldn’t open this file."
            body={doc.message}
            action={
              <Button variant="outline" size="sm" onClick={onRetry}>
                Try again
              </Button>
            }
          />
        )}
        {doc?.status === "ready" && (
          <CodeEditor docKey={path} value={doc.content} path={path} onChange={onChange} onSave={onSave} />
        )}
      </div>
    </section>
  );
}

function PreviewPane({ preview, reloadKey, onReload }: { preview: SandboxPreview; reloadKey: number; onReload: () => void }) {
  const url = preview.url;
  return (
    <section aria-label="Live preview" className="dark flex h-full min-h-0 flex-col bg-background text-foreground">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-hairline px-3">
        <span className="flex items-center gap-1.5 text-caption font-medium text-muted-foreground">
          {url ? (
            <>
              <span className="size-1.5 rounded-[1px] bg-ember" /> Live preview
            </>
          ) : preview.problem ? (
            <>
              <TriangleAlert className="size-3" /> No preview
            </>
          ) : preview.asleep ? (
            "Asleep"
          ) : (
            <>
              <PixelLoader size="sm" label="Starting" /> Starting
            </>
          )}
        </span>
        <div className="ml-auto flex items-center gap-0.5">
          <Button variant="ghost" size="icon-sm" aria-label="Reload preview" disabled={!url} onClick={onReload} className="text-muted-foreground">
            <RotateCw />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Open preview in a new tab"
            disabled={!url}
            onClick={() => url && window.open(url, "_blank", "noopener,noreferrer")}
            className="text-muted-foreground"
          >
            <ExternalLink />
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 p-2">
        <div className="relative size-full overflow-hidden rounded-xl bg-night ring-1 ring-border">
          {url ? (
            <iframe
              key={`${url}-${reloadKey}`}
              src={url}
              title="Game preview"
              sandbox="allow-scripts allow-pointer-lock"
              allow="fullscreen; gamepad; autoplay"
              className="absolute inset-0 size-full border-0"
            />
          ) : preview.problem ? (
            <Notice title="The preview isn’t running." body={preview.problem} />
          ) : preview.asleep ? (
            <Notice
              title="The game is asleep."
              body="It naps after a while without play. Your files are safe."
              action={
                <Button variant="outline" size="sm" onClick={preview.wake}>
                  Wake it up
                </Button>
              }
            />
          ) : (
            <div className="grid size-full place-items-center">
              <PixelLoader label="Starting the game" />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Notice({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex size-full flex-1 flex-col items-center justify-center px-6 py-12 text-center">
      <Spark size={21} className="text-muted-foreground" />
      <p className="mt-4 font-display text-display-sm">{title}</p>
      {body && <p className="mt-1 max-w-xs text-sm text-muted-foreground">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
