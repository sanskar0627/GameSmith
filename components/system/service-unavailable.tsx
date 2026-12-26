import Link from "next/link";
import { Spark } from "@/components/brand/spark";
import { InlineCode } from "@/components/system/inline-code";
import { RetryButton } from "@/components/system/retry-button";
import { buttonVariants } from "@/components/ui/button";
import { isCommand, isDevelopment, outageCopy, type OutageService } from "@/lib/system/outage";

type Props = {
  service: OutageService;
  detail?: string;
  code?: string;
  development?: boolean;
};

export function ServiceUnavailable({ service, detail, code, development = isDevelopment() }: Props) {
  const copy = outageCopy(service, development);
  return (
    <main
      id="main"
      data-outage={service}
      className="flex min-h-dvh flex-col items-center justify-center bg-background px-6 py-24 text-center"
    >
      <Spark size={28} />
      <p className="mt-5 text-caption text-muted-foreground">Service unavailable</p>
      <h1 className="mt-2 font-display text-display-md sm:text-display-lg">{copy.title}</h1>
      <p className="mt-2 max-w-md text-body text-muted-foreground">{copy.body}</p>
      {development && copy.steps.length > 0 && (
        <ol className="mt-7 w-full max-w-md space-y-2 text-left text-ui">
          {copy.steps.map((step, index) => (
            <li key={step} className="flex items-baseline gap-3 border-b border-hairline pb-2 last:border-b-0">
              <span className="w-4 shrink-0 text-caption text-muted-foreground tabular-nums">{index + 1}</span>
              {isCommand(step) ? <code className="font-mono text-foreground">{step}</code> : <span>{step}</span>}
            </li>
          ))}
        </ol>
      )}
      {development && detail && (
        <p className="mt-5 max-w-md text-caption text-muted-foreground">
          <InlineCode text={detail} />
          {code && <span className="font-mono"> ({code})</span>}
        </p>
      )}
      <div className="mt-7 flex flex-wrap justify-center gap-2">
        <RetryButton />
        <Link href="/" className={buttonVariants({ variant: "ghost" })}>
          Go home
        </Link>
      </div>
    </main>
  );
}
