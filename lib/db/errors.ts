const SETUP_HINTS: Record<string, string> = {
  ECONNREFUSED: "Cannot reach the database. Start it with `npm run db:up`, and check DATABASE_URL in .env.local.",
  ENOTFOUND: "Cannot resolve the database host. Check DATABASE_URL in .env.local.",
  "42P01": "The database has no GameSmith tables yet. Run `npm run db:migrate`.",
  "28P01": "The database rejected the username or password in DATABASE_URL.",
  "3D000": "The database named in DATABASE_URL does not exist. Run `npm run db:up` (it creates it) or fix the URL.",
};

function codeOf(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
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

export function explainDbError(error: unknown): unknown {
  const code = codeOf(error);
  if (!code) return error;
  return new Error(`${SETUP_HINTS[code]} (${code})`, { cause: error });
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
