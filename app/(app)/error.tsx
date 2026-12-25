"use client";

import { useEffect } from "react";
import { reportClientError } from "@/lib/observability/client-report";
import { ErrorState } from "@/components/system/error-state";

export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
    reportClientError(error, "app");
  }, [error]);
  return <ErrorState digest={error.digest} retry={retry} homeHref="/games" />;
}
