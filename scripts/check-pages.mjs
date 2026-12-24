// Opens GameSmith's public pages on a running copy and checks what a visitor
// (and a search engine) gets: status, title and description, share image,
// security headers, sign-in redirects, health, and that the game host serves
// nothing of the app.
//
//   node scripts/check-pages.mjs https://gamesmith.example https://play-gamesmith.example
//   node scripts/check-pages.mjs http://localhost:3000 --no-deps   (no database, Redis or sandboxes)
//
// Exits 1 and lists every problem when something is off.
const args = process.argv.slice(2);
const noDeps = args.includes("--no-deps");
const [appArg = "http://localhost:3000", playArg] = args.filter((a) => !a.startsWith("--"));
const app = appArg.replace(/\/+$/, "");
const play = playArg?.replace(/\/+$/, "");
const problems = [];
let checks = 0;

const check = (ok, message) => {
  checks += 1;
  if (!ok) problems.push(message);
};

const open = (url, init = {}) =>
  fetch(url, {
    redirect: "manual",
    ...init,
    headers: { "User-Agent": "Mozilla/5.0 (compatible; GameSmith page check)", ...init.headers },
    signal: AbortSignal.timeout(30_000),
  });

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const up = await open(`${app}/api/health/live`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`${app} did not start`);
}

const decode = (text = "") =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

function readHead(html) {
  const meta = {};
  for (const [tag] of html.matchAll(/<meta\s[^>]*>/g)) {
    const attrs = Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, k, v]) => [k.toLowerCase(), decode(v)]));
    const key = attrs.name ?? attrs.property;
    if (key) meta[key] = attrs.content ?? "";
  }
  const titles = [...html.matchAll(/<title>([^<]*)<\/title>/g)].map(([, t]) => decode(t));
  return { meta, titles };
}

await waitForServer();

// --- The landing page ---------------------------------------------------------
const home = await open(`${app}/`);
check(home.status === 200, `/ answered ${home.status}`);
const homeHtml = await home.text();
const { meta, titles } = readHead(homeHtml);
check(titles.length === 1 && titles[0].length > 0 && titles[0].length <= 65, `/ needs one title of at most 65 characters (got ${JSON.stringify(titles)})`);
const description = meta.description ?? "";
check(description.length >= 50 && description.length <= 170, `/ description has ${description.length} characters`);
for (const name of ["og:title", "og:image", "twitter:card"]) check(meta[name], `/ has no ${name}`);
check(!/\bnoindex\b/.test(`${home.headers.get("x-robots-tag") ?? ""} ${meta.robots ?? ""}`), "/ is hidden from search");

const csp = home.headers.get("content-security-policy") ?? "";
check(/frame-ancestors 'none'/.test(csp), "/ has no frame-ancestors 'none' in its CSP");
check(home.headers.get("x-content-type-options") === "nosniff", "/ has no X-Content-Type-Options: nosniff");
check(!home.headers.has("x-powered-by"), "/ sends X-Powered-By");
if (play) {
  const playOrigin = new URL(play).origin;
  check(csp.includes(playOrigin), `/ CSP does not allow framing previews from ${playOrigin}`);
}
if (app.startsWith("https://")) {
  check(/max-age=\d{7,}/.test(home.headers.get("strict-transport-security") ?? ""), "/ has no Strict-Transport-Security");
  // Session cookies must stay on the app's own host (never Domain=.parent), so game hosts can't receive them.
  const cookies = home.headers.getSetCookie?.() ?? [];
  for (const cookie of cookies) check(!/;\s*domain=/i.test(cookie), `/ sets a cookie for a whole domain: ${cookie.split("=")[0]}`);
}

const image = meta["og:image"];
if (image) {
  const url = new URL(image, app);
  const response = await open(url.origin === new URL(app).origin ? url.href : `${app}${url.pathname}`);
  const type = response.headers.get("content-type") ?? "";
  check(response.status === 200 && type.startsWith("image/"), `${url.pathname} does not open as an image (${response.status} ${type})`);
}

// --- Sign-in and private pages -----------------------------------------------
const signIn = await open(`${app}/sign-in`);
check(signIn.status === 200, `/sign-in answered ${signIn.status}`);
for (const path of ["/games", "/new", "/settings"]) {
  const response = await open(`${app}${path}`, { headers: { accept: "text/html" } });
  const target = response.headers.get("location") ?? "";
  // Straight to sign-in, or first through Clerk's handshake (development keys,
  // or a stale session cookie), which then lands on sign-in.
  const toSignIn = /\/sign-in\b/.test(target) || /\/v1\/client\/handshake\?/.test(target);
  check(response.status >= 300 && response.status < 400 && toSignIn, `${path} does not send signed-out visitors to sign-in (${response.status} ${target})`);
}
const api = await open(`${app}/api/games/00000000-0000-4000-8000-000000000000/files`);
check(api.status === 401 || api.status === 404, `the game files API answered ${api.status} to a signed-out visitor`);
check((await open(`${app}/no-such-page`)).status === 404, "a wrong address is not a 404");

// --- Health ------------------------------------------------------------------
check((await open(`${app}/api/health/live`)).status === 200, "/api/health/live is not 200");
const health = await open(`${app}/api/health`);
const body = await health.json().catch(() => null);
if (noDeps) {
  check(health.status === 503 && body?.checks?.db?.status === "down", `/api/health should report the missing database (got ${health.status})`);
} else {
  check(health.status === 200, `/api/health answered ${health.status}: ${JSON.stringify(body)}`);
}

// --- The game host -----------------------------------------------------------
if (play) {
  const root = await open(`${play}/`);
  const html = root.status === 200 ? await root.text() : "";
  check(!/<title>/.test(html) || !html.includes("/_next/"), `${play}/ serves the app`);
  check((await open(`${play}/sign-in`)).status !== 200, `${play}/sign-in serves the app's sign-in page`);
  check((await open(`${play}/api/health`)).status !== 200, `${play}/api/health reaches the app`);
  // Published builds are routed to the app: an unknown build is a plain 404.
  const build = await open(`${play}/play/00000000-0000-4000-8000-000000000000/b/none/index.html`);
  check(build.status === 404, `${play} published-build route answered ${build.status}`);
  // A preview link that does not exist is refused by the preview proxy.
  const preview = await open(`${play}/p/00000000-0000-4000-8000-000000000000-nope/`);
  check(preview.status >= 400 && preview.status < 500, `${play} unknown preview answered ${preview.status}`);
  check(!(preview.headers.getSetCookie?.() ?? []).length, `${play} sets cookies`);
}

for (const problem of problems) console.error(problem);
console.log(`Ran ${checks} checks on ${app}${play ? ` and ${play}` : ""}: ${problems.length} problems`);
process.exit(problems.length > 0 ? 1 : 0);
