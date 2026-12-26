import type { SignIn, UserProfile } from "@clerk/nextjs";
import type { ComponentProps } from "react";

type Appearance = NonNullable<ComponentProps<typeof SignIn>["appearance"]>;

export const authAppearance: Appearance = {
  options: {
    logoPlacement: "none",
    socialButtonsVariant: "blockButton",
    socialButtonsPlacement: "top",
  },
  variables: {
    borderRadius: "0.375rem",
    fontFamily: "var(--font-geist-sans)",
    fontSize: "0.875rem",
  },
  elements: {
    rootBox: "w-full",
    cardBox: "w-full max-w-none rounded-none border-0 bg-transparent shadow-none",
    card: "gap-7 border-0 bg-transparent p-0 shadow-none",
    header: "items-start gap-2 text-left",
    headerTitle: "font-display text-display-md font-normal tracking-normal text-foreground",
    headerSubtitle: "text-sm text-muted-foreground",
    socialButtons: "grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3 p-px",
    socialButtonsBlockButton:
      "h-11 w-full rounded-md border border-hairline bg-surface !shadow-none transition-colors duration-150 hover:border-border hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
    socialButtonsBlockButtonText: "text-ui font-medium text-foreground",
    socialButtonsProviderIcon: "size-[18px]",
    dividerRow: "my-1",
    dividerLine: "bg-border",
    dividerText: "font-pixel text-micro uppercase tracking-[0.08em] text-muted-foreground",
    formFieldLabel: "text-ui font-medium text-foreground",
    formFieldInput: "h-10 rounded-md border border-input bg-card shadow-none transition-[border-color,box-shadow] duration-150 focus:border-ember focus:ring-3 focus:ring-ember/20",
    formButtonPrimary:
      "h-10 rounded-md bg-ember text-sm font-medium text-ember-foreground !shadow-key transition-[background-color,transform] duration-150 hover:bg-ember-400 active:translate-y-[2px] active:!shadow-none",
    formFieldAction: "text-ember-text hover:text-ember-text/80",
    footer: "mt-1 bg-none p-0 [background:none]",
    footerActionText: "text-sm text-muted-foreground",
    footerActionLink: "font-medium text-ember-text hover:text-ember-text/80",
    identityPreviewEditButton: "text-ember-text",
    otpCodeFieldInput: "border-input font-mono",
  },
};

type ProfileAppearance = NonNullable<ComponentProps<typeof UserProfile>["appearance"]>;

export const profileAppearance: ProfileAppearance = {
  variables: {
    borderRadius: "0.375rem",
    fontFamily: "var(--font-geist-sans)",
    fontSize: "0.875rem",
  },
  elements: {
    rootBox: "!w-full !max-w-full min-w-0",
    cardBox: "!w-full !max-w-full min-w-0 rounded-xl border border-border !shadow-none",
    navbar: "border-r border-hairline bg-surface",
    navbarButton: "text-sm",
    scrollBox: "rounded-none bg-card",
    pageScrollBox: "px-4 py-5 sm:p-6",
    headerTitle: "font-display text-display-sm font-normal tracking-normal",
    profileSectionTitleText: "text-ui font-medium",
    formButtonPrimary: "h-9 rounded-md text-sm font-medium shadow-none",
    formFieldInput: "h-10 rounded-md border border-input bg-card shadow-none",
    badge: "rounded-sm font-pixel text-micro uppercase tracking-[0.08em]",
    profileSection__danger: "!hidden",
  },
};
