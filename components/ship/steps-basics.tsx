"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Copy, ExternalLink, Lock, RotateCcw, Sparkles, TriangleAlert } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { isMobileTarget } from "@/lib/games/targets";
import {
  bumpVersionAction,
  saveIdentityAction,
  saveListingAction,
  savePlatformsAction,
  savePrivacyAction,
} from "@/lib/server/ship/actions";
import { dataSafetyWarnings, declaresCollection } from "@/lib/ship/data-use";
import { LISTING_LIMITS, packageIdProblem, versionNameProblem } from "@/lib/ship/rules";
import { PLAY_CATEGORIES, type ContentRating, type DataSafety } from "@/lib/ship/types";
import { cn } from "@/lib/utils";
import { PlatformPicker } from "./platform-picker";
import { useShip } from "./ship-context";
import { nextStep, Panel, StepFrame } from "./parts";

function useNext() {
  const { step, go } = useShip();
  return () => {
    const next = nextStep(step);
    if (next) go(next);
  };
}

function SaveButton({ onClick, label = "Save and continue", disabled }: { onClick: () => void; label?: string; disabled?: boolean }) {
  const { pending } = useShip();
  return (
    <Button onClick={onClick} disabled={pending || disabled}>
      {pending ? "Saving…" : label} <ArrowRight data-icon="inline-end" />
    </Button>
  );
}

export function FieldRow({
  id,
  label,
  hint,
  error,
  count,
  children,
}: {
  id: string;
  label: string;
  hint?: React.ReactNode;
  error?: string | null;
  count?: { value: number; max: number };
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {count && (
          <span className={cn("font-mono text-xs tabular-nums", count.value > count.max ? "text-destructive" : "text-muted-foreground")}>
            {count.value}/{count.max}
          </span>
        )}
      </div>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      ) : (
        hint && <p className="text-[13px] text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => toast.add({ type: "success", title: "Copied" }));
      }}
    >
      <Copy data-icon="inline-start" /> {label}
    </Button>
  );
}

/* --- 1. Platforms ---------------------------------------------------------- */

