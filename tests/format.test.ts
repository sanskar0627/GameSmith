import { afterEach, describe, expect, it, vi } from "vitest";

import { timeAgo } from "@/lib/format";

describe("timeAgo", () => {
  afterEach(() => vi.useRealTimers());

  it("never reads minutes as months", () => {
    vi.useFakeTimers({ now: new Date("2026-12-25T12:00:00Z") });
    expect(timeAgo("2026-12-25T11:59:30Z")).toBe("just now");
    expect(timeAgo("2026-12-25T11:59:00Z")).toBe("1 min ago");
    expect(timeAgo("2026-12-25T11:15:00Z")).toBe("45 min ago");
    expect(timeAgo("2026-12-25T09:00:00Z")).toBe("3h ago");
    expect(timeAgo("2026-12-22T12:00:00Z")).toBe("3d ago");
    expect(timeAgo("2026-10-20T12:00:00Z")).toBe("2 mo ago");
    expect(timeAgo("2024-12-01T12:00:00Z")).toBe("2y ago");
  });
});
