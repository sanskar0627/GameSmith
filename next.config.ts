import type { NextConfig } from "next";

import { securityHeaders } from "./lib/security-headers";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  outputFileTracingIncludes: {
    "/api/games/[gameId]/ship/**": ["./native/**/*"],
    "/api/games/[gameId]/portals": ["./lib/server/portals/vendor/**/*"],
    "/api/games/[gameId]/portals/**": ["./lib/server/portals/vendor/**/*"],
    "/g/[gameId]/ship": ["./lib/server/portals/vendor/**/*"],
  },
  logging: {
    serverFunctions: false,
  },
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
