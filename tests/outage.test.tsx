import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { OutageNotice } from "@/components/system/outage-notice";
import { queuedLine } from "@/components/workspace/chat/composer";
import { ServiceUnavailable } from "@/components/system/service-unavailable";
import { createDb } from "@/lib/db";
import { DatabaseUnavailableError, databaseProblem, explainDbError, needsMigration } from "@/lib/db/errors";
import { isDevelopment, outageCopy, outageMessage, splitInlineCode } from "@/lib/system/outage";
import { isBusy } from "@/lib/workspace/events";
import { sql } from "drizzle-orm";

describe("outage copy", () => {
  it("tells a developer exactly which command fixes each missing service", () => {
    expect(outageCopy("database", true).steps).toContain("npm run services");
    expect(outageCopy("migrations", true).steps).toContain("npm run db:migrate");
    expect(outageCopy("sandbox", true).steps).toContain("npm run services");
    expect(outageCopy("queue", true).steps).toContain("npm run worker");
    expect(outageCopy("worker", true).steps).toContain("npm run worker");
    expect(outageMessage("sandbox", true)).toBe(
      "Sandboxes are offline. Games run in Docker sandboxes, and the sandbox manager isn't answering. Your files are saved. Run `npm run services`.",
    );
  });

  it("stays calm and command free in production", () => {
    for (const service of ["database", "migrations", "sandbox", "queue", "worker"] as const) {
      const copy = outageCopy(service, false);
      expect(copy.steps).toEqual([]);
      expect(`${copy.title} ${copy.body}`).not.toMatch(/npm|docker|redis|postgres/i);
      expect(`${copy.title} ${copy.body}`).not.toContain("\u2014");
    }
    expect(outageCopy("sandbox", false).body).toMatch(/saved/);
    expect(isDevelopment("production")).toBe(false);
    expect(isDevelopment("development")).toBe(true);
  });

  it("splits inline code out of server messages", () => {
    expect(splitInlineCode("Run `npm run services` now.")).toEqual([
      { text: "Run ", code: false },
      { text: "npm run services", code: true },
      { text: " now.", code: false },
    ]);
  });
});

describe("database problems", () => {
  it("recognises a stopped Postgres from the real driver error", async () => {
    const database = createDb("postgres://u:p@127.0.0.1:1/none", { max: 1 });
    const error = await database.execute(sql`select 1`).catch((e: unknown) => e);
    await database.$client.end();
    const problem = databaseProblem(error);
    expect(problem?.code).toBe("ECONNREFUSED");
    expect(needsMigration(problem!)).toBe(false);
    const explained = explainDbError(error);
    expect(explained).toBeInstanceOf(DatabaseUnavailableError);
    expect(databaseProblem(explained)?.code).toBe("ECONNREFUSED");
  });

  it("treats a missing column as a pending migration", () => {
    const wrapped = Object.assign(new Error("Failed query"), { cause: { code: "42703" } });
    const problem = databaseProblem(wrapped);
    expect(problem?.hint).toMatch(/npm run db:migrate/);
    expect(needsMigration(problem!)).toBe(true);
  });

  it("recognises connect timeouts and ignores ordinary query errors", () => {
    expect(databaseProblem({ code: "CONNECT_TIMEOUT" })?.code).toBe("CONNECT_TIMEOUT");
    expect(databaseProblem(Object.assign(new Error("dup"), { code: "23505" }))).toBeNull();
    expect(databaseProblem(new Error("boom"))).toBeNull();
  });
});

describe("service unavailable page", () => {
  it("shows the steps and the precise reason in development", () => {
    const html = renderToStaticMarkup(
      <ServiceUnavailable service="database" detail="Cannot reach the database. Run `npm run services`." code="ECONNREFUSED" development />,
    );
    expect(html).toContain("Postgres is offline.");
    expect(html).toContain("npm run services");
    expect(html).toContain("npm run doctor");
    expect(html).toContain("ECONNREFUSED");
    expect(html).toContain('data-outage="database"');
    expect(html).not.toContain("The forge sputtered");
  });

  it("hides commands and internals in production", () => {
    const html = renderToStaticMarkup(
      <ServiceUnavailable service="database" detail="Cannot reach the database." code="ECONNREFUSED" development={false} />,
    );
    expect(html).toContain("GameSmith is catching its breath.");
    expect(html).not.toContain("npm run");
    expect(html).not.toContain("ECONNREFUSED");
  });

  it("renders the inline notice used on the new game page", () => {
    expect(renderToStaticMarkup(<OutageNotice service="worker" development />)).toContain("npm run worker");
    expect(renderToStaticMarkup(<OutageNotice service="worker" development={false} />)).not.toContain("npm run");
  });
});

describe("queued runs in the composer", () => {
  it("says a worker is missing in development and stays calm in production", () => {
    expect(queuedLine(0, true)).toContain("npm run worker");
    expect(queuedLine(2, true)).toBe("In line behind other runs");
    expect(queuedLine(0, false)).toBe("Waiting for a free builder");
    expect(isBusy({ state: "queued", workers: 0 })).toBe(true);
    expect(isBusy({ state: "waiting" })).toBe(false);
  });
});
