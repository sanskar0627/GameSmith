"use client";

import { createContext, useCallback, useContext, useState, useTransition, type ReactNode } from "react";
import { toast } from "@/components/ui/toast";
import type { ShipResult } from "@/lib/server/ship/actions";
import type { ShipState } from "@/lib/server/ship/state";
import type { WizardStep } from "@/lib/ship/types";

type Ctx = {
  state: ShipState;
  setState: (next: ShipState) => void;
  pending: boolean;
  /** Runs a server action that returns fresh state; toasts errors. Resolves true on success. */
  act: (fn: () => Promise<ShipResult>, success?: string) => Promise<boolean>;
  step: WizardStep;
  go: (step: WizardStep) => void;
  fieldError: { field?: string; message: string } | null;
};

const ShipContext = createContext<Ctx | null>(null);

export function ShipProvider({
  initial,
  step,
  go,
  children,
}: {
  initial: ShipState;
  step: WizardStep;
  go: (step: WizardStep) => void;
  children: ReactNode;
}) {
  const [state, setState] = useState(initial);
  const [pending, startTransition] = useTransition();
  const [fieldError, setFieldError] = useState<Ctx["fieldError"]>(null);

  const act = useCallback<Ctx["act"]>(
    (fn, success) =>
      new Promise((resolve) => {
        setFieldError(null);
        startTransition(async () => {
          const result = await fn();
          if (result.ok) {
            setState(result.data);
            if (success) toast.add({ type: "success", title: success });
            resolve(true);
          } else {
            setFieldError({ field: result.field, message: result.error });
            toast.add({ type: "error", title: "Not saved", description: result.error });
            resolve(false);
          }
        });
      }),
    [],
  );

  return <ShipContext value={{ state, setState, pending, act, step, go, fieldError }}>{children}</ShipContext>;
}

export function useShip(): Ctx {
  const ctx = useContext(ShipContext);
  if (!ctx) throw new Error("useShip outside ShipProvider");
  return ctx;
}
