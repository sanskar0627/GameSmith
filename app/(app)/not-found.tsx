import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page-header";
import { NotFoundState } from "@/components/system/not-found-state";

export const metadata: Metadata = { title: "Not found" };

/** A missing game or page inside the app keeps the shell, so the way back is one click. */
export default function AppNotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <PageHeader title="Not found" />
      <NotFoundState inShell />
    </div>
  );
}
