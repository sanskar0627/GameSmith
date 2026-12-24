import type { Metadata } from "next";
import { AccountSettings } from "@/components/settings/account-settings";
import { ensureUser } from "@/lib/server/users";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage() {
  await ensureUser();
  return <AccountSettings />;
}
