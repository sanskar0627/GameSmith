import { requireApiUser } from "@/lib/auth";
import { reportError } from "@/lib/observability/report";
import { runErrorResponse } from "@/lib/server/agent/http";
import { queuedRunState, runBus } from "@/lib/server/agent/queue";
import { requireRun, sweepStaleRuns } from "@/lib/server/agent/service";

type Ctx = { params: Promise<{ gameId: string; runId: string }> };

const encoder = new TextEncoder();
const KEEPALIVE_MS = 15_000;
const CONNECTION_MS = 55_000;
const MAX_STREAMS_PER_USER = 6;
const QUEUE_CHECK_MS = 4_000;
const QUEUE_FIRST_CHECK_MS = 1_500;
const openStreams = new Map<string, number>();

export async function GET(request: Request, { params }: Ctx) {
  let run;
  let userId: string;
  try {
    ({ userId } = await requireApiUser());
    const { gameId, runId } = await params;
    run = await requireRun(userId, gameId, runId);
    if (run.status === "running" && (await sweepStaleRuns({ gameId }))) run = await requireRun(userId, gameId, runId);
  } catch (error) {
    return runErrorResponse(error);
  }
  const open = openStreams.get(userId) ?? 0;
  if (open >= MAX_STREAMS_PER_USER) {
    return Response.json(
      { error: "Too many open connections. Close a few tabs." },
      { status: 429, headers: { "retry-after": "10", "cache-control": "no-store" } },
    );
  }
  openStreams.set(userId, open + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const left = (openStreams.get(userId) ?? 1) - 1;
    if (left <= 0) openStreams.delete(userId);
    else openStreams.set(userId, left);
  };

  const after = request.headers.get("last-event-id") || new URL(request.url).searchParams.get("after");
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort(), { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          abort.abort();
        }
      };
      send("retry: 2000\n\n");
      const keepalive = setInterval(() => send(": keepalive\n\n"), KEEPALIVE_MS);
      let sawDone = false;
      let sawEvent = false;
      const finished = run.status !== "running";
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(finished ? 1500 : CONNECTION_MS)]);
      const watchQueue = async () => {
        let pause = QUEUE_FIRST_CHECK_MS;
        while (!finished && !sawEvent && !signal.aborted) {
          await new Promise((resolve) => setTimeout(resolve, pause));
          pause = QUEUE_CHECK_MS;
          if (sawEvent || signal.aborted) return;
          const queued = await queuedRunState(run.id).catch(() => null);
          if (!queued || queued.state !== "waiting" || sawEvent || signal.aborted) return;
          send(`data: ${JSON.stringify({ type: "activity", activity: { state: "queued", workers: queued.workers } })}\n\n`);
        }
      };
      void watchQueue();
      try {
        for await (const { id, event } of runBus().read(run.id, after, signal)) {
          sawEvent = true;
          send(`id: ${id}\ndata: ${JSON.stringify(event)}\n\n`);
          if (event.type === "done") sawDone = true;
        }
        if (finished && !sawDone) send(`data: ${JSON.stringify({ type: "done", status: run.status })}\n\n`);
      } catch (error) {
        if (!abort.signal.aborted) {
          console.error("[agent] event stream failed", error);
          void reportError(error, { source: "agent", tags: { kind: "event-stream", runId: run.id } });
        }
      } finally {
        release();
        clearInterval(keepalive);
        try {
          controller.close();
        } catch {
        }
      }
    },
    cancel() {
      release();
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
