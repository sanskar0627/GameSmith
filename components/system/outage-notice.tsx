import { TriangleAlert } from "lucide-react";
import { isCommand, isDevelopment, outageCopy, type OutageService } from "@/lib/system/outage";
import { cn } from "@/lib/utils";

export function OutageNotice({
  service,
  development = isDevelopment(),
  className,
}: {
  service: OutageService;
  development?: boolean;
  className?: string;
}) {
  const copy = outageCopy(service, development);
  const commands = development ? copy.steps.filter(isCommand) : [];
  return (
    <div
      role="status"
      data-outage={service}
      className={cn("flex w-full items-start gap-3 rounded-lg border border-border bg-card px-4 py-3 text-left", className)}
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <p className="text-ui font-medium text-foreground">{copy.title}</p>
        <p className="mt-0.5 text-caption text-muted-foreground">{copy.body}</p>
        {commands.length > 0 && (
          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-caption text-muted-foreground">
            Run
            {commands.map((command, index) => (
              <span key={command} className="flex items-center gap-1.5">
                {index > 0 && <span>then</span>}
                <code className="rounded-sm bg-foreground/5 px-1.5 py-0.5 font-mono text-foreground">{command}</code>
              </span>
            ))}
          </p>
        )}
      </div>
    </div>
  );
}
