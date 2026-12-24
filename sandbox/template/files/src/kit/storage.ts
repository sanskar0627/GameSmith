/**
 * Web storage that never throws. GameSmith shows games in sandboxed iframes
 * (the workspace preview and the published play page), where the page has an
 * opaque origin and even reading `localStorage` throws a SecurityError. When
 * that happens, an in-memory Storage is installed in its place, so games that
 * keep a best score or settings keep running (values last for the session).
 * Imported for its side effect, first, by the kit.
 */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => (data.has(String(key)) ? data.get(String(key))! : null),
    key: (index: number) => [...data.keys()][index] ?? null,
    removeItem: (key: string) => void data.delete(String(key)),
    setItem: (key: string, value: string) => void data.set(String(key), String(value)),
  };
}

function ensure(name: "localStorage" | "sessionStorage") {
  if (typeof window === "undefined") return;
  try {
    // Reading the property is what throws in an opaque origin.
    if (window[name]) return;
  } catch {
    /* blocked: replace it below */
  }
  try {
    Object.defineProperty(window, name, { value: memoryStorage(), configurable: true, enumerable: true });
  } catch {
    /* not replaceable here; callers still guard */
  }
}

ensure("localStorage");
ensure("sessionStorage");

export {};
