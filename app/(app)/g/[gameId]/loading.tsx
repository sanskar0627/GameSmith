import { Skeleton } from "@/components/ui/skeleton";

export default function WorkspaceLoading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading game" data-tab="chat" className="workspace flex h-dvh flex-col">
      <div className="flex h-12 items-center gap-3 border-b border-hairline px-4">
        <Skeleton className="size-6" />
        <Skeleton className="h-3.5 w-40" />
      </div>
      <div className="workspace-tabs shrink-0 grid-cols-2 gap-1 border-b border-hairline p-1.5">
        <Skeleton className="h-8 rounded-md" />
        <div className="h-8" />
      </div>
      <div className="workspace-split flex min-h-0 flex-1">
        <div data-pane="chat" className="flex w-[42%] min-w-[360px] flex-col justify-end gap-6 p-6">
          <Skeleton className="ml-auto h-10 w-2/3 rounded-xl" />
          <div className="flex gap-3">
            <Skeleton className="size-6" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-3 w-12" />
              <Skeleton className="h-3.5 w-full" />
              <Skeleton className="h-3.5 w-5/6" />
              <Skeleton className="mt-2 h-24 w-full rounded-xl" />
            </div>
          </div>
          <Skeleton className="h-28 w-full rounded-xl" />
        </div>
        <div data-pane="play" className="dark flex flex-1 flex-col border-l border-hairline bg-background">
          <div className="flex h-11 items-center border-b border-hairline px-3">
            <Skeleton className="h-3 w-20" />
          </div>
          <div className="flex-1 p-2">
            <div className="size-full rounded-xl bg-night ring-1 ring-hairline" />
          </div>
        </div>
      </div>
    </div>
  );
}
