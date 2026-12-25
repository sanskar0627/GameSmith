"use client";

import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Globe, Link2, Lock, Rocket } from "lucide-react";
import { PixelLoader } from "@/components/brand/pixel-loader";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { timeAgo } from "@/lib/format";
import { FilesApiError, publish, publishInfo, unpublish, type PublishInfo } from "@/lib/games/files-api";
import { TRASH_DAYS } from "@/lib/games/trash";
import type { GameVisibility } from "@/lib/games/types";
import { cn } from "@/lib/utils";
import { onRadioGroupKeyDown, radioTabIndex } from "@/lib/radio-keys";

type Base = { open: boolean; onOpenChange: (open: boolean) => void };

export function RenameDialog({
  open,
  onOpenChange,
  title,
  onRename,
}: Base & { title: string; onRename: (t: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <RenameForm
          key={open ? title : "closed"}
          title={title}
          onCancel={() => onOpenChange(false)}
          onRename={onRename}
        />
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({
  title,
  onCancel,
  onRename,
}: {
  title: string;
  onCancel: () => void;
  onRename: (t: string) => void;
}) {
  const [value, setValue] = useState(title);
  const clean = value.trim().slice(0, 60);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (clean) onRename(clean);
      }}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>
          Rename game
        </DialogTitle>
        <DialogDescription>
          Shown in your library and on the share page.
        </DialogDescription>
      </DialogHeader>
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={60}
        autoFocus
        aria-label="Game title"
        className="h-10"
      />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!clean || clean === title}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

export function DeleteDialog({
  open,
  onOpenChange,
  title,
  onDelete,
}: Base & { title: string; onDelete: () => void }) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <DeleteForm
          key={open ? title : "closed"}
          title={title}
          onDelete={onDelete}
        />
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeleteForm({
  title,
  onDelete,
}: {
  title: string;
  onDelete: () => void;
}) {
  const [typed, setTyped] = useState("");
  const match = typed.trim() === title;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (match) onDelete();
      }}
      className="flex flex-col gap-4"
    >
      <AlertDialogHeader>
        <AlertDialogTitle>
          Delete &ldquo;{title}&rdquo;?
        </AlertDialogTitle>
        <AlertDialogDescription>
          It moves to Trash for {TRASH_DAYS} days and its share link stops
          working. You can restore it from there.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <label className="flex flex-col gap-1.5 text-ui">
        <span className="text-muted-foreground">
          Type <span className="font-medium text-foreground">{title}</span> to
          confirm
        </span>
        <Input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoFocus
          className="h-10"
          aria-label={`Type ${title} to confirm`}
        />
      </label>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <Button type="submit" variant="destructive" disabled={!match}>
          Move to Trash
        </Button>
      </AlertDialogFooter>
    </form>
  );
}

