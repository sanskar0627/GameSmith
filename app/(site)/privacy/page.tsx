import type { Metadata } from "next";

import { LegalDocumentView } from "@/components/legal/legal-document";
import { PRIVACY_POLICY } from "@/lib/legal/documents";
import { pageMetadata } from "@/lib/seo/metadata";

export const metadata: Metadata = pageMetadata({
  title: PRIVACY_POLICY.title,
  description: PRIVACY_POLICY.description,
  path: PRIVACY_POLICY.path,
});

export default function PrivacyPage() {
  return <LegalDocumentView document={PRIVACY_POLICY} />;
}
