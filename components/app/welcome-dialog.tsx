"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { DitherField } from "@/components/dither/dither-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { markWelcomedAction } from "@/lib/server/account-actions";

const KEY = "gs-welcomed";

const STEPS = [
  { title: "Describe", body: "One sentence is enough. The world, the goal, what makes it hard." },
  { title: "Shape", body: "Smith asks what matters, then shows you a plan before writing code." },
  { title: "Play and iterate", body: "Every change is a new version. Roll back anytime." },
];

function rememberWelcomed() {
  void markWelcomedAction().catch(() => {});
}

export function WelcomeDialog({ welcomed = false }: { welcomed?: boolean }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (welcomed) return;
    const t = setTimeout(() => {
      let seenHere = false;
      try {
        seenHere = Boolean(localStorage.getItem(KEY));
      } catch {
      }
      if (seenHere) rememberWelcomed();
      else setOpen(true);
    }, 600);
    return () => clearTimeout(t);
  }, [welcomed]);

  const close = () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
    }
    setOpen(false);
    rememberWelcomed();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="gap-0 overflow-x-hidden overflow-y-auto p-0 sm:max-w-lg" showCloseButton={false}>
        <div className="dark relative h-28 shrink-0 bg-background sm:h-36 squat:hidden" aria-hidden>
          <DitherField scene="dawn" seed={4} pixel={3} palette={["--dither-ink", "--color-ember-900", "--ember", "--color-ember-200"]} />
        </div>
        <div className="px-6 pt-5 pb-6">
          <DialogTitle className="text-display-md!">Welcome to the forge.</DialogTitle>
          <DialogDescription className="mt-1">Here&rsquo;s how a game gets made here.</DialogDescription>
          <ol className="mt-5 flex flex-col gap-3.5">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-3">
                <span className="grid size-6 shrink-0 place-items-center rounded-sm border border-border bg-muted font-pixel text-micro text-ember-text tabular-nums">
                  0{i + 1}
                </span>
                <span className="pt-0.5 text-sm">
                  <span className="font-medium">{s.title}.</span> <span className="text-muted-foreground">{s.body}</span>
                </span>
              </li>
            ))}
          </ol>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
            <Button variant="ghost" onClick={close}>
              Look around first
            </Button>
            <Link href="/new" onClick={close} className={buttonVariants({ variant: "ember" })}>
              Forge your first game
            </Link>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
