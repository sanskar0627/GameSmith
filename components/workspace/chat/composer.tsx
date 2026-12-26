"use client";

import { forwardRef, useEffect, useState, type ReactNode } from "react";
import { ArrowUp, Plus, Square, TriangleAlert, X } from "lucide-react";
import { PixelLoader } from "@/components/brand/pixel-loader";
import { Spark } from "@/components/brand/spark";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { isDevelopment, outageCopy } from "@/lib/system/outage";
import { isBusy } from "@/lib/workspace/events";
import type { AgentActivity, Attachment, RuntimeError } from "@/lib/workspace/types";

type ComposerProps = {
  activity: AgentActivity;
  hasMessages: boolean;
  crash?: RuntimeError;
  onSend: (text: string, attachments?: Attachment[]) => void;
  onStop: () => void;
  tools?: ReactNode;
};

export const Composer = forwardRef<HTMLTextAreaElement, ComposerProps>(function Composer(
  { activity, hasMessages, crash, onSend, onStop, tools },
  ref,
) {
  const [value, setValue] = useState("");
  const [dropCrashFor, setDropCrashFor] = useState<string | null>(null);
  const busy = isBusy(activity);
  const attachCrash = crash && dropCrashFor !== crash.message;
  const canSend = !busy && (value.trim().length > 0 || attachCrash);

  const submit = () => {
    if (!canSend) return;
    const text = value.trim() || "The game crashed. Can you fix it?";
    onSend(text, attachCrash && crash ? [{ kind: "runtime-error", message: crash.message }] : undefined);
    setValue("");
  };

  const placeholder = !hasMessages
    ? "Describe your game…"
    : activity.state === "waiting"
      ? "Answer here, or tell Smith what to change…"
      : "Ask for a change, like “make the sentinels slower”";

  return (
    <div className="shrink-0 px-3 pb-3 sm:px-4 sm:pb-4">
      <div className="mx-auto w-full max-w-2xl">
        <StatusLine activity={activity} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="rounded-xl border border-border bg-card p-2 shadow-float transition-colors focus-within:border-ember/60"
        >
          {attachCrash && crash && (
            <div className="mb-1 flex px-1">
              <span className="flex max-w-full items-center gap-1.5 rounded-sm border border-destructive/30 bg-destructive/5 py-1 pr-1 pl-2 text-caption text-destructive">
                <TriangleAlert className="size-3 shrink-0" />
                <span className="truncate font-mono">{crash.message}</span>
                <button
                  type="button"
                  aria-label="Remove error"
                  onClick={() => setDropCrashFor(crash.message)}
                  className="-my-1 grid size-6 shrink-0 place-items-center rounded-sm hover:bg-destructive/10"
                >
                  <X className="size-3" />
                </button>
              </span>
            </div>
          )}
          <label htmlFor="workspace-prompt" className="sr-only">
            Message Smith
          </label>
          <Textarea
            id="workspace-prompt"
            ref={ref}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder={placeholder}
            className="field-sizing-content max-h-48 min-h-11 resize-none border-0 bg-transparent px-2.5 py-2 text-body shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <div className="@container flex items-center justify-between gap-2 px-0.5">
            <span className="flex min-w-0 items-center gap-0.5">
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Attach (coming soon)" disabled>
                <Plus />
              </Button>
              {tools}
            </span>
            {busy ? (
              <Button type="button" variant="outline" size="sm" onClick={onStop} className="shrink-0">
                <Square className="fill-current" data-icon="inline-start" /> Stop
              </Button>
            ) : (
              <Button type="submit" variant="ember" size="icon-sm" aria-label="Send" disabled={!canSend} className="shrink-0">
                <ArrowUp />
              </Button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
});

function StatusLine({ activity }: { activity: AgentActivity }) {
  const busy = activity.state === "thinking" || activity.state === "working";
  let content: ReactNode = null;
  if (activity.state === "thinking")
    content = (
      <>
        <Spark size={7} twinkle /> <span className="truncate">Smith is thinking</span>
      </>
    );
  else if (activity.state === "working")
    content = (
      <>
        <PixelLoader size="sm" /> <span className="truncate">{activity.detail}</span>
      </>
    );
  else if (activity.state === "queued")
    content = (
      <>
        <PixelLoader size="sm" /> <span className="truncate">{queuedLine(activity.workers)}</span>
      </>
    );
  else if (activity.state === "waiting")
    content = (
      <>
        <Spark size={7} /> <span className="truncate text-foreground">Waiting for you</span>
      </>
    );
  return (
    <div className="flex h-7 items-center gap-2 px-1 text-ui text-muted-foreground" role="status" aria-live="polite">
      {content}
      {busy && <Elapsed />}
    </div>
  );
}

export function queuedLine(workers: number, development = isDevelopment()): string {
  if (!development) return outageCopy("worker", false).title.replace(/\.$/, "");
  if (workers > 0) return "In line behind other runs";
  return "Waiting for a worker. Start one with npm run worker";
}

function Elapsed() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  if (elapsed < 2) return null;
  return (
    <span className="ml-auto shrink-0 text-caption tabular-nums" aria-hidden>
      {elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${String(elapsed % 60).padStart(2, "0")}s`}
    </span>
  );
}
