import { Skeleton } from "@/components/ui/skeleton";

export default function LibraryLoading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className="flex flex-1 flex-col">
      <div className="flex h-12 items-center gap-3 border-b border-hairline px-4">
        <Skeleton className="size-6" />
        <Skeleton className="h-3.5 w-32" />
      </div>
      <div className="mx-auto w-full max-w-6xl px-4 pt-10 sm:px-8 3xl:max-w-[90rem]">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="mt-3 h-8 w-44" />
        <div className="mt-4 flex gap-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-13 w-20 rounded-lg" />
          ))}
        </div>
        <div className="mt-8 flex gap-3 border-b border-hairline pb-3">
          <Skeleton className="h-8 w-72" />
          <Skeleton className="h-8 w-56" />
        </div>
        <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 3xl:grid-cols-5">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="overflow-hidden rounded-xl border border-border">
              <Skeleton className="aspect-[16/10] rounded-none" />
              <div className="flex flex-col gap-2 p-3.5">
                <Skeleton className="h-3.5 w-2/3" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="mt-2 h-2.5 w-1/3" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
