"use client";

import { useState } from "react";
import { Check, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export function CopyLinkButton({ path, label = "Copy link" }: { path: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).toString());
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
    }
  };
  return (
    <Button variant="outline" size="sm" onClick={copy} aria-live="polite">
      {copied ? <Check data-icon="inline-start" /> : <Link2 data-icon="inline-start" />}
      {copied ? "Copied" : label}
    </Button>
  );
}
