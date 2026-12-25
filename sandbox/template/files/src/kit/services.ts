export type ServicesMode = "online" | "local";
export type LeaderboardWindow = "daily" | "weekly" | "all";
export type ServicesPlatform = "web" | "android" | "ios";

export type ServicesConfig = { api: string; game: string; key: string; platform: ServicesPlatform };

export type ServicesPlayer = { id: string; name: string; named: boolean };

export type ScoreEntry = { rank: number; playerId: string; name: string; score: number; at: string; me: boolean };

export type ScoreResult = { accepted: boolean; queued: boolean; best: number; newBest: boolean; rank: number | null; dailyRank: number | null; error?: string };

export type Achievement = { id: string; title: string; description: string; unlocked: boolean; unlockedAt: string | null };

export type SaveResult = { ok: boolean; version: number; queued: boolean; conflict?: { data: unknown; version: number } };

export type DailyChallenge = { date: string; seed: number };

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type ServicesOptions = {
  config?: ServicesConfig | null;
  fetch?: FetchLike;
  storage?: KeyValueStore;
  now?: () => number;
  autoFlush?: boolean;
};

type QueueItem = { path: string; body: Record<string, unknown>; tries: number; kind: "score" | "events" | "save" };

type GameEvent =
  | { type: "session_end"; at: number }
  | { type: "level_start" | "level_complete" | "level_fail"; level: string; at: number }
  | { type: "custom"; name: string; value?: number; at: number };

const META_NAME = "gamesmith-services";
const BRIDGE = "gamesmith:storage";
const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const MAX_QUEUE = 200;
const EVENT_FLUSH_MS = 10_000;
const EVENT_BATCH = 20;

function randomId(bytes = 16): string {
  const data = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(data);
  let text = "";
  for (const byte of data) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function slug(value: string | number): string {
  return String(value).trim().slice(0, 40);
}

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function readServicesConfig(doc: Document | undefined = globalThis.document): ServicesConfig | null {
  const content = doc?.querySelector<HTMLMetaElement>(`meta[name="${META_NAME}"]`)?.content;
  if (!content) return null;
  try {
    const value = JSON.parse(content) as Partial<ServicesConfig>;
    if (typeof value.api !== "string" || typeof value.game !== "string" || typeof value.key !== "string") return null;
    const platform = value.platform === "android" || value.platform === "ios" ? value.platform : "web";
    return { api: value.api.replace(/\/$/, ""), game: value.game, key: value.key, platform };
  } catch {
    return null;
  }
}

export function memoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    get: async (key) => map.get(key) ?? null,
    set: async (key, value) => {
      map.set(key, value);
    },
  };
}

function opaqueOrigin(): boolean {
  return typeof globalThis.origin === "string" && globalThis.origin === "null";
}

function localStore(): KeyValueStore | null {
  if (opaqueOrigin()) return null;
  try {
    const storage = globalThis.localStorage;
    const probe = "__gs_probe";
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return {
      get: async (key) => storage.getItem(key),
      set: async (key, value) => {
        try {
          storage.setItem(key, value);
        } catch {
          return;
        }
      },
    };
  } catch {
    return null;
  }
}

type PreferencesPlugin = {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
};

function capacitorStore(): KeyValueStore | null {
  const preferences = (globalThis as { Capacitor?: { Plugins?: { Preferences?: PreferencesPlugin } } }).Capacitor?.Plugins?.Preferences;
  if (!preferences) return null;
  return {
    get: async (key) => (await preferences.get({ key })).value,
    set: async (key, value) => preferences.set({ key, value }),
  };
}

