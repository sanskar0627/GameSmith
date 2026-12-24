import type { ReactNode } from "react";
import { PageHeader } from "@/components/app/page-header";
import { SettingsNav } from "@/components/settings/settings-nav";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <PageHeader title="Settings" />
      {/* Sized by the space next to the sidebar, not the window: a tablet with the sidebar open gets tabs on top. */}
      <div className="@container">
        <div className="mx-auto grid w-full max-w-5xl grid-cols-[minmax(0,1fr)] gap-8 px-4 pt-8 pb-16 sm:px-8 @3xl:grid-cols-[180px_minmax(0,1fr)] @3xl:gap-12">
          <aside className="min-w-0 @3xl:sticky @3xl:top-20 @3xl:self-start">
            <SettingsNav />
          </aside>
          <div className="min-w-0">{children}</div>
        </div>
      </div>
    </>
  );
}
