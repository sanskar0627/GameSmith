"use client";

import Link from "next/link";
import { BarChart3, ChevronDown, KeyRound, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatUsdRange } from "@/lib/ai/cost";
import { getModel, PROVIDER_INFO, type ModelAccess, type ModelOption } from "@/lib/ai/models";
import { lockedHint, pickerSections } from "@/lib/ai/picker";
import { cn } from "@/lib/utils";

const fmt = (n: number) => n.toLocaleString("en-US");

export type EstimateKind = keyof ModelOption["estimate"];

const KIND_LABEL: Record<EstimateKind, string> = { firstBuild: "a first build", edit: "an edit" };

/** "$0.02 to $0.30" on your key, "40 to 600 sparks" on credits. Empty when locked. */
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
}: {
  options: ModelOption[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  className?: string;
  /** Where the menu opens. The workspace composer sits at the bottom, so "top". */
  side?: "top" | "bottom";
  kind?: EstimateKind;
}) {
  // Games can still store a retired id; show the model it now maps to.
  const current = options.find((o) => o.id === value) ?? options.find((o) => o.id === getModel(value)?.id);
  const { usable, locked } = pickerSections(options);
  const estimate = current ? estimateText(current, false, kind) : "";
  const shortEstimate = current ? estimateText(current, true, kind) : "";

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
              aria-label={`Model: ${current?.label ?? "Choose a model"}${estimate ? `. ${estimate}` : ""}`}
              title={estimate || undefined}
              className={cn("max-w-48 gap-1 px-2 text-[13px] text-muted-foreground", className)}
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
                        <span className="block truncate text-[12px] text-muted-foreground">{model.blurb}</span>
                        <span className="block truncate text-[11px] text-muted-foreground tabular-nums">{estimateText(model, true, kind)}</span>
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
                    aria-label={`${model.label}. ${lockedHint(model)}`}
                    className="items-start py-1.5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 truncate text-muted-foreground">
                        <Lock className="size-3" aria-hidden />
                        {model.label}
                      </span>
                      <span className="block truncate text-[12px] text-muted-foreground">{lockedHint(model)}</span>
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
          {estimate && (
            <p className="px-2 py-1.5 text-[12px] text-muted-foreground">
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
      {shortEstimate && (
        <span className="hidden truncate text-[12px] text-muted-foreground tabular-nums @md:inline" aria-hidden>
          {shortEstimate}
        </span>
      )}
    </span>
  );
}
