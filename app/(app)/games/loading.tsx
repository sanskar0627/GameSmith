import { Skeleton } from "@/components/ui/skeleton";

export default function LibraryLoading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className="flex flex-1 flex-col">
      <div className="flex h-12 items-center gap-3 border-b border-hairline px-4">
        <Skeleton className="size-6" />
        <Skeleton className="h-3.5 w-32" />
      </div>
      <div className="mx-auto w-full max-w-6xl px-4 pt-8 sm:px-8 3xl:max-w-[90rem]">
        <Skeleton className="h-8 w-44" />
        <Skeleton className="mt-2 h-3.5 w-28" />
        <div className="mt-8 flex gap-2">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-8 w-48" />
        </div>
        <div className="mt-6 grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 3xl:grid-cols-5">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i}>
              <Skeleton className="aspect-[16/10] rounded-xl" />
              <div className="flex flex-col gap-2 pt-3">
                <Skeleton className="h-3.5 w-2/3" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-2.5 w-1/3" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
