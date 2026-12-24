"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const ITEMS = [
  { href: "/settings", label: "General" },
  { href: "/settings/account", label: "Account" },
  { href: "/settings/keys", label: "API keys" },
  { href: "/settings/usage", label: "Usage" },
  { href: "/settings/billing", label: "Plans & billing" },
];

export function SettingsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Settings sections" className="-mx-1 flex gap-1 overflow-x-auto px-1 max-@3xl:pr-6 max-@3xl:[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] @3xl:mx-0 @3xl:flex-col @3xl:px-0">
      {ITEMS.map((item) => {
        // Account has sub-pages (Clerk's profile routes), so match by prefix there.
        const active = item.href === "/settings" ? pathname === item.href : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative shrink-0 rounded-md px-2.5 py-1.5 text-sm transition-colors",
              active ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              active && "@3xl:before:absolute @3xl:before:inset-y-2 @3xl:before:left-0 @3xl:before:w-0.5 @3xl:before:rounded-full @3xl:before:bg-ember",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function SettingsSection({
  title,
  description,
  children,
  tone,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  tone?: "danger";
}) {
  return (
    <section className="border-b border-hairline py-8 first:pt-0 last:border-0">
      <h2 className={cn("font-display text-display-sm", tone === "danger" && "text-destructive")}>{title}</h2>
      {description && <p className="mt-1 max-w-lg text-sm text-muted-foreground">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}
