import type { NextConfig } from "next";

import { securityHeaders } from "./lib/security-headers";

const nextConfig: NextConfig = {
  // A self-contained server (.next/standalone) for the production image.
  output: "standalone",
  poweredByHeader: false,
  // The ship routes read the Capacitor template from disk; ship it with the standalone server.
  outputFileTracingIncludes: {
    "/api/games/[gameId]/ship/**": ["./native/**/*"],
    "/api/games/[gameId]/portals": ["./lib/server/portals/vendor/**/*"],
    "/api/games/[gameId]/portals/**": ["./lib/server/portals/vendor/**/*"],
    "/g/[gameId]/ship": ["./lib/server/portals/vendor/**/*"],
  },
  logging: {
    // Next logs every Server Function call with its arguments in development.
    // saveKeyAction receives a raw API key, so keep these out of the terminal.
    serverFunctions: false,
  },
  // Evaluated at build time: the image must be built with the production
  // Clerk publishable key, app URL and preview origin (see Dockerfile).
  async headers() {
    return securityHeaders({
      clerkPublishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
      clerkFrontendApi: process.env.NEXT_PUBLIC_CLERK_PROXY_URL,
      previewOrigin: process.env.SANDBOX_PREVIEW_ORIGIN,
      appUrl: process.env.NEXT_PUBLIC_APP_URL,
      dev: process.env.NODE_ENV === "development",
    });
  },
};

export default nextConfig;
