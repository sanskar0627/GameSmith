"use client";

import { UserProfile } from "@clerk/nextjs";
import { profileAppearance } from "@/components/auth/clerk-appearance";
import { SettingsSection } from "./settings-nav";

export function AccountSettings() {
  return (
    <SettingsSection
      title="Profile & sign-in"
      description="Your name, email addresses, sign-in methods, password and the devices you're signed in on."
    >
      <UserProfile path="/settings/account" routing="path" appearance={profileAppearance} />
    </SettingsSection>
  );
}
