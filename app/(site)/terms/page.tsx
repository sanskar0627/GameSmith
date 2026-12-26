import type { Metadata } from "next";

import { LegalDocumentView } from "@/components/legal/legal-document";
import { TERMS_OF_SERVICE } from "@/lib/legal/documents";
import { pageMetadata } from "@/lib/seo/metadata";

export const metadata: Metadata = pageMetadata({
  title: TERMS_OF_SERVICE.title,
  description: TERMS_OF_SERVICE.description,
  path: TERMS_OF_SERVICE.path,
});

export default function TermsPage() {
  return <LegalDocumentView document={TERMS_OF_SERVICE} />;
}
