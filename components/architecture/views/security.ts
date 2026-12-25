import type { Band, FlowView, Placement, Wire } from "../types";

const ROW = 112;
const TOP = 16;

function row(index: number, id: string, label: string, ids: string[], width: number): { band: Band; parts: Placement[]; wires: Wire[] } {
  const y = TOP + index * ROW;
  const gap = ids.length > 5 ? 20 : 28;
  const parts = ids.map((part, i) => ({ id: part, x: 24 + i * (width + gap), y: y + 32, w: width, h: 64 }));
  const wires = ids.slice(1).map((part, i) => ({ a: ids[i], b: part }));
  return { band: { id, x: 8, y, w: 1024, h: 104, label }, parts, wires };
}

const rows = [
  row(0, "edge", "At the edge", ["tls", "hosts", "origin", "limits"], 176),
  row(1, "request", "On every request", ["session", "user", "access", "ownersql", "notfound"], 176),
  row(2, "keys", "Your API keys", ["verify", "seal", "stored", "open"], 176),
  row(3, "money", "Money", ["signed", "signature", "once", "apply"], 176),
  row(4, "code", "Around game code", ["frame", "secret", "network", "privileges", "gvisor", "caps"], 148),
];

export const securityView: FlowView = {
  kind: "flow",
  id: "security",
  title: "Security",
  summary: "Where trust is checked: at the edge, on every request, around saved keys, on money, and in layers around game code.",
  tour: "Five walls, one at a time",
  width: 1040,
  height: 600,
  root: "walls",
  parts: {
    tls: {
      title: "TLS and HSTS",
      role: "Caddy, HTTPS only",
      icon: "lock",
      detail: {
        kind: "Edge",
        what: "Caddy on the VM serves only HTTPS, with strict transport security and no server headers.",
        why: "Nothing travels in the clear, and browsers won't fall back to plain HTTP.",
        talks: ["hosts"],
        file: "deploy/Caddyfile.gamesmith",
      },
    },
    hosts: {
      title: "Two hostnames",
      role: "App and play apart",
      icon: "network",
      detail: {
        kind: "Edge",
        what: "The app lives on gamesmith.sanskarshukla.com. Previews and published games live on play-gamesmith.sanskarshukla.com.",
        why: "A sibling hostname, not a subdomain, so game code can never read or set GameSmith cookies.",
        talks: ["tls", "origin"],
        file: "deploy/vm/env.example",
      },
    },
    origin: {
      title: "Origin check",
      role: "Same-site writes",
      icon: "shield",
      detail: {
        kind: "Edge",
        what: "State-changing API requests must come from the app's own origin.",
        why: "Another site can't make your browser change your games behind your back.",
        talks: ["hosts", "limits"],
        file: "lib/server/csrf.ts",
      },
    },
    limits: {
      title: "Rate limits",
      role: "Shared in Redis",
      icon: "chart",
      detail: {
        kind: "Edge",
        what: "Sliding window limits on run starts, sandbox starts, key saves and downloads.",
        why: "They live in Redis, so they hold across every app and worker process.",
        talks: ["origin"],
        file: "lib/server/rate-limit.ts",
      },
    },
    session: {
      title: "Clerk session",
      role: "Attached only",
      icon: "user",
      detail: {
        kind: "Request",
        what: "proxy.ts runs Clerk's middleware to attach the session, and that's all.",
        why: "Path matching can drift from how Next.js routes requests, so it is never the security boundary.",
        talks: ["user"],
        file: "proxy.ts",
      },
    },
    user: {
      title: "Who are you",
      role: "requireUser",
      icon: "user",
      detail: {
        kind: "Request",
        what: "Pages redirect to sign in. APIs and actions answer 401.",
        why: "Every private page, handler and action calls this itself.",
        talks: ["session", "access"],
        file: "lib/auth.ts",
      },
    },
    access: {
      title: "May you",
      role: "requireGameAccess",
      icon: "shield",
      detail: {
        kind: "Request",
        what: "Reading needs the owner, or a game shared by link. Writing needs the owner.",
        why: "Sandboxes, files, runs and downloads are owner only.",
        talks: ["user", "ownersql"],
        file: "lib/server/games/access.ts",
      },
    },
    ownersql: {
      title: "Owner in SQL",
      role: "One statement",
      icon: "postgres",
      detail: {
        kind: "Request",
        what: "Writes include owner_id in the UPDATE itself.",
        why: "Check then write leaves a gap where ownership can change. One statement has no gap.",
        talks: ["access", "notfound"],
        file: "lib/server/games/queries.ts",
      },
    },
    notfound: {
      title: "404, never 403",
      role: "Same for missing",
      icon: "deny",
      detail: {
        kind: "Request",
        what: "Someone else's game, a private one, a deleted one and one that never existed all answer 404.",
        why: "A 403 would confirm the game exists. A 404 tells a prober nothing.",
        talks: ["ownersql"],
        file: "lib/server/games/access.ts",
      },
    },
    verify: {
      title: "Verify first",
      role: "One free call",
      icon: "key",
      detail: {
        kind: "Keys",
        what: "Saving a key makes one free read-only call to the provider. A rejected key is never stored.",
        why: "Logging of server action arguments is off, so a key never lands in a terminal.",
        talks: ["seal"],
        file: "lib/ai/verify.ts",
      },
    },
    seal: {
      title: "AES-256-GCM",
      role: "Bound to you",
      icon: "lock",
      detail: {
        kind: "Keys",
        what: "Encrypted with the newest key in a versioned keyring, bound to your user id and the provider.",
        why: "A row copied to another account fails to decrypt, and the master key can rotate without downtime.",
        talks: ["verify", "stored"],
        file: "lib/crypto/keyring.ts",
      },
    },
    stored: {
      title: "provider_keys",
      role: "Only last4 shown",
      icon: "table",
      mono: true,
      detail: {
        kind: "Keys",
        what: "Ciphertext, IV, tag and keyring version. One row per user and provider.",
        why: "The browser only ever sees the last four characters.",
        talks: ["seal", "open"],
        file: "lib/server/keys.ts",
      },
    },
    open: {
      title: "Open per run",
      role: "In the worker only",
      icon: "worker",
      detail: {
        kind: "Keys",
        what: "The worker decrypts the key for one run and puts it in a request header to the provider.",
        why: "Keys never go on the queue, into a stream, or to the browser.",
        talks: ["stored"],
        file: "lib/server/ai/access.ts",
      },
    },
    signed: {
      title: "Signed delivery",
      role: "Clerk and Polar",
      icon: "webhook",
      detail: {
        kind: "Money",
        what: "Both services sign every webhook delivery and retry on errors.",
        why: "A missing secret answers 503, so nothing is processed unverified.",
        talks: ["signature"],
        file: "app/api/webhooks/polar/route.ts",
      },
    },
    signature: {
      title: "Check signature",
      role: "Before the body",
      icon: "shield",
      detail: {
        kind: "Money",
        what: "Svix for Clerk, Standard Webhooks for Polar. A bad signature is refused before the body is trusted.",
        why: "Anyone can send a request to a webhook URL. Only the service can sign it.",
        talks: ["signed", "once"],
        file: "lib/server/webhooks/polar.ts",
      },
    },
    once: {
      title: "Record once",
      role: "Retries do nothing",
      icon: "check",
      detail: {
        kind: "Money",
        what: "The delivery id is written in the same transaction as the change. A repeat changes nothing.",
        why: "Payment providers retry. Without this, a retry could grant sparks twice.",
        talks: ["signature", "apply"],
        file: "lib/server/webhooks/polar.ts",
      },
    },
    apply: {
      title: "Wallet + ledger",
      role: "One transaction",
      icon: "money",
      detail: {
        kind: "Money",
        what: "Sparks land in the wallet with a ledger row, after locking the wallet row. Balances can never go below zero.",
        why: "TLA+ and Alloy models check the run and sparks logic for races that would lose money.",
        talks: ["once"],
        facts: ["Run bash formal/run.sh to check the models"],
        file: "formal/README.md",
      },
    },
    frame: {
      title: "Walled frame",
      role: "No same-origin",
      icon: "frame",
      detail: {
        kind: "Game code",
        what: "The preview iframe allows scripts but not same-origin, and messages from it are checked against their source.",
        why: "The game can't read the app's cookies, storage or page.",
        talks: ["secret"],
        file: "components/workspace/preview/preview-panel.tsx",
      },
    },
    secret: {
      title: "Secret URL",
      role: "New every start",
      icon: "key",
      detail: {
        kind: "Game code",
        what: "Previews load from /p/<game>-<secret>/ with a fresh secret each time the sandbox starts. Only the app may frame them.",
        why: "Only someone holding the current address can load a preview.",
        talks: ["frame", "network"],
        file: "sandbox/manager/src/proxy.ts",
      },
    },
    network: {
      title: "No network",
      role: "Internal only",
      icon: "network",
      detail: {
        kind: "Game code",
        what: "Each sandbox sits alone on an internal Docker network: no internet, no host, no database, no other sandbox.",
        why: "Nothing leaves and nothing is downloaded. Dependencies are baked into the image.",
        talks: ["secret", "privileges"],
        file: "sandbox/manager/src/driver.ts",
      },
    },
    privileges: {
      title: "No privileges",
      role: "Read-only root",
      icon: "lock",
      detail: {
        kind: "Game code",
        what: "Runs as the node user with every Linux capability dropped, no new privileges and a read-only root. Only /workspace and a small noexec /tmp can be written.",
        why: "There is nothing to escalate to.",
        talks: ["network", "gvisor"],
        file: "sandbox/manager/src/driver.ts",
      },
    },
    gvisor: {
      title: "Own kernel",
      role: "gVisor runsc",
      icon: "kernel",
      detail: {
        kind: "Game code",
        what: "In production each sandbox runs under gVisor, which answers system calls in user space instead of the host kernel.",
        why: "A kernel bug in the container doesn't reach the host. The manager refuses to start without it when required.",
        talks: ["privileges", "caps"],
        file: "sandbox/manager/src/config.ts",
      },
    },
    caps: {
      title: "Hard limits",
      role: "1 GB, 1 CPU",
      icon: "cpu",
      detail: {
        kind: "Game code",
        what: "1 GB of memory with no swap, one CPU, 256 processes and a 64 MB /tmp.",
        why: "A fork bomb hits the process limit and an endless loop gets one CPU.",
        talks: ["gvisor"],
        file: "sandbox/manager/src/driver.ts",
      },
    },
  },
  scenes: [
    {
      id: "walls",
      title: "Security",
      bands: rows.map((r) => r.band),
      parts: rows.flatMap((r) => r.parts),
      wires: rows.flatMap((r) => r.wires),
    },
  ],
  steps: [
    {
      title: "Five walls",
      text: "Each row is one wall, read left to right. They don't depend on each other: if one fails, the others still hold.",
      scene: "walls",
    },
    {
      title: "At the edge",
      text: "Caddy serves only HTTPS. The app and the games live on two sibling hostnames, writes must come from the app's own origin, and busy actions are rate limited in Redis.",
      scene: "walls",
      file: "deploy/Caddyfile.gamesmith",
      hops: [
        { from: "tls", to: "hosts", label: "HTTPS" },
        { from: "hosts", to: "origin", label: "app origin" },
        { from: "origin", to: "limits", label: "within limits" },
      ],
    },
    {
      title: "Checked at the resource",
      text: "Middleware only attaches the session. Then each handler asks who you are, whether you may, and writes with the owner check inside the SQL statement. Anything else is a 404.",
      why: "A check that sits next to the data can't be skipped by a URL nobody thought of.",
      scene: "walls",
      file: "lib/server/games/access.ts",
      hops: [
        { from: "session", to: "user", label: "session" },
        { from: "user", to: "access", label: "game id, user id" },
        { from: "access", to: "ownersql", label: "AND owner_id = $2" },
        { from: "ownersql", to: "notfound", label: "0 rows" },
      ],
    },
    {
      title: "Your keys stay sealed",
      text: "A key is checked with the provider, encrypted bound to you, and stored with only its last four characters visible. The worker opens it for one run.",
      scene: "walls",
      file: "lib/crypto/keyring.ts",
      hops: [
        { from: "verify", to: "seal", label: "valid key" },
        { from: "seal", to: "stored", label: "ciphertext" },
        { from: "stored", to: "open", label: "one run" },
      ],
    },
    {
      title: "Money moves once",
      text: "A signed webhook is verified, recorded once, and only then changes the wallet and ledger in one transaction.",
      scene: "walls",
      file: "lib/server/webhooks/polar.ts",
      hops: [
        { from: "signed", to: "signature", label: "order.paid" },
        { from: "signature", to: "once", label: "valid" },
        { from: "once", to: "apply", label: "new delivery" },
      ],
    },
    {
      title: "Walls around game code",
      text: "A model wrote this code from a stranger's prompt, so every layer assumes it is hostile: a walled frame, a secret address, no network, no privileges, its own kernel and hard limits.",
      scene: "walls",
      file: "sandbox/README.md",
      hops: [
        { from: "frame", to: "secret", label: "opaque origin" },
        { from: "secret", to: "network", label: "current secret" },
        { from: "network", to: "privileges", label: "no way out" },
        { from: "privileges", to: "gvisor", label: "nothing to grab" },
        { from: "gvisor", to: "caps", label: "own kernel" },
      ],
    },
  ],
};
