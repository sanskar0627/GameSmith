export const LEGAL_CONTACT_EMAIL = "sanskar0627@gmail.com";
export const LEGAL_OPERATOR = "Sanskar Shukla";
export const LEGAL_EFFECTIVE_DATE = "2026-12-26";

export type LegalItem = string | { lead: string; text: string };

export type LegalSection = {
  id: string;
  title: string;
  paragraphs?: string[];
  items?: LegalItem[];
  after?: string[];
};

export type LegalDocument = {
  path: "/privacy" | "/terms";
  label: string;
  title: string;
  description: string;
  intro: string;
  summary: string[];
  sections: LegalSection[];
};

export const PRIVACY_POLICY: LegalDocument = {
  path: "/privacy",
  label: "Privacy policy",
  title: "Privacy policy",
  description:
    "How GameSmith collects, uses and protects your data: account details from Google or GitHub sign-in, your games and prompts, billing, and the AI providers that build your games.",
  intro: `GameSmith is an AI game maker run by ${LEGAL_OPERATOR}, an independent developer in India. This policy explains what we collect when you use GameSmith, why, who helps us run it, and how you stay in control. "We" and "us" mean ${LEGAL_OPERATOR}, the operator of GameSmith.`,
  summary: [
    "We collect what we need to run your account and build your games, nothing more.",
    "Your prompts and game files are sent to AI model providers so they can build your game.",
    "Google and GitHub sign-in data is used only to sign you in. We never sell it or use it for ads.",
    "Delete a game and it is gone for good after 30 days. Delete your account and your data goes with it.",
  ],
  sections: [
    {
      id: "what-we-collect",
      title: "What we collect",
      items: [
        { lead: "Account details", text: "When you sign in with Google or GitHub, our sign-in provider Clerk shares your name, email address and profile picture with us, plus an account ID. If you sign up with email, we get the email address you enter." },
        { lead: "Your games", text: "The prompts and chat messages you send, the plans Smith writes, the game source files, assets you upload or generate, screenshots, and every saved version." },
        { lead: "Usage and billing", text: "How many sparks each build used, which AI model ran, your plan, and your purchase history. Card payments are handled by Polar, so we never see your card number." },
        { lead: "Your own API keys, if you add them", text: "Keys for Anthropic, OpenAI, OpenRouter or Fal are encrypted before they are stored and are only decrypted to make requests you start." },
        { lead: "Store and portal connections, if you add them", text: "Credentials you give us to publish to app stores or game portals are encrypted the same way." },
        { lead: "Player data for published games", text: "When people play a game you share, GameSmith records anonymous play statistics (sessions, levels, scores, saves and an optional leaderboard name) tied to a random device ID, so you can see how your game is doing. Network addresses are only kept as short-lived hashed values for rate limits." },
        { lead: "Error reports", text: "When something breaks, we send technical details about the error (the page, the error message, a stack trace and your account ID) to Sentry so we can fix it." },
      ],
    },
    {
      id: "how-we-use-it",
      title: "How we use it",
      items: [
        "To sign you in and keep your account secure.",
        "To build, run, save and share your games.",
        "To count sparks, take payments and apply your plan.",
        "To prevent abuse, such as rate limiting and stopping misuse of game sandboxes.",
        "To fix bugs and keep the service working.",
        "To contact you about your account, billing or important changes.",
      ],
      after: ["We do not sell your data, and we do not use it for advertising."],
    },
    {
      id: "ai-providers",
      title: "Your prompts and AI providers",
      paragraphs: [
        "GameSmith builds games with large language models and asset generators. To do that, your prompts, chat messages, relevant game files and error output are sent to the AI provider that runs the model you picked. Depending on your choice, that is Anthropic, OpenAI or OpenRouter (which may route the request to the model's maker), and Fal for generated images, 3D models and sounds.",
        "If you use your own API key, the request runs under your account with that provider and their terms apply to it. Please do not put personal or sensitive information in prompts that you would not want a model provider to process.",
      ],
    },
    {
      id: "google-user-data",
      title: "Google user data",
      paragraphs: [
        "If you sign in with Google, we receive only your name, email address and profile picture. We use them only to create your account, sign you in and show who is signed in. We do not request access to your Gmail, Drive, contacts or any other Google data.",
        "GameSmith's use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements. We do not sell Google user data, use it for advertising, or use it to train AI models, and no person reads it except when you ask us for help, for security reasons, or when the law requires it.",
      ],
    },
    {
      id: "who-we-share-with",
      title: "Who helps us run GameSmith",
      paragraphs: ["We share data only with the services that run GameSmith for us, and only what each one needs:"],
      items: [
        "Clerk, for sign-in and account management.",
        "Polar, for checkout, subscriptions, invoices and refunds.",
        "Anthropic, OpenAI, OpenRouter and Fal, to generate game code and assets from your prompts.",
        "Contabo, which hosts our servers, database and game sandboxes.",
        "Sentry, for error reports.",
      ],
      after: [
        "We may also disclose information if the law requires it, to protect people from harm, or as part of a sale or transfer of GameSmith, in which case this policy keeps applying to your data.",
      ],
    },
    {
      id: "public-games",
      title: "Games you share",
      paragraphs: [
        "Games are private by default. If you share a game by link or make it public, anyone with access can play it and see its title and description. Your chat with Smith and your source files stay private unless you choose to publish or download them.",
      ],
    },
    {
      id: "retention",
      title: "How long we keep data",
      items: [
        "Your account data, games and versions are kept while your account is open.",
        "When you delete a game, it moves out of your library right away and is permanently removed, with its files, versions and play data, after 30 days.",
        "When you delete your account in Settings, we cancel any active subscription, delete your sign-in account at Clerk, and remove your games and their data. Anything that fails to delete on the first try is retried automatically.",
        "We keep purchase records as long as tax and accounting law requires. Error reports are kept only as long as they help us fix problems.",
      ],
    },
    {
      id: "security",
      title: "How we protect it",
      paragraphs: [
        "Connections use HTTPS. API keys and store credentials are encrypted at rest. Every game runs in its own isolated sandbox with no access to other users' games or to GameSmith itself, and games play inside a sandboxed frame that cannot read your GameSmith session. No system is perfectly secure, so if you find a problem, please tell us.",
      ],
    },
    {
      id: "your-rights",
      title: "Your choices and rights",
      items: [
        { lead: "Access and download", text: "You can see all your games, versions and files in GameSmith and download your source code." },
        { lead: "Correct", text: "You can change your name, email and picture in your account settings." },
        { lead: "Delete", text: "You can delete any game, or your whole account, from Settings at any time." },
        { lead: "Ask us", text: `For anything else, such as a copy of your data or a question about how it is used, email ${LEGAL_CONTACT_EMAIL}. We reply within 30 days.` },
      ],
      after: [
        "Depending on where you live, laws such as India's Digital Personal Data Protection Act or the GDPR may give you further rights, including the right to complain to a data protection authority. We honour those requests for every user.",
      ],
    },
    {
      id: "cookies",
      title: "Cookies",
      paragraphs: [
        "GameSmith uses cookies only to keep you signed in (set by Clerk) and to remember whether the app sidebar is open. Your theme choice is saved in your browser's local storage. We do not use advertising or cross-site tracking cookies.",
      ],
    },
    {
      id: "children",
      title: "Children",
      paragraphs: [
        "GameSmith is not directed at children under 13, and you must be at least 13, or the minimum age in your country, to create an account. If you believe a child has given us personal data, email us and we will delete it.",
      ],
    },
    {
      id: "international",
      title: "Where data is processed",
      paragraphs: [
        "GameSmith is run from India, and our servers and service providers may store and process data in other countries, including the European Union and the United States. We use providers that protect data to a standard consistent with this policy.",
      ],
    },
    {
      id: "changes",
      title: "Changes to this policy",
      paragraphs: [
        "If we change this policy, we will update the effective date above. If a change is significant, we will also tell you in the app or by email before it takes effect.",
      ],
    },
    {
      id: "contact",
      title: "Contact",
      paragraphs: [`Questions or requests about your privacy: email ${LEGAL_OPERATOR} at ${LEGAL_CONTACT_EMAIL}.`],
    },
  ],
};