function bridgeStore(fallback: KeyValueStore): KeyValueStore | null {
  if (typeof window === "undefined" || window.parent === window) return null;
  const pending = new Map<string, (value: string | null) => void>();
  let markReady: (value: boolean) => void = () => {};
  const ready = new Promise<boolean>((resolve) => {
    markReady = resolve;
  });
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const data = event.data as { type?: string; id?: string; value?: string | null } | null;
    if (!data || data.type !== `${BRIDGE}:result` || typeof data.id !== "string") return;
    markReady(true);
    pending.get(data.id)?.(typeof data.value === "string" ? data.value : null);
    pending.delete(data.id);
  });
  const ping = setInterval(() => window.parent.postMessage({ type: BRIDGE, id: "ping", op: "get", key: "__ping" }, "*"), 250);
  window.parent.postMessage({ type: BRIDGE, id: "ping", op: "get", key: "__ping" }, "*");
  const giveUp = setTimeout(() => markReady(false), 10_000);
  void ready.then(() => {
    clearInterval(ping);
    clearTimeout(giveUp);
  });
  const ask = (message: Record<string, unknown>) =>
    new Promise<string | null | undefined>((resolve) => {
      const id = randomId(8);
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve(undefined);
      }, 2000);
      pending.set(id, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
      window.parent.postMessage({ type: BRIDGE, id, ...message }, "*");
    });
  return {
    async get(key) {
      if (!(await ready)) return fallback.get(key);
      const value = await ask({ op: "get", key });
      return value === undefined ? fallback.get(key) : value;
    },
    async set(key, value) {
      await fallback.set(key, value);
      if (await ready) await ask({ op: "set", key, value });
    },
  };
}

export function defaultStore(): KeyValueStore {
  const memory = memoryStore();
  return capacitorStore() ?? localStore() ?? bridgeStore(memory) ?? memory;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(typeof body.error === "string" ? body.error : `HTTP ${status}`);
  }
}

export class Services {
  readonly mode: ServicesMode;
  player: ServicesPlayer = { id: "local", name: "You", named: false };
  boards: { id: string; title: string; order: "asc" | "desc"; unit: string }[] = [];
  private readonly config: ServicesConfig | null;
  private readonly fetcher: FetchLike;
  private readonly store: KeyValueStore;
  private readonly now: () => number;
  private token: string | null = null;
  private opening: Promise<void> | null = null;
  private events: GameEvent[] = [];
  private queue: QueueItem[] = [];
  private queueLoad: Promise<void> | null = null;
  private flushing: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffMs = 2000;
  private ended = false;
  private saveVersions = new Map<string, number>();

