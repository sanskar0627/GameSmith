import { afterEach, beforeEach, describe, expect, it } from "vitest";

type FakeElement = {
  style: { cssText: string };
  textContent: string;
  children: FakeElement[];
  appendChild: (child: FakeElement) => FakeElement;
  addEventListener: () => void;
};

function fakeElement(): FakeElement {
  const el: FakeElement = {
    style: { cssText: "" },
    textContent: "",
    children: [],
    appendChild: (child) => {
      el.children.push(child);
      return child;
    },
    addEventListener: () => {},
  };
  return el;
}

const saved = { window: globalThis.window, document: globalThis.document, matchMedia: globalThis.matchMedia };

beforeEach(() => {
  Object.assign(globalThis, {
    window: { addEventListener: () => {}, innerWidth: 390, innerHeight: 844 },
    document: { createElement: () => fakeElement(), body: fakeElement() },
    matchMedia: () => ({ matches: true }),
  });
});

afterEach(() => {
  Object.assign(globalThis, saved);
});

describe("kit touch controls", () => {
  it("sit under the game's menus so menu buttons stay tappable", async () => {
    const { Input } = await import("@/sandbox/template/files/src/kit/input");
    const input = new Input({ touch: { stick: true, buttons: ["action"] } });
    const root = input.touchUI as unknown as FakeElement;
    const z = Number(/z-index:(\d+)/.exec(root.style.cssText)?.[1]);
    expect(z).toBeLessThan(10);
  });

  it("shows whole button labels and accepts custom ones", async () => {
    const { Input } = await import("@/sandbox/template/files/src/kit/input");
    const input = new Input({ touch: { buttons: ["action", "boost"], labels: { action: "Jump" } } });
    const root = input.touchUI as unknown as FakeElement;
    expect(root.children.map((c) => c.textContent)).toEqual(["JUMP", "BOOST"]);
    const plain = new Input({ touch: { buttons: ["action"] } }).touchUI as unknown as FakeElement;
    expect(plain.children[0]?.textContent).toBe("ACTION");
  });
});
