import { Skeleton } from "@/components/ui/skeleton";

export default function TrashLoading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className="flex flex-1 flex-col">
      <div className="flex h-12 items-center gap-3 border-b border-hairline px-4">
        <Skeleton className="size-6" />
        <Skeleton className="h-3.5 w-28" />
      </div>
      <div className="mx-auto w-full max-w-6xl px-4 pt-10 sm:px-8 3xl:max-w-[90rem]">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="mt-3 h-8 w-56" />
        <Skeleton className="mt-3 h-3.5 w-72 max-w-full" />
        <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 3xl:grid-cols-5">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="overflow-hidden rounded-xl border border-border">
              <Skeleton className="aspect-[16/10] rounded-none" />
              <div className="flex flex-col gap-2 p-3.5">
                <Skeleton className="h-3.5 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
                <Skeleton className="mt-2 h-8 w-full" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
