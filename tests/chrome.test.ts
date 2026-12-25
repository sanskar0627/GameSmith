import { describe, expect, it } from "vitest";

import { chromeGlFromEnv, chromeSandboxFromEnv, findChrome, lockedChromeArgs } from "@/lib/server/chrome";

describe("lockedChromeArgs", () => {
  it("lets the page reach only the allowed host, loopback included", () => {
    const args = lockedChromeArgs("127.0.0.1:4101", { isRoot: false, sandbox: "unless-root", gl: "swiftshader" });
    expect(args).toContain("--proxy-server=http://127.0.0.1:9");
    expect(args).toContain("--proxy-bypass-list=<-loopback>;127.0.0.1:4101");
    expect(args).toContain("--use-angle=swiftshader");
    expect(args).not.toContain("--no-sandbox");
  });

  it("drops Chrome's sandbox only as root or when asked", () => {
    expect(lockedChromeArgs("x:1", { isRoot: true })).toContain("--no-sandbox");
    expect(lockedChromeArgs("x:1", { isRoot: false, sandbox: "off" })).toContain("--no-sandbox");
  });

  it("reads the sandbox mode from PLAYTEST_CHROME_SANDBOX", () => {
    expect(chromeSandboxFromEnv({ PLAYTEST_CHROME_SANDBOX: "off" } as unknown as NodeJS.ProcessEnv)).toBe("off");
    expect(chromeSandboxFromEnv({} as unknown as NodeJS.ProcessEnv)).toBe("unless-root");
  });

  it("keeps shared memory use off /dev/shm for small container defaults", () => {
    expect(lockedChromeArgs("x:1", { isRoot: false, sandbox: "unless-root" })).toContain("--disable-dev-shm-usage");
  });

  it("draws WebGL with lavapipe through Vulkan when asked, keeping SwiftShader as the fallback", () => {
    const args = lockedChromeArgs("x:1", { gl: "vulkan" });
    expect(args).toContain("--use-angle=vulkan");
    expect(args).toContain("--enable-unsafe-swiftshader");
    expect(args).toContain("--disable-gpu-compositing");
    expect(args).not.toContain("--use-angle=swiftshader");
  });

  it("picks the renderer from PLAYTEST_GL, else lavapipe when its driver is installed", () => {
    const env = (value?: string) => ({ PLAYTEST_GL: value }) as unknown as NodeJS.ProcessEnv;
    expect(chromeGlFromEnv(env("swiftshader"), () => true)).toBe("swiftshader");
    expect(chromeGlFromEnv(env("vulkan"), () => false)).toBe("vulkan");
    expect(chromeGlFromEnv(env(), () => false)).toBe("swiftshader");
    expect(chromeGlFromEnv(env(), () => true)).toBe(process.platform === "linux" ? "vulkan" : "swiftshader");
  });

  it("keeps caller flags", () => {
    expect(lockedChromeArgs("x:1", { extra: ["--mute-audio"] })).toContain("--mute-audio");
  });
});

describe("findChrome", () => {
  it("ignores a configured path that doesn't exist", () => {
    const found = findChrome("/nope/chrome");
    expect(found === null || found !== "/nope/chrome").toBe(true);
  });
});
