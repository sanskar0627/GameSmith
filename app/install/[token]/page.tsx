import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { Wordmark } from "@/components/brand/wordmark";
import { buttonVariants } from "@/components/ui/button";
import { formatBytes } from "@/lib/format";
import { buildByInstallToken } from "@/lib/server/ship/jobs";

type Props = { params: Promise<{ token: string }> };

export const metadata: Metadata = { title: "Install test build", robots: { index: false, follow: false } };

/** Where the QR code on the Ship page leads: download and install the test APK on an Android phone. */
export default async function InstallPage({ params }: Props) {
  const { token } = await params;
  const row = await buildByInstallToken(token);
  if (!row) notFound();
  const { build, appName } = row;

  return (
    <main id="main" className="spanned-right flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex h-12 items-center border-b border-hairline px-4">
        <Link href="/" aria-label="GameSmith home" className="rounded-sm">
          <Wordmark height={15} />
        </Link>
      </header>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 py-10">
        <p className="label-pixel text-muted-foreground">Test build · Android</p>
        <h1 className="mt-2 font-display text-display-md">{appName}</h1>
        <p className="mt-2 text-[15px] text-muted-foreground">
          Version {build.versionName} (build {build.versionCode}){build.apkBytes ? ` · ${formatBytes(build.apkBytes)}` : ""}
        </p>
        <a href={`/install/${token}/app.apk`} className={buttonVariants({ variant: "ember", size: "lg", className: "mt-8 w-full" })}>
          <Download data-icon="inline-start" /> Download the app
        </a>
        <ol className="mt-8 space-y-4 text-[15px]">
          <li className="flex gap-3">
            <span className="label-pixel mt-0.5 text-ember-text">1</span>
            <span>Open the downloaded file. Android asks to allow installs from your browser: allow it for this install.</span>
          </li>
          <li className="flex gap-3">
            <span className="label-pixel mt-0.5 text-ember-text">2</span>
            <span>Tap Install, then Open. Play it start to finish, with the sound on.</span>
          </li>
          <li className="flex gap-3">
            <span className="label-pixel mt-0.5 text-ember-text">3</span>
            <span>Updating later? Install the new build over this one. Your progress stays.</span>
          </li>
        </ol>
        <p className="mt-10 text-sm text-muted-foreground">
          This is a test build signed by the game&apos;s maker, for trying the game before it reaches Google Play. Only install builds from people you trust.
        </p>
      </div>
    </main>
  );
}