export function PlatformsStep() {
  const { state, act } = useShip();
  const next = useNext();
  const [where, setWhere] = useState({ targets: state.targets, orientation: state.orientation });
  const becameMobile = isMobileTarget(where.targets) && !isMobileTarget(state.targets);
  return (
    <StepFrame
      title="Where will people play?"
      intro="This shapes how Smith builds the game: touch controls, notch-safe layout and phone performance. Change it any time."
      footer={
        <SaveButton
          onClick={async () => {
            if (await act(() => savePlatformsAction(state.gameId, where), "Platforms saved")) next();
          }}
        />
      }
    >
      <PlatformPicker targets={where.targets} orientation={where.orientation} onChange={setWhere} />
      {(becameMobile || (isMobileTarget(state.targets) && state.currentVersion > 0)) && (
        <Panel
          title="Make it feel native on a phone"
          description="Smith now follows mobile rules on every change. To bring the current version up to them, ask once in the workspace:"
        >
          <p className="rounded-md bg-muted px-3 py-2 font-mono text-[13px]">
            Make this game great on phones: touch controls, safe areas, a pause button, and a tap to start screen.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <CopyButton value="Make this game great on phones: touch controls, safe areas, a pause button, and a tap to start screen." />
            <Link href={`/g/${state.gameId}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Open the workspace
            </Link>
          </div>
        </Panel>
      )}
    </StepFrame>
  );
}

/* --- 2. Identity --------------------------------------------------------------- */

export function IdentityStep() {
  const { state, act, fieldError, pending } = useShip();
  const next = useNext();
  const p = state.project;
  const [appName, setAppName] = useState(p.appName);
  const [packageId, setPackageId] = useState(p.packageId);
  const [versionName, setVersionName] = useState(p.versionName);
  const [brandColor, setBrandColor] = useState(p.brandColor);
  const idProblem = packageId ? packageIdProblem(packageId) : null;
  const versionProblem = versionNameProblem(versionName);
  const err = (field: string) => (fieldError?.field?.endsWith(field) ? fieldError.message : null);
  const nextCode = Math.max(p.versionCode, p.lastBuiltCode + 1);

  return (
    <StepFrame
      title="Name it and give it an id"
      intro="The name shows under the icon. The app id is permanent: stores tie your listing, reviews and updates to it."
      footer={
        <SaveButton
          disabled={Boolean(idProblem || versionProblem)}
          onClick={async () => {
            if (await act(() => saveIdentityAction(state.gameId, { appName, packageId, versionName, brandColor }), "Saved")) next();
          }}
        />
      }
    >
      <FieldRow id="app-name" label="App name" hint="Short enough to fit under an icon. 12 characters or less shows in full." error={err("appName")} count={{ value: appName.length, max: 30 }}>
        <Input id="app-name" value={appName} maxLength={30} onChange={(e) => setAppName(e.target.value)} />
      </FieldRow>
      <FieldRow
        id="package-id"
        label="App id"
        hint={
          p.packageIdLocked ? (
            <span className="inline-flex items-center gap-1">
              <Lock className="size-3" /> Locked after the first build. Google Play and the App Store use it forever.
            </span>
          ) : (
            "Reverse domain style: com.yourname.gamename. Lowercase letters, numbers and dots. Used for Android and iOS."
          )
        }
        error={err("packageId") ?? idProblem}
      >
        <Input
          id="package-id"
          value={packageId}
          disabled={p.packageIdLocked}
          spellCheck={false}
          autoCapitalize="none"
          className="font-mono"
          aria-invalid={Boolean(err("packageId") ?? idProblem) || undefined}
          onChange={(e) => setPackageId(e.target.value.toLowerCase().replace(/\s/g, ""))}
        />
      </FieldRow>
      <div className="grid gap-6 sm:grid-cols-2">
        <FieldRow id="version" label="Version" hint="What players see, like 1.0.0." error={err("versionName") ?? versionProblem}>
          <Input id="version" value={versionName} className="font-mono" onChange={(e) => setVersionName(e.target.value.trim())} />
        </FieldRow>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Build number</span>
          <p className="flex h-8 items-center font-mono text-sm">{nextCode}</p>
          <p className="text-[13px] text-muted-foreground">Goes up by itself with every build. Stores never accept the same one twice.</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-muted-foreground">Next release:</span>
        {(["patch", "minor", "major"] as const).map((kind) => (
          <Button
            key={kind}
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={async () => {
              if (await act(() => bumpVersionAction(state.gameId, kind))) {
                // Reflect the server's bump in the form.
                setVersionName((v) => bumpLocal(v, kind));
              }
            }}
          >
            {kind === "patch" ? "Small fix" : kind === "minor" ? "New content" : "Big update"}
            <span className="font-mono text-muted-foreground">{bumpLocal(versionName, kind)}</span>
          </Button>
        ))}
      </div>
      <FieldRow id="brand" label="Brand color" hint="Background of the splash screen and the adaptive icon. Pick a color from your game.">
        <div className="flex items-center gap-3">
          <input
            id="brand"
            type="color"
            value={brandColor}
            onChange={(e) => setBrandColor(e.target.value)}
            className="size-9 cursor-pointer rounded-md border border-border bg-transparent p-0.5"
          />
          <Input value={brandColor} onChange={(e) => setBrandColor(e.target.value)} className="w-28 font-mono" aria-label="Brand color hex" maxLength={7} />
        </div>
      </FieldRow>
    </StepFrame>
  );
}

function bumpLocal(value: string, kind: "patch" | "minor" | "major") {
  const parts = (/^\d+(\.\d+){0,2}$/.test(value) ? value : "1.0.0").split(".").map(Number);
  while (parts.length < 3) parts.push(0);
  const [a, b, c] = parts;
  return kind === "major" ? `${a + 1}.0.0` : kind === "minor" ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
}

/* --- 4. Listing ---------------------------------------------------------------- */

const RATING_QUESTIONS: { key: keyof ContentRating; label: string; hint?: string }[] = [
  { key: "blood", label: "Blood or gore" },
  { key: "language", label: "Swearing or crude humor" },
  { key: "gambling", label: "Gambling or casino style mechanics", hint: "Real or simulated." },
  { key: "userInteraction", label: "Players can chat or share with each other" },
  { key: "purchases", label: "In-app purchases" },
  { key: "ads", label: "Ads" },
  { key: "targetsChildren", label: "Made mainly for children under 13", hint: "Triggers extra store rules (Families policy, Kids category)." },
];

export function ListingStep() {
  const { state, act, fieldError } = useShip();
  const next = useNext();
  const [listing, setListing] = useState(state.project.listing);
  const [rating, setRating] = useState(state.project.contentRating);
  const set = <K extends keyof typeof listing>(key: K, value: (typeof listing)[K]) => setListing((l) => ({ ...l, [key]: value }));
  const err = (field: string) => (fieldError?.field?.endsWith(field) ? fieldError.message : null);

  return (
    <StepFrame
      title="Your store listing"
      intro="What people read before they install. GameSmith drafted it from your game's brief: read it, then make it sound like you."
      footer={
        <SaveButton
          onClick={async () => {
            const { drafted: _drafted, ...rest } = listing;
            void _drafted;
            if (await act(() => saveListingAction(state.gameId, { listing: rest, contentRating: rating }), "Listing saved")) next();
          }}
        />
      }
    >
      {state.project.listing.drafted && (
        <p className="flex items-start gap-2 rounded-md border border-ember/30 bg-ember-soft px-3 py-2 text-[13px] text-ember-text">
          <Sparkles className="mt-0.5 size-3.5 shrink-0" />
          Drafted from your brief. Specific beats generic: name the one thing that makes your game different.
        </p>
      )}
      <FieldRow id="l-title" label="Title" error={err("title")} count={{ value: listing.title.length, max: LISTING_LIMITS.title }}>
        <Input id="l-title" value={listing.title} onChange={(e) => set("title", e.target.value)} />
      </FieldRow>
      <FieldRow
        id="l-short"
        label="Short description"
        hint="Google Play shows this under the title. The App Store subtitle uses its first 30 characters."
        error={err("shortDescription")}
        count={{ value: listing.shortDescription.length, max: LISTING_LIMITS.shortDescription }}
      >
        <Input id="l-short" value={listing.shortDescription} onChange={(e) => set("shortDescription", e.target.value)} />
      </FieldRow>
      <FieldRow id="l-full" label="Full description" error={err("fullDescription")} count={{ value: listing.fullDescription.length, max: LISTING_LIMITS.fullDescription }}>
        <Textarea id="l-full" rows={10} value={listing.fullDescription} onChange={(e) => set("fullDescription", e.target.value)} className="text-[14px]" />
      </FieldRow>
      <div className="grid gap-6 sm:grid-cols-2">
        <FieldRow id="l-category" label="Category">
          <NativeSelect id="l-category" value={listing.category} onChange={(e) => set("category", e.target.value as typeof listing.category)} className="w-full">
            {PLAY_CATEGORIES.map((c) => (
              <NativeSelectOption key={c} value={c}>
                {c}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FieldRow>
        <FieldRow id="l-keywords" label="Keywords (App Store)" hint="Comma separated, no spaces needed." error={err("keywords")} count={{ value: listing.keywords.length, max: LISTING_LIMITS.keywords }}>
          <Input id="l-keywords" value={listing.keywords} onChange={(e) => set("keywords", e.target.value)} />
        </FieldRow>
        <FieldRow id="l-email" label="Contact email" hint="Shown on your listing. Both stores require one." error={err("contactEmail")}>
          <Input id="l-email" type="email" value={listing.contactEmail} onChange={(e) => set("contactEmail", e.target.value)} />
        </FieldRow>
        <FieldRow id="l-web" label="Website (optional)" error={err("website")}>
          <Input id="l-web" type="url" placeholder="https://" value={listing.website} onChange={(e) => set("website", e.target.value)} />
        </FieldRow>
      </div>

      <Panel title="Content rating" description="The stores ask these in their rating questionnaires (IARC). Answer for what's actually in the game.">
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <FieldRow id="r-violence" label="Violence">
              <NativeSelect id="r-violence" value={rating.violence} onChange={(e) => setRating({ ...rating, violence: e.target.value as ContentRating["violence"] })} className="w-full">
                <NativeSelectOption value="none">None</NativeSelectOption>
                <NativeSelectOption value="cartoon">Cartoon (no one gets hurt)</NativeSelectOption>
                <NativeSelectOption value="fantasy">Fantasy (monsters, robots)</NativeSelectOption>
                <NativeSelectOption value="realistic">Realistic (people)</NativeSelectOption>
              </NativeSelect>
            </FieldRow>
            <FieldRow id="r-fear" label="Scary content">
              <NativeSelect id="r-fear" value={rating.fear} onChange={(e) => setRating({ ...rating, fear: e.target.value as ContentRating["fear"] })} className="w-full">
                <NativeSelectOption value="none">None</NativeSelectOption>
                <NativeSelectOption value="mild">Mildly spooky</NativeSelectOption>
                <NativeSelectOption value="strong">Horror</NativeSelectOption>
              </NativeSelect>
            </FieldRow>
          </div>
          <ul className="flex flex-col divide-y divide-hairline">
            {RATING_QUESTIONS.map((q) => (
              <li key={q.key} className="flex items-center justify-between gap-4 py-2.5">
                <label htmlFor={`r-${q.key}`} className="text-sm">
                  {q.label}
                  {q.hint && <span className="block text-[13px] text-muted-foreground">{q.hint}</span>}
                </label>
                <Switch id={`r-${q.key}`} checked={Boolean(rating[q.key])} onCheckedChange={(v) => setRating({ ...rating, [q.key]: v })} />
              </li>
            ))}
          </ul>
        </div>
      </Panel>
    </StepFrame>
  );
}

/* --- 5. Privacy --------------------------------------------------------------- */

type SafetyKey = "localStorageOnly" | "collectsData" | "sharesData" | "usesAnalytics" | "usesAds";

const SAFETY_QUESTIONS: { key: SafetyKey; label: string; hint: string }[] = [
  { key: "localStorageOnly", label: "Saves progress on the device only", hint: "Off when progress is backed up to GameSmith." },
  { key: "collectsData", label: "Sends any data off the device", hint: "On when the game uses GameSmith services (scores, saves, stats)." },
  { key: "sharesData", label: "Shares data with third parties", hint: "GameSmith processes data for you as a service provider, which the stores don't count as sharing." },
  { key: "usesAnalytics", label: "Uses analytics", hint: "GameSmith services count play sessions and levels." },
  { key: "usesAds", label: "Shows ads", hint: "" },
];

const sameAnswers = (a: DataSafety, b: DataSafety) => SAFETY_QUESTIONS.every((q) => a[q.key] === b[q.key]);

export function PrivacyStep() {
  const { state, act, fieldError } = useShip();
  const next = useNext();
  const [privacy, setPrivacy] = useState({
    publisher: state.project.privacy.publisher,
    contactEmail: state.project.privacy.contactEmail,
    extra: state.project.privacy.extra,
  });
  const [safety, setSafety] = useState(state.project.dataSafety);
  const { detected, items, derived } = state.dataUse;
  const warnings = dataSafetyWarnings(safety, detected);
  const warningFor = (key: SafetyKey) => warnings.find((w) => w.field === key)?.message;
  const collects = declaresCollection(safety);
  const err = (field: string) => (fieldError?.field?.endsWith(field) ? fieldError.message : null);
  const answers = (store: "play" | "apple") => [...new Set(items.map((i) => i[store]))];

  return (
    <StepFrame
      title="Privacy policy and data answers"
      intro={
        !detected
          ? "Both stores need a public privacy policy URL and answers about data. Check the answers below against what your game does."
          : detected.services
            ? "Both stores need a public privacy policy and answers about data. Your game uses GameSmith services, so it sends a little anonymous play data. The answers below come from your game's code: check them, then publish."
            : "Both stores need a public privacy policy URL and answers about data. Your game doesn't use GameSmith services, so it sends nothing and this is mostly confirming."
      }
      footer={
        <SaveButton
          label="Publish policy and continue"
          onClick={async () => {
            if (await act(() => savePrivacyAction(state.gameId, { privacy, dataSafety: safety }), "Privacy policy is live")) next();
          }}
        />
      }
    >
      <Panel title="Your policy's public address" description="Paste it into the Play Console (App content > Privacy policy) and App Store Connect (App Privacy). It updates when you save.">
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2.5 py-1.5 font-mono text-[13px]">{state.privacyUrl}</code>
          <CopyButton value={state.privacyUrl} />
          <a href={state.privacyUrl} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Open <ExternalLink data-icon="inline-end" />
          </a>
        </div>
        <p className="mt-2 text-[13px] text-muted-foreground">
          Support URL for the App Store: <span className="font-mono break-all">{state.supportUrl}</span>
        </p>
      </Panel>
      <Panel
        title="What your game sends"
        description={
          !state.published
            ? "Publish the game first. GameSmith reads the published version's code to fill these in."
            : !detected
              ? "GameSmith couldn't read the published version's code. Publish again so it can check what the game sends."
              : detected.services
                ? "Found in your game's code. Sent to GameSmith over HTTPS, never sold, never used for ads."
                : "Nothing. Your game doesn't call GameSmith services, so no data leaves the device."
        }
      >
        {items.length > 0 && (
          <ul className="flex flex-col divide-y divide-hairline" aria-label="Data the game sends">
            {items.map((item) => (
              <li key={item.id} className="py-2.5">
                <p className="text-sm font-medium">
                  {item.label}
                  {item.optional && <span className="ml-1.5 font-normal text-muted-foreground">(optional)</span>}
                </p>
                <p className="mt-0.5 text-[13px] text-muted-foreground">{item.why}</p>
                <p className="mt-1 text-[12px] text-muted-foreground">
                  Play: {item.play} · App Store: {item.apple} · For: {item.purposes.join(", ")}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <div className="grid gap-6 sm:grid-cols-2">
        <FieldRow id="p-publisher" label="Published by" hint="Your name or studio.">
          <Input id="p-publisher" value={privacy.publisher} onChange={(e) => setPrivacy({ ...privacy, publisher: e.target.value })} />
        </FieldRow>
        <FieldRow id="p-email" label="Privacy contact email" error={err("contactEmail")}>
          <Input id="p-email" type="email" value={privacy.contactEmail} onChange={(e) => setPrivacy({ ...privacy, contactEmail: e.target.value })} />
        </FieldRow>
      </div>
      <FieldRow id="p-extra" label="Anything to add (optional)" hint="Appears under the generated policy." error={err("extra")}>
        <Textarea id="p-extra" rows={3} value={privacy.extra} onChange={(e) => setPrivacy({ ...privacy, extra: e.target.value })} />
      </FieldRow>
      <Panel
        title="Data safety (Google Play) and App Privacy (App Store)"
        description={detected ? "Filled in from your game. Change them if you added something GameSmith can't see, like your own ads." : undefined}
      >
        <ul className="flex flex-col divide-y divide-hairline">
          {SAFETY_QUESTIONS.map((q) => {
            const warning = warningFor(q.key);
            return (
              <li key={q.key} className="py-2.5">
                <div className="flex items-center justify-between gap-4">
                  <label htmlFor={`s-${q.key}`} className="text-sm">
                    {q.label}
                    {q.hint && <span className="block text-[13px] text-muted-foreground">{q.hint}</span>}
                  </label>
                  <Switch
                    id={`s-${q.key}`}
                    checked={safety[q.key]}
                    aria-describedby={warning ? `s-${q.key}-warning` : undefined}
                    onCheckedChange={(v) => setSafety({ ...safety, [q.key]: v })}
                  />
                </div>
                {warning && (
                  <p id={`s-${q.key}-warning`} className="mt-1.5 flex items-start gap-1.5 text-[13px] text-ember-text">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {warning}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        {detected && !sameAnswers(safety, derived) && (
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => setSafety({ ...derived, usesAds: safety.usesAds, sharesData: safety.sharesData })}>
            <RotateCcw data-icon="inline-start" /> Use the answers from your game
          </Button>
        )}
        <div className="mt-4 rounded-md bg-muted px-3 py-2.5 text-[13px]">
          <p className="font-medium">What to answer in the consoles</p>
          {collects ? (
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
              {items.length > 0 && (
                <>
                  <li>
                    Play Console, Data safety: collects data, Yes. Shares data, {safety.sharesData ? "Yes" : "No"}. Encrypted in transit, Yes. Types: {answers("play").join("; ")}.
                  </li>
                  <li>App Store Connect, App Privacy: {answers("apple").join("; ")}. Linked to the user, not used for tracking.</li>
                  <li>Players can ask for their data to be deleted by emailing {privacy.contactEmail || "your privacy contact"}; the policy says so.</li>
                </>
              )}
              {(safety.usesAds || (safety.collectsData && items.length === 0)) && <li>Declare each other data type you turned on above, in both consoles, exactly as your policy describes it.</li>}
              <li>Ads: {safety.usesAds ? "Yes" : "No"}. Target audience: {state.project.contentRating.targetsChildren ? "includes children (extra rules apply)" : "13 and over"}.</li>
            </ul>
          ) : (
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
              <li>Play Console, Data safety: &ldquo;Does your app collect or share any of the required user data types?&rdquo; No.</li>
              <li>App Store Connect, App Privacy: &ldquo;Data Not Collected&rdquo;.</li>
              <li>Ads: No. Target audience: {state.project.contentRating.targetsChildren ? "includes children (extra rules apply)" : "13 and over"}.</li>
            </ul>
          )}
        </div>
      </Panel>
    </StepFrame>
  );
}
