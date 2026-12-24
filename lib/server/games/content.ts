/**
 * Response headers for published game files (app/play/[gameId]/b/...).
 * Pure functions, shared by the route and its tests.
 */

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  webm: "video/webm",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  wasm: "application/wasm",
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  bin: "application/octet-stream",
  ktx2: "image/ktx2",
  hdr: "application/octet-stream",
};

export function contentType(path: string): string {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return TYPES[ext] ?? "application/octet-stream";
}

/** Strict headers for game content. */
export function contentHeaders(path: string, appOrigin: string): Record<string, string> {
  const csp = [
    "default-src 'self' data: blob:",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' data: blob: ${appOrigin}/api/v1/play/`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors 'self' ${appOrigin}`,
    "sandbox allow-scripts allow-pointer-lock",
  ].join("; ");
  return {
    "content-type": contentType(path),
    "content-security-policy": csp,
    // Hashed assets never change; everything else is checked each time.
    "cache-control": path.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    // The page has an opaque origin, so its own module scripts are cross-origin requests.
    "access-control-allow-origin": "*",
    "cross-origin-resource-policy": "cross-origin",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  };
}


/**
 * Published pages have an opaque origin (the CSP sandbox above), where even
 * reading localStorage throws. Games built with an older kit, or that use
 * storage directly, would crash on load. This inline script runs before any
 * game code and swaps in an in-memory Storage when the real one is blocked
 * (same as the kit's src/kit/storage.ts). Plain ES5, no imports.
 */
export const STORAGE_SHIM = `<script>(function(){function m(){var d={};return{get length(){return Object.keys(d).length},clear:function(){d={}},getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},key:function(i){return Object.keys(d)[i]||null},removeItem:function(k){delete d[String(k)]},setItem:function(k,v){d[String(k)]=String(v)}}}["localStorage","sessionStorage"].forEach(function(n){try{if(window[n])return}catch(e){}try{Object.defineProperty(window,n,{value:m(),configurable:true,enumerable:true})}catch(e){}})})();</script>`;

/** Adds STORAGE_SHIM to a published HTML page, first thing in <head>. Pure. */
export function withStorageShim(html: string): string {
  if (html.includes(STORAGE_SHIM)) return html;
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + STORAGE_SHIM + html.slice(head.index + head[0].length);
  return STORAGE_SHIM + html;
}