  constructor(options: ServicesOptions = {}) {
    this.config = options.config === undefined ? readServicesConfig() : options.config;
    this.mode = this.config ? "online" : "local";
    this.fetcher = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.store = options.storage ?? defaultStore();
    this.now = options.now ?? Date.now;
    if (options.autoFlush !== false && typeof window !== "undefined" && this.config) {
      setInterval(() => void this.flush(), EVENT_FLUSH_MS);
      window.addEventListener("online", () => void this.flush());
      window.addEventListener("pagehide", () => this.end());
      window.addEventListener("pageshow", (event) => {
        if (event.persisted) this.resume();
      });
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") void this.flush(true);
      });
    }
  }

  private key(name: string) {
    return `gs:${this.config?.game ?? "local"}:${name}`;
  }

  private async readJson<T>(name: string, fallback: T): Promise<T> {
    try {
      const raw = await this.store.get(this.key(name));
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  }

  private writeJson(name: string, value: unknown) {
    return this.store.set(this.key(name), JSON.stringify(value)).catch(() => {});
  }

  private async deviceId(): Promise<string> {
    const existing = await this.store.get(this.key("device")).catch(() => null);
    if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing;
    const id = randomId(16);
    await this.store.set(this.key("device"), id).catch(() => {});
    return id;
  }

  ready(): Promise<void> {
    this.opening ??= this.open().catch(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private loadQueue(): Promise<void> {
    this.queueLoad ??= this.readJson<QueueItem[]>("queue", []).then((stored) => {
      this.queue = [...(Array.isArray(stored) ? stored : []), ...this.queue].slice(-MAX_QUEUE);
    });
    return this.queueLoad;
  }

  private async open() {
    if (!this.config) {
      const local = await this.readJson<{ name?: string }>("player", {});
      this.player = { id: "local", name: local.name ?? "You", named: Boolean(local.name) };
      return;
    }
    const cached = await this.readJson<ServicesPlayer | null>("player", null);
    if (cached) this.player = cached;
    const result = await this.request("/session", { key: this.config.key, deviceId: await this.deviceId(), platform: this.config.platform });
    this.token = String(result.token);
    this.player = result.player as ServicesPlayer;
    this.boards = ((result.config as { boards?: Services["boards"] } | undefined)?.boards ?? []).slice();
    await this.writeJson("player", this.player);
    void this.flush();
  }

  private async request(path: string, body: Record<string, unknown>, keepalive = false): Promise<Record<string, unknown>> {
    const config = this.config!;
    const response = await this.fetcher(`${config.api}/${config.game}${path}`, {
      method: "POST",
      headers: { "content-type": "text/plain;charset=UTF-8" },
      body: JSON.stringify(this.token && path !== "/session" ? { ...body, token: this.token } : body),
      keepalive,
      credentials: "omit",
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) throw new HttpError(response.status, data);
    return data;
  }

  private async get(path: string): Promise<Record<string, unknown>> {
    const config = this.config!;
    const sep = path.includes("?") ? "&" : "?";
    const response = await this.fetcher(`${config.api}/${config.game}${path}${sep}key=${encodeURIComponent(config.key)}`, { credentials: "omit" });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) throw new HttpError(response.status, data);
    return data;
  }

  private async authed(path: string, body: Record<string, unknown>, keepalive = false) {
    await this.ready();
    if (!this.token) throw new HttpError(0, { error: "offline" });
    try {
      return await this.request(path, body, keepalive);
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) {
        this.token = null;
        this.opening = null;
        await this.ready();
        if (!this.token) throw error;
        return this.request(path, body, keepalive);
      }
      throw error;
    }
  }

  private retryable(error: unknown) {
    return !(error instanceof HttpError) || error.status === 0 || error.status === 429 || error.status >= 500;
  }

  private async enqueue(item: Omit<QueueItem, "tries">) {
    await this.loadQueue();
    this.queue.push({ ...item, tries: 0 });
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    await this.writeJson("queue", this.queue);
    this.scheduleRetry();
  }

  private scheduleRetry() {
    if (this.retryTimer || typeof setTimeout === "undefined") return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flush();
    }, this.backoffMs);
    this.backoffMs = Math.min(60_000, this.backoffMs * 2);
  }

  flush(keepalive = false): Promise<void> {
    if (!this.config) return Promise.resolve();
    this.flushing ??= this.drain(keepalive).finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async drain(keepalive: boolean) {
    await this.loadQueue();
    for (;;) {
      if (this.events.length) {
        const events = this.events.splice(0, this.events.length);
        for (let i = 0; i < events.length; i += 50) {
          this.queue.push({ kind: "events", path: "/events", body: { batch: randomId(12), events: events.slice(i, i + 50) }, tries: 0 });
        }
        await this.writeJson("queue", this.queue);
      }
      const item = this.queue[0];
      if (!item) return;
      await this.ready();
      if (!this.token) {
        this.scheduleRetry();
        return;
      }
      try {
        await this.authed(item.path, item.body, keepalive);
        this.backoffMs = 2000;
      } catch (error) {
        if (this.retryable(error) && item.tries < 20) {
          item.tries++;
          await this.writeJson("queue", this.queue);
          this.scheduleRetry();
          return;
        }
      }
      this.queue = this.queue.filter((q) => q !== item);
      await this.writeJson("queue", this.queue);
    }
  }

  private localBest(board: string) {
    return this.readJson<{ score: number; at: string }[]>(`scores:${board}`, []);
  }

  async submitScore(score: number, board = "main"): Promise<ScoreResult> {
    if (!Number.isFinite(score) || !ID.test(board)) return { accepted: false, queued: false, best: score, newBest: false, rank: null, dailyRank: null, error: "Invalid score or board" };
    const order = this.boards.find((b) => b.id === board)?.order ?? "desc";
    const history = await this.localBest(board);
    const better = (a: number, b: number) => (order === "desc" ? a > b : a < b);
    const previous = history[0]?.score;
    history.push({ score, at: new Date(this.now()).toISOString() });
    history.sort((a, b) => (order === "desc" ? b.score - a.score : a.score - b.score));
    await this.writeJson(`scores:${board}`, history.slice(0, 10));
    const localResult: ScoreResult = {
      accepted: true,
      queued: false,
      best: history[0]!.score,
      newBest: previous === undefined || better(score, previous),
      rank: history.findIndex((h) => h.score === score) + 1,
      dailyRank: null,
    };
    if (!this.config) return localResult;
    const body = { board, score, nonce: randomId(12) };
    try {
      const result = await this.authed("/scores", body);
      return {
        accepted: true,
        queued: false,
        best: Number(result.best),
        newBest: Boolean(result.newBest),
        rank: Number(result.rank),
        dailyRank: Number(result.dailyRank),
      };
    } catch (error) {
      if (this.retryable(error)) {
        await this.enqueue({ kind: "score", path: "/scores", body });
        return { ...localResult, queued: true, rank: null };
      }
      return { ...localResult, accepted: false, rank: null, error: error instanceof Error ? error.message : "Rejected" };
    }
  }

  async leaderboard(board = "main", options: { window?: LeaderboardWindow; limit?: number } = {}): Promise<ScoreEntry[]> {
    const window = options.window ?? "all";
    const count = Math.max(1, Math.min(100, options.limit ?? 10));
    if (this.config) {
      try {
        await this.ready();
        const result = await this.get(`/leaderboards/${encodeURIComponent(board)}?window=${window}&limit=${count}`);
        const entries = (result.entries as Omit<ScoreEntry, "me">[] | undefined) ?? [];
        return entries.map((e) => ({ ...e, me: e.playerId === this.player.id }));
      } catch {
        return [];
      }
    }
    const history = await this.localBest(board);
    return history.slice(0, count).map((h, i) => ({ rank: i + 1, playerId: "local", name: this.player.name, score: h.score, at: h.at, me: true }));
  }

  async save(data: unknown, slot = "main", options: { force?: boolean } = {}): Promise<SaveResult> {
    const force = options.force ?? true;
    await this.writeJson(`save:${slot}`, data);
    if (!this.config) return { ok: true, version: 0, queued: false };
    const version = this.saveVersions.get(slot) ?? (await this.syncVersion(slot));
    try {
      const result = await this.authed("/saves", { op: "write", slot, data, version });
      this.saveVersions.set(slot, Number(result.version));
      return { ok: true, version: Number(result.version), queued: false };
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) {
        const current = error.body.current as { data: unknown; version: number };
        this.saveVersions.set(slot, current.version);
        if (!force) return { ok: false, version: current.version, queued: false, conflict: current };
        return this.save(data, slot, { force: false });
      }
      if (this.retryable(error)) {
        this.saveVersions.delete(slot);
        await this.enqueue({ kind: "save", path: "/saves", body: { op: "write", slot, data, version } });
        return { ok: true, version, queued: true };
      }
      return { ok: false, version, queued: false };
    }
  }

  private async syncVersion(slot: string): Promise<number> {
    try {
      const result = await this.authed("/saves", { op: "read", slot });
      const version = Number(result.version) || 0;
      this.saveVersions.set(slot, version);
      return version;
    } catch {
      return 0;
    }
  }

  async load<T = unknown>(slot = "main"): Promise<T | null> {
    const local = await this.readJson<T | null>(`save:${slot}`, null);
    if (!this.config) return local;
    try {
      const result = await this.authed("/saves", { op: "read", slot });
      this.saveVersions.set(slot, Number(result.version) || 0);
      if (result.data === null || result.data === undefined) return local;
      await this.writeJson(`save:${slot}`, result.data);
      return result.data as T;
    } catch {
      return local;
    }
  }

  async unlock(id: string): Promise<boolean> {
    if (!ID.test(id)) return false;
    const local = await this.readJson<Record<string, string>>("achievements", {});
    const fresh = !local[id];
    if (fresh) {
      local[id] = new Date(this.now()).toISOString();
      await this.writeJson("achievements", local);
    }
    if (!this.config) return fresh;
    try {
      const result = await this.authed("/achievements", { op: "unlock", id });
      return Boolean(result.new);
    } catch {
      return fresh;
    }
  }

  async achievements(): Promise<Achievement[]> {
    const local = await this.readJson<Record<string, string>>("achievements", {});
    if (this.config) {
      try {
        const result = await this.authed("/achievements", { op: "list" });
        return (result.achievements as Achievement[]) ?? [];
      } catch {
        return [];
      }
    }
    return Object.entries(local).map(([id, at]) => ({ id, title: id, description: "", unlocked: true, unlockedAt: at }));
  }

  async setName(name: string | null): Promise<{ ok: boolean; error?: string; name: string }> {
    if (!this.config) {
      const clean = name?.trim().slice(0, 20) || null;
      this.player = { ...this.player, name: clean ?? "You", named: Boolean(clean) };
      await this.writeJson("player", { name: clean ?? undefined });
      return { ok: true, name: this.player.name };
    }
    try {
      const result = await this.authed("/player", { name });
      this.player = result.player as ServicesPlayer;
      await this.writeJson("player", this.player);
      return { ok: true, name: this.player.name };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Could not change the name", name: this.player.name };
    }
  }

  async daily(): Promise<DailyChallenge> {
    const date = new Date(this.now()).toISOString().slice(0, 10);
    if (this.config) {
      try {
        const result = await this.get("/daily");
        return { date: String(result.date), seed: Number(result.seed) };
      } catch {
        return { date, seed: hashSeed(`${this.config.game}:${date}`) };
      }
    }
    return { date, seed: hashSeed(`local:${date}`) };
  }

  track(name: string, value?: number) {
    if (!ID.test(name)) return;
    this.push({ type: "custom", name, ...(Number.isFinite(value) ? { value } : {}), at: this.now() });
  }

  levelStart(level: string | number) {
    this.push({ type: "level_start", level: slug(level), at: this.now() });
  }

  levelComplete(level: string | number) {
    this.push({ type: "level_complete", level: slug(level), at: this.now() });
  }

  levelFail(level: string | number) {
    this.push({ type: "level_fail", level: slug(level), at: this.now() });
  }

  end() {
    if (this.ended || !this.config) return;
    this.ended = true;
    this.push({ type: "session_end", at: this.now() });
    if (!this.token || this.flushing) {
      void this.flush(true);
      return;
    }
    const events = this.events.splice(0, this.events.length).slice(-50);
    const config = this.config;
    void this.fetcher(`${config.api}/${config.game}/events`, {
      method: "POST",
      headers: { "content-type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ token: this.token, batch: randomId(12), events }),
      keepalive: true,
      credentials: "omit",
    }).catch(() => {
      this.events.unshift(...events);
      void this.flush(true);
    });
  }

  resume() {
    if (!this.ended) return;
    this.ended = false;
    this.token = null;
    this.opening = null;
    void this.ready();
  }

  pendingEvents() {
    return this.events.length;
  }

  pendingQueue() {
    return this.queue.length;
  }

  private push(event: GameEvent) {
    if (!this.config || (this.ended && event.type !== "session_end")) return;
    void this.ready();
    this.events.push(event);
    if (this.events.length >= EVENT_BATCH) void this.flush();
  }
}

let shared: Services | null = null;

export function createServices(options: ServicesOptions = {}): Services {
  return new Services(options);
}

export function getServices(): Services {
  shared ??= new Services();
  return shared;
}

export const services = new Proxy({} as Services, {
  get(_target, property) {
    const instance = getServices();
    const value = Reflect.get(instance, property, instance) as unknown;
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(instance) : value;
  },
});

export function startAutomaticSession(doc: Document | undefined = globalThis.document): boolean {
  if (!readServicesConfig(doc)) return false;
  void getServices().ready();
  return true;
}

startAutomaticSession();
