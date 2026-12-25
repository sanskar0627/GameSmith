export const CLIENT_ERROR_ENDPOINT = "/api/errors";

export type ClientErrorBoundary = "root" | "app" | "global";

export function clientErrorPayload(error: Error & { digest?: string }, boundary: ClientErrorBoundary, pathname: string) {
  if (error.digest) return { boundary, digest: error.digest, path: pathname };
  return {
    boundary,
    name: String(error.name || "Error").slice(0, 80),
    message: String(error.message ?? "").slice(0, 500),
    stack: String(error.stack ?? "").slice(0, 4000),
    path: pathname,
  };
}

export function reportClientError(error: Error & { digest?: string }, boundary: ClientErrorBoundary) {
  try {
    const body = JSON.stringify(clientErrorPayload(error, boundary, location.pathname.slice(0, 300)));
    void fetch(CLIENT_ERROR_ENDPOINT, { method: "POST", body, keepalive: true, headers: { "content-type": "application/json" } }).catch(() => {});
  } catch {
  }
}
