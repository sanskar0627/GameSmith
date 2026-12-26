"use client";

import Link from "next/link";
import { BarChart3, ChevronDown, KeyRound, Lock, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatUsdRange } from "@/lib/ai/cost";
import { cheaperFit, exceedsBalance, getModel, PROVIDER_INFO, type ModelAccess, type ModelOption } from "@/lib/ai/models";
import { lockedHint, pickerSections } from "@/lib/ai/picker";
import { cn } from "@/lib/utils";

const fmt = (n: number) => n.toLocaleString("en-US");

export type EstimateKind = keyof ModelOption["estimate"];

const KIND_LABEL: Record<EstimateKind, string> = { firstBuild: "a first build", edit: "an edit" };

export function estimateText(option: ModelOption, short = false, kind: EstimateKind = "firstBuild"): string {
  const e = option.estimate[kind];
  if (option.access.kind === "locked") return "";
  if (option.access.kind === "credits") {
    const range = e.lowSparks === e.highSparks ? fmt(e.lowSparks) : `${fmt(e.lowSparks)} to ${fmt(e.highSparks)}`;
    return short ? `~${range} sparks` : `About ${range} sparks for ${KIND_LABEL[kind]}`;
  }
  const range = formatUsdRange(e.lowMicroUsd, e.highMicroUsd);
  return short ? `~${range}` : `About ${range} for ${KIND_LABEL[kind]}, billed by ${PROVIDER_INFO[option.provider].label}`;
}

export function balanceWarning(option: ModelOption, balance: number, kind: EstimateKind = "firstBuild"): string {
  const e = option.estimate[kind];
  return `${KIND_LABEL[kind].replace(/^a/, "A")} on ${option.label} can use up to ${fmt(e.highSparks)} sparks, and you have ${fmt(balance)}. If they run out, Smith pauses and you can keep going after a top up.`;
}

function accessLabel(access: ModelAccess): string {
  return access.kind === "byok" ? "Your key" : "Sparks";
}

export function ModelPicker({
  options,
  value,
  onChange,
  disabled,
  className,
  side = "top",
  kind = "firstBuild",
  balance = null,
  showEstimate = true,
}: {
  options: ModelOption[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  className?: string;
  side?: "top" | "bottom";
  kind?: EstimateKind;
  balance?: number | null;
  showEstimate?: boolean;
}) {
  const current = options.find((o) => o.id === value) ?? options.find((o) => o.id === getModel(value)?.id);
  const { usable, locked } = pickerSections(options);
  const estimate = current ? estimateText(current, false, kind) : "";
  const shortEstimate = current ? estimateText(current, true, kind) : "";
  const tight = !!current && exceedsBalance(current, balance, kind);
  const cheaper = tight && balance !== null ? cheaperFit(options, balance, kind) : null;

  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              aria-label={`Model: ${current?.label ?? "Choose a model"}${estimate ? `. ${estimate}` : ""}${tight ? ". May need more sparks than you have" : ""}`}
              title={estimate || undefined}
              className={cn("max-w-48 gap-1 px-2 text-ui text-muted-foreground", className)}
            />
          }
        >
          <span className="truncate">{current?.label ?? "Choose a model"}</span>
          <ChevronDown className="size-3.5 opacity-70" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side={side} align="start" className="w-96 max-w-[calc(100vw-2rem)]">
          {usable.length > 0 && (
            <DropdownMenuRadioGroup value={current?.id ?? value} onValueChange={(next: string) => onChange(next)}>
              {usable.map((group, i) => (
                <DropdownMenuGroup key={group.key}>
                  {i > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                  {group.models.map((model) => (
                    <DropdownMenuRadioItem key={model.id} value={model.id} closeOnClick className="items-start py-1.5">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{model.label}</span>
                        <span className="block truncate text-caption text-muted-foreground">{model.blurb}</span>
                        <span className="block truncate text-caption text-muted-foreground tabular-nums">
                          {estimateText(model, true, kind)}
                          {exceedsBalance(model, balance, kind) && <span className="text-ember-text"> · more than you have</span>}
                        </span>
                      </span>
                      <span
                        className={cn(
                          "mt-0.5 shrink-0 rounded-sm px-1.5 py-px font-pixel text-micro tracking-[0.08em] uppercase",
                          model.access.kind === "byok" ? "bg-ember-soft text-ember-text" : "border border-border text-muted-foreground",
                        )}
                      >
                        {accessLabel(model.access)}
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuGroup>
              ))}
            </DropdownMenuRadioGroup>
          )}
          {locked.length > 0 && (
            <DropdownMenuGroup>
              {usable.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel>{usable.length > 0 ? "Needs your API key" : "Add an API key to start"}</DropdownMenuLabel>
              {locked.flatMap((group) =>
                group.models.map((model) => (
                  <DropdownMenuLinkItem
                    key={model.id}
                    render={<Link href="/settings/keys" />}
                    className="items-start py-1.5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 truncate text-muted-foreground">
                        <Lock className="size-3" aria-hidden />
                        {model.label}
                      </span>
                      <span className="block truncate text-caption text-muted-foreground">{lockedHint(model)}</span>
                    </span>
                    <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-sm border border-ember/40 px-1.5 py-px font-pixel text-micro tracking-[0.08em] text-ember-text uppercase">
                      <KeyRound className="size-3" aria-hidden />
                      Add key
                    </span>
                  </DropdownMenuLinkItem>
                )),
              )}
            </DropdownMenuGroup>
          )}
          <DropdownMenuSeparator />
          {tight && current && balance !== null && (
            <p className="flex items-start gap-1.5 px-2 py-1.5 text-caption text-ember-text">
              <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>{balanceWarning(current, balance, kind)}</span>
            </p>
          )}
          {cheaper && (
            <DropdownMenuItem onClick={() => onChange(cheaper.id)} className="text-ui">
              Switch to {cheaper.label} ({estimateText(cheaper, true, kind)})
            </DropdownMenuItem>
          )}
          {estimate && (
            <p className="px-2 py-1.5 text-caption text-muted-foreground">
              {estimate}.{" "}
              {current?.estimate[kind].basis === "history"
                ? "Based on recent runs like this one."
                : kind === "edit"
                  ? "Bigger changes cost more."
                  : "Builds from a template cost less than games made from scratch."}
            </p>
          )}
          <DropdownMenuLinkItem render={<Link href="/settings/keys" />}>
            <KeyRound /> Manage API keys
          </DropdownMenuLinkItem>
          <DropdownMenuLinkItem render={<Link href="/settings/usage" />}>
            <BarChart3 /> See usage
          </DropdownMenuLinkItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {showEstimate && shortEstimate && (
        <span className={cn("hidden items-center gap-1 truncate text-caption tabular-nums @md:inline-flex", tight ? "text-ember-text" : "text-muted-foreground")} aria-hidden>
          {tight && <TriangleAlert className="size-3 shrink-0" />}
          {shortEstimate}
        </span>
      )}
    </span>
  );
}
