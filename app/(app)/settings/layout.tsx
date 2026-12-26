import type { ReactNode } from "react";
import { PageHeader } from "@/components/app/page-header";
import { SettingsNav } from "@/components/settings/settings-nav";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="relative isolate @container">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-72 bg-dots text-foreground/60 [--dots-gap:18px] [mask-image:linear-gradient(to_bottom,black,transparent)]"
        />
        <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-8 px-4 pt-8 pb-20 sm:px-8 @3xl:grid-cols-[180px_minmax(0,1fr)] @3xl:gap-12">
          <aside className="min-w-0 @3xl:sticky @3xl:top-20 @3xl:self-start">
            <p className="mb-3 hidden px-2.5 label-pixel text-muted-foreground @3xl:block">Settings</p>
            <SettingsNav />
          </aside>
          <div className="min-w-0">{children}</div>
        </div>
      </div>
    </>
  );
}
