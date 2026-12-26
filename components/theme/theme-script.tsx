"use client";

import { useLayoutEffect } from "react";
import { THEME_STORAGE_KEY } from "./constants";
import { applyStoredTheme } from "./theme";

const script = `(function(){try{var k=${JSON.stringify(THEME_STORAGE_KEY)};var t=localStorage.getItem(k);if(t==="paper"){t="light";localStorage.setItem(k,t);}else if(t==="night"){t="dark";localStorage.setItem(k,t);}var d=t==="dark"||(t!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light";}catch(e){}})();`;

export function ThemeScript() {
  useLayoutEffect(() => {
    applyStoredTheme();
  }, []);
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: script }}
    />
  );
}
