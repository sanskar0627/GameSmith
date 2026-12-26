const UNREACHABLE = "Cannot reach the database. Start the local services with `npm run services` (Docker must be running), and check DATABASE_URL in .env.local.";
const SLOW = "The database did not answer in time. Check that Postgres is running (`npm run services`) and that DATABASE_URL in .env.local is right.";
const UNRESOLVED = "Cannot resolve the database host. Check DATABASE_URL in .env.local.";

const SETUP_HINTS: Record<string, string> = {
  ECONNREFUSED: UNREACHABLE,
  ECONNRESET: UNREACHABLE,
  EHOSTUNREACH: UNREACHABLE,
  ENETUNREACH: UNREACHABLE,
  CONNECTION_CLOSED: UNREACHABLE,
  CONNECTION_ENDED: UNREACHABLE,
  CONNECTION_DESTROYED: UNREACHABLE,
  CONNECT_TIMEOUT: SLOW,
  ETIMEDOUT: SLOW,
  ENOTFOUND: UNRESOLVED,
  EAI_AGAIN: UNRESOLVED,
  "57P03": "The database is still starting up. Wait a few seconds and try again.",
  "42P01": "The database has no GameSmith tables yet. Run `npm run db:migrate`.",
  "42703": "The database is missing recent GameSmith changes (a migration has not run). Run `npm run db:migrate`.",
  "28P01": "The database rejected the username or password in DATABASE_URL.",
  "3D000": "The database named in DATABASE_URL does not exist. Run `npm run services` (it creates it) or fix the URL.",
};

export type DatabaseProblem = { code: string; hint: string };

export class DatabaseUnavailableError extends Error {
  constructor(
    public readonly code: string,
    public readonly hint: string,
    cause?: unknown,
  ) {
    super(`${hint} (${code})`, { cause });
    this.name = "DatabaseUnavailableError";
  }
}

function codeOf(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; current && depth < 6; depth++) {
    if (current instanceof DatabaseUnavailableError) return current.code;
    const candidate = current as { code?: unknown; errors?: unknown[]; cause?: unknown };
    if (typeof candidate.code === "string" && candidate.code in SETUP_HINTS) return candidate.code;
    if (Array.isArray(candidate.errors)) {
      const inner = candidate.errors.map(codeOf).find(Boolean);
      if (inner) return inner;
    }
    current = candidate.cause;
  }
  return undefined;
}

export function databaseProblem(error: unknown): DatabaseProblem | null {
  const code = codeOf(error);
  return code ? { code, hint: SETUP_HINTS[code] } : null;
}

const SCHEMA_CODES = new Set(["42P01", "42703"]);

export function needsMigration(problem: DatabaseProblem): boolean {
  return SCHEMA_CODES.has(problem.code);
}

export function explainDbError(error: unknown): unknown {
  if (error instanceof DatabaseUnavailableError) return error;
  const problem = databaseProblem(error);
  if (!problem) return error;
  return new DatabaseUnavailableError(problem.code, problem.hint, error);
}

export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    const e = current as { code?: unknown; constraint_name?: unknown; constraint?: unknown; cause?: unknown };
    if (e.code === "23505") return !constraint || (e.constraint_name ?? e.constraint) === constraint;
    current = e.cause;
  }
  return false;
}
