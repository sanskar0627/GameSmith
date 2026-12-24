import type { Metadata } from "next";
import { AccountSettings } from "@/components/settings/account-settings";
import { ensureUser } from "@/lib/server/users";

export const metadata: Metadata = { title: "Account" };

/**
 * Clerk's hosted account screens (profile, email addresses, connected
 * accounts, password, active sessions), styled into the settings page.
 * Account deletion lives in General > Danger zone, which also cleans up
 * games, keys and sandboxes.
 */
export default async function AccountPage() {
  await ensureUser();
  return <AccountSettings />;
}
