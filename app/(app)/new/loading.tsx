import { Skeleton } from "@/components/ui/skeleton";

export default function NewGameLoading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className="flex flex-1 flex-col">
      <div className="flex h-12 items-center gap-3 border-b border-hairline px-4">
        <Skeleton className="size-6" />
        <Skeleton className="h-3.5 w-24" />
      </div>
      <div className="flex flex-1 items-start justify-center px-4 pt-[9vh] pb-16">
        <div className="flex w-full max-w-2xl flex-col items-center">
          <Skeleton className="h-6 w-28" />
          <Skeleton className="mt-5 h-10 w-72 max-w-full" />
          <Skeleton className="mt-4 h-4 w-80 max-w-full" />
          <Skeleton className="mt-8 h-60 w-full rounded-xl" />
          <div className="mt-10 grid w-full grid-cols-1 gap-2 min-[480px]:grid-cols-2">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-17 rounded-xl" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
