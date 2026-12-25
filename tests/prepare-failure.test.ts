import { describe, expect, it } from "vitest";

import { prepareFailure } from "@/lib/server/agent/runner";
import { SandboxError } from "@/lib/server/sandbox/client";

describe("prepare failures", () => {
  it("tells a sandbox outage apart from other problems", () => {
    expect(prepareFailure(new SandboxError(503, "Sandbox manager unavailable"))).toMatch(/sandbox didn't answer/);
    expect(prepareFailure(new TypeError("fetch failed"))).toMatch(/sandbox didn't answer/);
    expect(prepareFailure(new Error("connect ETIMEDOUT"))).toBe("The agent couldn't load this game's project. Try again.");
  });
});
