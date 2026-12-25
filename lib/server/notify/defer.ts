import "server-only";

import { after } from "next/server";

import { reportError } from "@/lib/observability/report";

export function runAfterResponse(name: string, task: () => Promise<unknown>): void {
  const guarded = () =>
    task().then(
      () => undefined,
      (error) => reportError(error, { source: "notify", tags: { task: name } }),
    );
  try {
    after(guarded);
  } catch {
    void guarded();
  }
}
