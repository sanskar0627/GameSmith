"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const PROBE_Y = 28;

function toneUnderHeader() {
  const zones = document.querySelectorAll<HTMLElement>("[data-header-tone='dark']");
  for (const zone of zones) {
    const r = zone.getBoundingClientRect();
    if (r.top <= PROBE_Y && r.bottom > PROBE_Y) return true;
  }
  return false;
}

export function HeaderShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const home = pathname === "/";
  const wide = pathname.startsWith("/architecture");
  const [overDark, setOverDark] = useState(home);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      setScrolled(window.scrollY > 4);
      setOverDark(toneUnderHeader());
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [pathname]);

  const floating = overDark && !scrolled;

  return (
    <header
      data-scrolled={scrolled || undefined}
      className={cn(
        "sticky top-0 z-40 h-14 border-b transition-[background-color,border-color,box-shadow] duration-200 ease-forge",
        overDark && "dark text-foreground",
        floating
          ? "border-transparent bg-transparent"
          : "border-hairline bg-background/75 backdrop-blur-md backdrop-saturate-150",
      )}
    >
      <div
        className={cn(
          "flex h-full items-center gap-1",
          wide ? "px-3 sm:px-5" : "mx-auto max-w-6xl px-3 min-[380px]:px-4 sm:px-8",
        )}
      >
        {children}
      </div>
    </header>
  );
}