export function ShareDialog({
  open,
  onOpenChange,
  gameId,
  title,
  visibility,
  onVisibilityChange,
}: Base & {
  gameId: string;
  title: string;
  visibility: GameVisibility;
  onVisibilityChange: (v: GameVisibility) => void;
}) {
  const [copied, setCopied] = useState(false);
  const url =
    typeof window === "undefined"
      ? `/play/${gameId}`
      : `${window.location.origin}/play/${gameId}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
    }
  };

  const options: {
    value: GameVisibility;
    icon: typeof Lock;
    label: string;
    hint: string;
  }[] = [
    {
      value: "private",
      icon: Lock,
      label: "Private",
      hint: "Only you can play it.",
    },
    {
      value: "link",
      icon: Link2,
      label: "Anyone with the link",
      hint: "They can play it. They can't see your chat or files.",
    },
    {
      value: "public",
      icon: Globe,
      label: "Public",
      hint: "Anyone can play it, and search engines may list it.",
    },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Share &ldquo;{title}&rdquo;
          </DialogTitle>
          <DialogDescription>
            Publish a build, then choose who can play it. Your conversation
            and source stay private.
          </DialogDescription>
        </DialogHeader>
        {open && <PublishPanel gameId={gameId} />}
        <div
          role="radiogroup"
          aria-label="Who can play"
          onKeyDown={onRadioGroupKeyDown}
          className="flex flex-col gap-1.5"
        >
          {options.map(({ value, icon: Icon, label, hint }, index) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={visibility === value}
              tabIndex={radioTabIndex(visibility === value, index, options.some((o) => o.value === visibility))}
              onClick={() => onVisibilityChange(value)}
              className={cn(
                "flex items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                visibility === value
                  ? "border-foreground/40 bg-muted/60"
                  : "border-border hover:border-foreground/25 hover:bg-muted/40",
              )}
            >
              <Icon className="mt-0.5 size-4 text-muted-foreground" />
              <span>
                <span className="block text-sm font-medium">{label}</span>
                <span className="block text-ui text-muted-foreground">
                  {hint}
                </span>
              </span>
            </button>
          ))}
        </div>
        {visibility !== "private" && (
          <div className="flex gap-2">
            <Input
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Share link"
              className="h-9 font-mono text-ui"
            />
            <Button onClick={copy} variant="outline" className="h-9 shrink-0">
              {copied ? (
                <Check data-icon="inline-start" />
              ) : (
                <Copy data-icon="inline-start" />
              )}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

type PublishState =
  | { status: "loading" }
  | { status: "ready"; info: PublishInfo }
  | { status: "working"; info: PublishInfo | null; action: "publish" | "unpublish" }
  | { status: "error"; info: PublishInfo | null; message: string };

function PublishPanel({ gameId }: { gameId: string }) {
  const [state, setState] = useState<PublishState>({ status: "loading" });
  const demo = gameId === "demo";

  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    publishInfo(gameId).then(
      (info) => !cancelled && setState({ status: "ready", info }),
      (error: unknown) => !cancelled && setState({ status: "error", info: null, message: messageOf(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, [gameId, demo]);

  const info = state.status === "loading" ? null : state.info;
  const run = async (action: "publish" | "unpublish") => {
    setState({ status: "working", info, action });
    try {
      const next = action === "publish" ? await publish(gameId) : await unpublish(gameId);
      setState({ status: "ready", info: next });
      toast.add(
        action === "publish"
          ? { title: "Published", description: "Your game plays at its share link, even while the editor sleeps." }
          : { title: "Unpublished", description: "The share link no longer plays the game." },
      );
    } catch (error) {
      setState({ status: "error", info, message: messageOf(error) });
    }
  };

  if (demo) {
    return (
      <div className="rounded-lg border border-border px-3 py-2.5 text-ui text-muted-foreground">
        Publishing works on saved games. This is a review page.
      </div>
    );
  }

  const working = state.status === "working";
  const published = info?.published ?? false;
  const newer = published && info && info.version !== null && info.currentVersion > info.version;

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-border px-3 py-3">
      <div className="flex items-center gap-2">
        <span className="flex items-center gap-1.5 text-caption font-medium text-muted-foreground">
          {published ? (
            <>
              <span aria-hidden className="size-1.5 rounded-[1px] bg-ember" />
              {info?.version ? `v${info.version} published` : "Published"}
            </>
          ) : state.status === "loading" ? (
            <>
              <PixelLoader size="sm" label="Checking" /> Checking
            </>
          ) : (
            "Not published"
          )}
        </span>
        {published && info?.publishedAt && (
          <time dateTime={info.publishedAt} className="text-caption text-muted-foreground" suppressHydrationWarning>
            {timeAgo(info.publishedAt)}
          </time>
        )}
        {published && info && (
          <a
            href={info.playPath}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto inline-flex items-center gap-1 text-ui text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Open <ExternalLink className="size-3" />
          </a>
        )}
      </div>
      <p className="text-ui text-muted-foreground">
        {published
          ? newer
            ? `v${info!.currentVersion} is newer than what players see. Republish to ship it.`
            : "Players get this build. Republish after you change the game."
          : "Builds the game and puts it at its share link. It plays even when the editor is asleep."}
      </p>
      {state.status === "error" && (
        <pre role="alert" className="max-h-40 overflow-auto rounded-md bg-muted/60 p-2.5 font-mono text-caption leading-relaxed whitespace-pre-wrap text-destructive">
          {state.message}
        </pre>
      )}
      <div className="flex items-center gap-2">
        <Button variant="ember" size="sm" disabled={working || state.status === "loading"} onClick={() => void run("publish")}>
          {working && state.action === "publish" ? (
            <>
              <PixelLoader size="sm" label="Building" /> Building…
            </>
          ) : (
            <>
              <Rocket data-icon="inline-start" /> {published ? "Republish" : "Publish"}
            </>
          )}
        </Button>
        {published && (
          <Button variant="ghost" size="sm" disabled={working} onClick={() => void run("unpublish")} className="text-muted-foreground">
            {working && state.action === "unpublish" ? "Unpublishing…" : "Unpublish"}
          </Button>
        )}
      </div>
    </div>
  );
}

function messageOf(error: unknown): string {
  return error instanceof FilesApiError ? error.message : "Something went wrong. Try again.";
}
