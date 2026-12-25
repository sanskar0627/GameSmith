import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

import { blocksUnsafeCrossOrigin, isPublicPlayApi } from "@/lib/server/csrf";

const clerk = clerkMiddleware(
  process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_APP_URL
    ? { authorizedParties: [new URL(process.env.NEXT_PUBLIC_APP_URL).origin] }
    : {},
);

export default function proxy(...args: Parameters<typeof clerk>) {
  const [request] = args;
  if (isPublicPlayApi(request.nextUrl.pathname)) return NextResponse.next();
  if (blocksUnsafeCrossOrigin(request.method, request.nextUrl.pathname, request.headers, process.env.NEXT_PUBLIC_APP_URL)) {
    return NextResponse.json({ error: "Cross-origin request refused" }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  return clerk(...args);
}

export const config = {
  matcher: [
    "/((?!_next|play/[^/]+/b/|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|txt|xml)).*)",
    "/(api|trpc)(.*)",
  ],
};