export const TERMS_OF_SERVICE: LegalDocument = {
  path: "/terms",
  label: "Terms of service",
  title: "Terms of service",
  description:
    "The rules for using GameSmith: what you can make, who owns your games, how sparks and billing work, and the limits of the service.",
  intro: `These terms are an agreement between you and ${LEGAL_OPERATOR}, who operates GameSmith. By creating an account or using GameSmith, you agree to them and to our Privacy policy. If you do not agree, please do not use the service.`,
  summary: [
    "You own the games you make. We only host them so they work.",
    "Do not use GameSmith for anything illegal, infringing or abusive.",
    "AI output can be wrong. Check it before you rely on it.",
    "Payments, receipts and refunds are handled by Polar.",
  ],
  sections: [
    {
      id: "the-service",
      title: "The service",
      paragraphs: [
        "GameSmith lets you describe a game and have an AI agent, Smith, design and build it as a browser game you can play, edit, version, share and download. Features, models and limits may change as the product grows. We will try to give notice before removing anything you rely on.",
      ],
    },
    {
      id: "accounts",
      title: "Your account",
      paragraphs: [
        "You must be at least 13, or the minimum age in your country, to use GameSmith. Keep your sign-in secure, and tell us if you think someone else has accessed your account. You are responsible for what happens under your account, including requests made with API keys you add.",
      ],
    },
    {
      id: "acceptable-use",
      title: "Acceptable use",
      paragraphs: ["Please make things that are fun and fair. You agree not to use GameSmith to:"],
      items: [
        "Create or share anything illegal, or content that sexualises minors, promotes violence against people, harasses others, or is hateful.",
        "Infringe anyone's copyright, trademark or other rights, for example by copying someone else's game, characters or art without permission.",
        "Build malware, phishing pages, crypto miners or anything designed to deceive or harm players or devices.",
        "Misuse game sandboxes: no attempts to break out of them, attack other systems from them, mine cryptocurrency, send spam or run workloads that are not about your game.",
        "Probe, overload or get around GameSmith's security, rate limits or billing, or access other users' data.",
        "Resell or automate access to GameSmith in ways that put unreasonable load on the service.",
      ],
      after: ["We may remove content or limit accounts that break these rules."],
    },
    {
      id: "your-games",
      title: "Your games and content",
      paragraphs: [
        "You own the prompts you write, the assets you upload, and the games GameSmith builds for you, to the extent the law allows. GameSmith's shared game runtime and starter template are included in your games, and you may use them freely as part of those games.",
        "To run the service, you give us permission to store, process, build and display your content for you. When you share or publish a game, you also give us a worldwide, royalty-free license to host it, serve it to players, and show its title, description and screenshots where you shared it, until you make it private or delete it. You confirm you have the rights to anything you upload or ask Smith to use.",
      ],
    },
    {
      id: "ai-output",
      title: "AI output",
      paragraphs: [
        "Games, code, text and assets are generated by AI models. They can contain bugs, mistakes, or by chance resemble existing work. GameSmith does not guarantee that output is correct, original, or fit for a particular purpose. Review and test what Smith makes before you publish or sell it, and you are responsible for how you use it.",
      ],
    },
    {
      id: "sparks-and-billing",
      title: "Sparks, plans and billing",
      items: [
        "Sparks are GameSmith's usage credits. Builds and generated assets use sparks based on the model and the work done. Sparks have no cash value, cannot be transferred, and are not refundable except where the law requires it or as stated below.",
        "Paid plans renew automatically each billing period until you cancel. You can cancel anytime, and you keep your plan until the end of the period you paid for.",
        "Checkout, invoices, taxes and refunds are handled by Polar as our merchant of record, and Polar's terms apply to your purchase.",
        `If something went wrong with a purchase, email ${LEGAL_CONTACT_EMAIL} within 14 days and we will review it fairly. When a purchase is refunded, the matching sparks are removed from your balance.`,
        "If you use your own API keys, the provider bills you directly for that usage, and GameSmith does not charge sparks for it.",
        "We may change prices. Changes to a subscription apply from your next billing period, and we will tell you in advance.",
      ],
    },
    {
      id: "third-party",
      title: "Third-party services",
      paragraphs: [
        "GameSmith relies on other services such as Clerk, Polar, AI model providers, app stores and game portals. Their terms apply when you use them through GameSmith, and we are not responsible for their availability or actions.",
      ],
    },
    {
      id: "termination",
      title: "Ending your use",
      paragraphs: [
        "You can stop using GameSmith and delete your account at any time from Settings. We may suspend or close an account that seriously or repeatedly breaks these terms, puts others at risk, or where the law requires it. Where we reasonably can, we will tell you why and give you a chance to download your games first. Sections that by their nature should continue, such as ownership, disclaimers and liability limits, survive after your account ends.",
      ],
    },
    {
      id: "disclaimers",
      title: "Disclaimers",
      paragraphs: [
        "GameSmith is provided as is and as available. We work hard to keep it running and your data safe, but we do not promise it will always be available, error free, or that saved data can never be lost. Keep your own copies of games that matter to you.",
      ],
    },
    {
      id: "liability",
      title: "Limits on liability",
      paragraphs: [
        "To the extent the law allows, GameSmith and its operator are not liable for indirect, incidental, special or consequential losses, or for lost profits, data or goodwill. Our total liability for any claim related to GameSmith is limited to the greater of the amount you paid us in the 12 months before the claim, or 1,000 Indian rupees. Nothing in these terms limits liability that cannot be limited by law.",
      ],
    },
    {
      id: "indemnity",
      title: "Your responsibility for claims",
      paragraphs: [
        "If someone brings a claim against us because of content you created or shared, or because you broke these terms, you agree to cover the reasonable costs of that claim.",
      ],
    },
    {
      id: "law",
      title: "Governing law",
      paragraphs: [
        "These terms are governed by the laws of India. Courts in Bhopal, Madhya Pradesh have jurisdiction over any dispute, unless the law where you live gives you the right to bring a claim there. Before going to court, please email us so we can try to sort it out.",
      ],
    },
    {
      id: "changes",
      title: "Changes to these terms",
      paragraphs: [
        "We may update these terms as GameSmith changes. We will update the effective date above, and for significant changes we will tell you in the app or by email before they take effect. If you keep using GameSmith after that, the new terms apply.",
      ],
    },
    {
      id: "contact",
      title: "Contact",
      paragraphs: [`Questions about these terms: email ${LEGAL_OPERATOR} at ${LEGAL_CONTACT_EMAIL}.`],
    },
  ],
};

export const LEGAL_DOCUMENTS = [PRIVACY_POLICY, TERMS_OF_SERVICE] as const;
