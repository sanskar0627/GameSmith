export type OutageService = "database" | "migrations" | "sandbox" | "queue" | "worker";

export type OutageCopy = {
  title: string;
  body: string;
  steps: string[];
};

const DEVELOPMENT: Record<OutageService, OutageCopy> = {
  database: {
    title: "Postgres is offline.",
    body: "GameSmith can't reach its database, so your games and account can't load yet.",
    steps: ["Open Docker Desktop and wait until it says it is running", "npm run services", "npm run doctor"],
  },
  migrations: {
    title: "The database needs an update.",
    body: "This version of GameSmith expects database changes that haven't been applied yet.",
    steps: ["npm run db:migrate", "Reload this page"],
  },
  sandbox: {
    title: "Sandboxes are offline.",
    body: "Games run in Docker sandboxes, and the sandbox manager isn't answering. Your files are saved.",
    steps: ["Open Docker Desktop and wait until it says it is running", "npm run services", "npm run doctor"],
  },
  queue: {
    title: "The run queue is offline.",
    body: "AGENT_QUEUE is set to redis, but Redis isn't answering, so Smith can't take the job.",
    steps: ["npm run services", "npm run worker", "Or remove AGENT_QUEUE from .env.local to run Smith inside npm run dev"],
  },
  worker: {
    title: "Waiting for a worker.",
    body: "The run is queued, but no worker is running to pick it up.",
    steps: ["npm run worker", "Or use npm run dev:all to start the app and a worker together"],
  },
};

const PRODUCTION: Record<OutageService, OutageCopy> = {
  database: {
    title: "GameSmith is catching its breath.",
    body: "We can't load your games right now. Nothing is lost; give it a minute and try again.",
    steps: [],
  },
  migrations: {
    title: "GameSmith is catching its breath.",
    body: "We're finishing an update. Nothing is lost; give it a minute and try again.",
    steps: [],
  },
  sandbox: {
    title: "Preview is temporarily unavailable.",
    body: "Your game is saved. The preview will start again on its own in a moment.",
    steps: [],
  },
  queue: {
    title: "Smith is taking a short break.",
    body: "We couldn't queue your request. Your game is saved; try again in a minute.",
    steps: [],
  },
  worker: {
    title: "Waiting for a free builder.",
    body: "Your request is in line and will start as soon as a builder frees up.",
    steps: [],
  },
};

export function isDevelopment(env: string | undefined = process.env.NODE_ENV): boolean {
  return env !== "production";
}

export function outageCopy(service: OutageService, development = isDevelopment()): OutageCopy {
  return (development ? DEVELOPMENT : PRODUCTION)[service];
}

export function outageMessage(service: OutageService, development = isDevelopment()): string {
  const copy = outageCopy(service, development);
  const command = copy.steps.find(isCommand);
  return command ? `${copy.title} ${copy.body} Run \`${command}\`.` : `${copy.title} ${copy.body}`;
}

export function isCommand(step: string): boolean {
  return /^npm run [a-z:]+$/.test(step);
}

export type TextSegment = { text: string; code: boolean };

export function splitInlineCode(text: string): TextSegment[] {
  return text
    .split(/(`[^`]+`)/)
    .filter(Boolean)
    .map((part) => (part.startsWith("`") && part.endsWith("`") ? { text: part.slice(1, -1), code: true } : { text: part, code: false }));
}
