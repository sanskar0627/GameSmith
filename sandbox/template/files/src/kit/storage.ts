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
    if (window[name]) return;
  } catch {
  }
  try {
    Object.defineProperty(window, name, { value: memoryStorage(), configurable: true, enumerable: true });
  } catch {
  }
}

ensure("localStorage");
ensure("sessionStorage");

export {};
