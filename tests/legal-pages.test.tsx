import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PrivacyPage, { metadata as privacyMetadata } from "@/app/(site)/privacy/page";
import TermsPage, { metadata as termsMetadata } from "@/app/(site)/terms/page";
import sitemap from "@/app/sitemap";
import { LEGAL_CONTACT_EMAIL, LEGAL_DOCUMENTS } from "@/lib/legal/documents";
import { absoluteUrl } from "@/lib/seo/site-url";

describe("legal pages", () => {
  it("renders the privacy policy with the facts Google review looks for", () => {
    const html = renderToStaticMarkup(<PrivacyPage />);
    expect(html).toContain("<h1");
    expect(html).toContain("Privacy policy");
    expect(html).toContain(`mailto:${LEGAL_CONTACT_EMAIL}`);
    expect(html).toContain("Google API Services User Data Policy");
    expect(html).toContain("Limited Use");
    expect(html).toContain('dateTime="2026-12-26"');
    expect(html).toContain('href="/terms"');
    expect(privacyMetadata.alternates?.canonical).toBe("/privacy");
  });

  it("renders the terms of service", () => {
    const html = renderToStaticMarkup(<TermsPage />);
    expect(html).toContain("Terms of service");
    expect(html).toContain("Acceptable use");
    expect(html).toContain("laws of India");
    expect(html).toContain('href="/privacy"');
    expect(termsMetadata.alternates?.canonical).toBe("/terms");
  });

  it("gives every section a unique anchor and uses no em dashes", () => {
    for (const document of LEGAL_DOCUMENTS) {
      const ids = document.sections.map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(JSON.stringify(document)).not.toContain("\u2014");
    }
  });

  it("lists both pages in the sitemap", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toContain(absoluteUrl("/privacy"));
    expect(urls).toContain(absoluteUrl("/terms"));
  });
});
