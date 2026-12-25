import { ClerkProvider } from "@clerk/nextjs";
import { shadcn } from "@clerk/ui/themes";
import type { Metadata } from "next";
import type { Viewport } from "next";
import { Geist, Geist_Mono, Geist_Pixel, Instrument_Serif } from "next/font/google";
import "./globals.css";
import { ThemeScript } from "@/components/theme/theme-script";
import { SITE } from "@/lib/site";
import { SITE_DESCRIPTION, SITE_KEYWORDS, SITE_NAME, SITE_TAGLINE } from "@/lib/seo/metadata";
import { SITE_URL } from "@/lib/seo/site-url";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
});

const instrumentSerif = Instrument_Serif({
  variable: "--font-instrument-serif",
  weight: "400",
  style: ["normal", "italic"],
  subsets: ["latin"],
});

const geistPixel = Geist_Pixel({
  variable: "--font-geist-pixel",
  subsets: ["latin"],
  adjustFontFallback: false,
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
});

const verification: Metadata["verification"] = {
  ...(process.env.GOOGLE_SITE_VERIFICATION ? { google: process.env.GOOGLE_SITE_VERIFICATION } : {}),
  other: { "msvalidate.01": process.env.BING_SITE_VERIFICATION ?? "6AF50858F3D157E627AC5FAEE7C9E89E" },
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_TAGLINE, template: "%s · GameSmith" },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: SITE_KEYWORDS,
  category: "games",
  robots: {
    googleBot: { "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 },
  },
  openGraph: { type: "website", siteName: SITE_NAME, locale: "en_US", title: SITE_TAGLINE, description: SITE_DESCRIPTION },
  twitter: {
    card: "summary_large_image",
    site: SITE.creator.xHandle,
    title: SITE_TAGLINE,
    description: SITE_DESCRIPTION,
    creator: SITE.creator.xHandle,
  },
  authors: [{ name: SITE.creator.name, url: SITE.links[0].href }],
  creator: SITE.creator.name,
  publisher: SITE_NAME,
  formatDetection: { telephone: false, email: false, address: false },
  verification,
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8f4ea" },
    { media: "(prefers-color-scheme: dark)", color: "#121110" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${instrumentSerif.variable} ${geistPixel.variable} h-full antialiased`}
    >
      <head>
        <ThemeScript />
      </head>
      <body className="min-h-full flex flex-col">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:text-primary-foreground"
        >
          Skip to content
        </a>
        <ClerkProvider
          appearance={{ theme: shadcn, cssLayerName: "clerk" }}
          localization={{
            signIn: {
              start: {
                title: "Sign in",
                subtitle: "Pick up where you left off.",
              },
            },
            signUp: {
              start: {
                title: "Create your account",
                subtitle: "Free to start. No game engine required.",
              },
            },
          }}
        >
          {children}
        </ClerkProvider>
      </body>
    </html>
  );
}