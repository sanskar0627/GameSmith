import { PixelLoader } from "@/components/brand/pixel-loader";
import { Wordmark } from "@/components/brand/wordmark";

export default function PlayLoading() {
  return (
    <main className="dark flex h-dvh flex-col bg-background text-foreground" aria-busy="true">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-hairline px-3 sm:px-4">
        <Wordmark height={15} />
        <span className="h-4 w-px bg-border" aria-hidden />
        <span className="h-3.5 w-32 animate-pulse rounded-sm bg-muted" />
      </header>
      <div className="min-h-0 flex-1 p-2 sm:p-3">
        <div className="relative grid size-full place-items-center overflow-hidden rounded-xl bg-night ring-1 ring-hairline">
          <div className="bg-dots pointer-events-none absolute inset-0 text-muted-foreground/50 [--dots-gap:16px]" aria-hidden />
          <div className="relative flex flex-col items-center gap-3 text-sm text-muted-foreground">
            <PixelLoader label="Loading the game" />
            Loading the game…
          </div>
        </div>
      </div>
    </main>
  );
}
