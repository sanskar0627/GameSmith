export function devDatabaseUrl(
  database = "gamesmith",
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const password = env.POSTGRES_PASSWORD?.trim();
  if (!password) return undefined;
  return `postgres://gamesmith:${encodeURIComponent(password)}@localhost:5432/${database}`;
}
