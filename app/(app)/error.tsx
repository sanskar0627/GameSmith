"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/system/error-state";

export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return <ErrorState digest={error.digest} retry={retry} homeHref="/games" />;
}
