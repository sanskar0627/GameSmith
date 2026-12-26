import { splitInlineCode } from "@/lib/system/outage";

export function InlineCode({ text }: { text: string }) {
  return (
    <>
      {splitInlineCode(text).map((segment, index) =>
        segment.code ? (
          <code key={index} className="rounded-sm bg-muted px-1 py-0.5 font-mono text-foreground">
            {segment.text}
          </code>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}
