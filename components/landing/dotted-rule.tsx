import { cn } from "@/lib/utils";

export function DottedRule({ label, className }: { label?: string; className?: string }) {
  const line =
    "h-[2px] flex-1 bg-[radial-gradient(circle,color-mix(in_oklab,currentColor_35%,transparent)_1px,transparent_1.5px)] bg-[length:8px_2px] bg-repeat-x [background-position:center]";
  return (
    <div aria-hidden className={cn("mx-auto flex w-full max-w-6xl items-center gap-4 px-4 text-muted-foreground sm:px-8", className)}>
      <span className={line} />
      {label && (
        <>
          <span className="size-1.5 rotate-45 bg-ember" />
          <span className="label-pixel">{label}</span>
          <span className="size-1.5 rotate-45 bg-ember" />
          <span className={line} />
        </>
      )}
    </div>
  );
}
