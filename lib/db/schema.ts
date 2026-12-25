import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { FileMap, GamePlan, MemoryNotes } from "@/lib/workspace/plan";
import type { ServicesUsage } from "@/lib/services/usage";
import type { ServicesConfig } from "@/lib/services/config";
import type { Orientation, Target } from "@/lib/games/targets";
import type { AppListing, ContentRating, DataSafety, MobilePlaytestResult, PrivacyPolicy, ScreenshotAsset, ShipActivity } from "@/lib/ship/types";
import type { PortalSettings } from "@/lib/portals/types";
import type { Attachment, MessagePart } from "@/lib/workspace/types";

export const planEnum = pgEnum("plan", ["free", "forge", "studio"]);
export const gameStatusEnum = pgEnum("game_status", ["draft", "building", "ready", "error"]);
export const gameVisibilityEnum = pgEnum("game_visibility", ["private", "link", "public"]);
export const versionStatusEnum = pgEnum("version_status", ["ready", "error"]);
export const messageRoleEnum = pgEnum("message_role", ["user", "assistant"]);
export const providerEnum = pgEnum("provider", ["anthropic", "openai", "openrouter", "fal"]);
export const keyStatusEnum = pgEnum("key_status", ["valid", "invalid", "unverified"]);
export const ledgerReasonEnum = pgEnum("ledger_reason", [
  "grant",
  "expire",
  "purchase",
  "refund",
  "reserve",
  "release",
  "adjust",
]);
export const runStatusEnum = pgEnum("run_status", ["running", "settled", "failed", "canceled"]);
export const billingModeEnum = pgEnum("billing_mode", ["byok", "credits"]);
export const purchaseKindEnum = pgEnum("purchase_kind", ["pack", "subscription"]);
export const purchaseStatusEnum = pgEnum("purchase_status", ["paid", "refunded"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email"),
  name: text("name"),
  imageUrl: text("image_url"),
  plan: planEnum("plan").notNull().default("free"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  welcomedAt: timestamp("welcomed_at", { withTimezone: true }),
});

export const games = pgTable(
  "games",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    pitch: text("pitch").notNull().default(""),
    genre: text("genre").notNull().default(""),
    status: gameStatusEnum("status").notNull().default("draft"),
    visibility: gameVisibilityEnum("visibility").notNull().default("private"),
    coverSeed: integer("cover_seed")
      .notNull()
      .default(sql`floor(random() * 2147483647)::int`),
    currentVersion: integer("current_version").notNull().default(0),
    modelId: text("model_id"),
    publishedBuildId: uuid("published_build_id").references((): AnyPgColumn => gameBuilds.id, { onDelete: "set null" }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    targets: text("targets").array().$type<Target[]>().notNull().default(sql`'{web}'::text[]`),
    orientation: text("orientation").$type<Orientation>().notNull().default("landscape"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("games_owner_updated_idx").on(t.ownerId, t.updatedAt.desc()),
    check("games_title_length", sql`char_length(${t.title}) between 1 and 120`),
    check("games_current_version_nonneg", sql`${t.currentVersion} >= 0`),
    check("games_orientation", sql`${t.orientation} in ('landscape', 'portrait', 'both')`),
    check("games_targets", sql`cardinality(${t.targets}) between 1 and 3 and ${t.targets} <@ array['web','android','ios']::text[]`),
  ],
);

export const gameVersions = pgTable(
  "game_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    label: text("label").notNull(),
    prompt: text("prompt").notNull().default(""),
    status: versionStatusEnum("status").notNull(),
    filesChanged: integer("files_changed").notNull().default(0),
    snapshotKey: text("snapshot_key"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("game_versions_game_number_uq").on(t.gameId, t.number),
    check("game_versions_number_positive", sql`${t.number} > 0`),
  ],
);

export type BuildFile = { path: string; size: number };

export const gameBuilds = pgTable(
  "game_builds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    contentKey: text("content_key").notNull(),
    files: jsonb("files").$type<BuildFile[]>().notNull(),
    bytes: integer("bytes").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("game_builds_game_created_idx").on(t.gameId, t.createdAt.desc()),
    uniqueIndex("game_builds_content_key_uq").on(t.contentKey),
    check("game_builds_version_nonneg", sql`${t.version} >= 0`),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => agentRuns.id, { onDelete: "set null" }),
    role: messageRoleEnum("role").notNull(),
    parts: jsonb("parts").$type<MessagePart[]>().notNull(),
    attachments: jsonb("attachments").$type<Attachment[]>(),
    createdAt: createdAt(),
  },
  (t) => [index("messages_game_created_idx").on(t.gameId, t.createdAt)],
);

export const webhookEvents = pgTable("webhook_events", {
  id: text("id").primaryKey(),
  source: text("source").notNull(),
  type: text("type").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});

export const providerKeys = pgTable(
  "provider_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: providerEnum("provider").notNull(),
    ciphertext: text("ciphertext").notNull(),
    iv: text("iv").notNull(),
    tag: text("tag").notNull(),
    keyVersion: integer("key_version").notNull(),
    last4: text("last4").notNull(),
    status: keyStatusEnum("status").notNull().default("unverified"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("provider_keys_user_provider_uq").on(t.userId, t.provider),
    check("provider_keys_last4_length", sql`char_length(${t.last4}) <= 4`),
  ],
);

export const wallets = pgTable(
  "wallets",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    granted: integer("granted").notNull().default(0),
    purchased: integer("purchased").notNull().default(0),
    allowance: integer("allowance").notNull().default(0),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("wallets_granted_nonneg", sql`${t.granted} >= 0`),
    check("wallets_purchased_nonneg", sql`${t.purchased} >= 0`),
    check("wallets_period_order", sql`${t.periodEnd} > ${t.periodStart}`),
  ],
);

export const sparkLedger = pgTable(
  "spark_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reason: ledgerReasonEnum("reason").notNull(),
    grantedDelta: integer("granted_delta").notNull().default(0),
    purchasedDelta: integer("purchased_delta").notNull().default(0),
    idempotencyKey: text("idempotency_key").notNull(),
    runId: uuid("run_id"),
    purchaseId: uuid("purchase_id"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("spark_ledger_idempotency_uq").on(t.idempotencyKey),
    index("spark_ledger_user_created_idx").on(t.userId, t.createdAt),
  ],
);

export const purchases = pgTable(
  "purchases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("polar"),
    externalId: text("external_id").notNull(),
    kind: purchaseKindEnum("kind").notNull(),
    offer: text("offer").notNull(),
    amount: integer("amount").notNull(),
    currency: text("currency").notNull(),
    sparks: integer("sparks").notNull(),
    status: purchaseStatusEnum("status").notNull().default("paid"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("purchases_provider_external_uq").on(t.provider, t.externalId),
    index("purchases_user_created_idx").on(t.userId, t.createdAt),
  ],
);

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    plan: planEnum("plan").notNull(),
    status: text("status").notNull(),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => [index("subscriptions_user_idx").on(t.userId)],
);

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    modelId: text("model_id").notNull(),
    provider: providerEnum("provider").notNull(),
    billingMode: billingModeEnum("billing_mode").notNull(),
    status: runStatusEnum("status").notNull().default("running"),
    prompt: text("prompt").notNull().default(""),
    steps: integer("steps").notNull().default(0),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }).notNull().defaultNow(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costMicroUsd: integer("cost_micro_usd").notNull().default(0),
    reservedGranted: integer("reserved_granted").notNull().default(0),
    reservedPurchased: integer("reserved_purchased").notNull().default(0),
    sparksCharged: integer("sparks_charged").notNull().default(0),
    sparksOverage: integer("sparks_overage").notNull().default(0),
    error: text("error"),
    createdAt: createdAt(),
    settledAt: timestamp("settled_at", { withTimezone: true }),
  },
  (t) => [
    index("agent_runs_user_created_idx").on(t.userId, t.createdAt),
    index("agent_runs_game_idx").on(t.gameId),
    uniqueIndex("agent_runs_one_running_uq").on(t.gameId).where(sql`${t.status} = 'running'`),
    check(
      "agent_runs_nonneg",
      sql`${t.reservedGranted} >= 0 and ${t.reservedPurchased} >= 0 and ${t.sparksCharged} >= 0 and ${t.inputTokens} >= 0 and ${t.outputTokens} >= 0`,
    ),
    check(
      "agent_runs_charge_within_hold",
      sql`${t.sparksCharged} <= ${t.reservedGranted} + ${t.reservedPurchased}`,
    ),
  ],
);

export const sandboxes = pgTable("sandboxes", {
  gameId: uuid("game_id")
    .primaryKey()
    .references(() => games.id, { onDelete: "cascade" }),
  status: text("status").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  stoppedAt: timestamp("stopped_at", { withTimezone: true }),
  updatedAt: updatedAt(),
});

export const runUsage = pgTable(
  "run_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id").references(() => agentRuns.id, { onDelete: "set null" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gameId: uuid("game_id").references(() => games.id, { onDelete: "set null" }),
    provider: providerEnum("provider").notNull(),
    modelId: text("model_id").notNull(),
    paidWith: billingModeEnum("paid_with").notNull(),
    outcome: runStatusEnum("outcome").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    reasoningTokens: integer("reasoning_tokens").notNull().default(0),
    steps: integer("steps").notNull().default(0),
    costMicroUsd: integer("cost_micro_usd").notNull().default(0),
    reportedCostMicroUsd: integer("reported_cost_micro_usd"),
    sparksCharged: integer("sparks_charged").notNull().default(0),
    errorCode: text("error_code"),
    units: integer("units").notNull().default(0),
    unit: text("unit"),
    runMode: text("run_mode").$type<"template" | "scratch" | "edit">(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("run_usage_run_model_uq").on(t.runId, t.modelId),
    index("run_usage_user_created_idx").on(t.userId, t.createdAt),
    check(
      "run_usage_nonneg",
      sql`${t.inputTokens} >= 0 and ${t.outputTokens} >= 0 and ${t.cacheReadTokens} >= 0 and ${t.cacheWriteTokens} >= 0 and ${t.reasoningTokens} >= 0 and ${t.costMicroUsd} >= 0 and ${t.sparksCharged} >= 0 and ${t.units} >= 0`,
    ),
    check("run_usage_run_mode", sql`${t.runMode} is null or ${t.runMode} in ('template', 'scratch', 'edit')`),
  ],
);

export const customModels = pgTable(
  "custom_models",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: providerEnum("provider").notNull().default("openrouter"),
    apiId: text("api_id").notNull(),
    label: text("label").notNull(),
    contextWindow: integer("context_window").notNull(),
    maxOutput: integer("max_output").notNull(),
    vision: boolean("vision").notNull().default(false),
    pricing: jsonb("pricing").$type<CustomModelPricing>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("custom_models_user_provider_api_uq").on(t.userId, t.provider, t.apiId),
    check("custom_models_api_id_length", sql`char_length(${t.apiId}) between 3 and 200`),
  ],
);

export type CustomModelPricing = {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  longContext?: { above: number; input: number; output: number; cacheRead?: number; cacheWrite?: number };
};

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Game = typeof games.$inferSelect;
export type NewGame = typeof games.$inferInsert;
export type GameVersionRow = typeof gameVersions.$inferSelect;
export type GameBuild = typeof gameBuilds.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type ProviderKeyRow = typeof providerKeys.$inferSelect;
export type Wallet = typeof wallets.$inferSelect;
export type AgentRun = typeof agentRuns.$inferSelect;
export type RunUsageRow = typeof runUsage.$inferSelect;
export type CustomModelRow = typeof customModels.$inferSelect;
export type Purchase = typeof purchases.$inferSelect;

export const gameMemory = pgTable("game_memory", {
  gameId: uuid("game_id")
    .primaryKey()
    .references(() => games.id, { onDelete: "cascade" }),
  plan: jsonb("plan").$type<GamePlan | null>(),
  fileMap: jsonb("file_map").$type<FileMap>().notNull().default({}),
  notes: jsonb("notes").$type<MemoryNotes>().notNull().default({ decisions: [], issues: [], preferences: [] }),
  summary: text("summary").notNull().default(""),
  summarizedCount: integer("summarized_count").notNull().default(0),
  updatedAt: updatedAt(),
});

export type GameMemory = typeof gameMemory.$inferSelect;

export const nativeBuildStatusEnum = pgEnum("native_build_status", ["queued", "building", "succeeded", "failed"]);
export const storeEnum = pgEnum("store", ["google_play", "app_store"]);
export const storeReleaseStatusEnum = pgEnum("store_release_status", ["uploading", "uploaded", "failed"]);
export const storeStageEnum = pgEnum("store_stage", ["none", "in_review", "live"]);

export const appProjects = pgTable(
  "app_projects",
  {
    gameId: uuid("game_id")
      .primaryKey()
      .references(() => games.id, { onDelete: "cascade" }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    appName: text("app_name").notNull(),
    packageId: text("package_id").notNull(),
    iosBundleId: text("ios_bundle_id"),
    versionName: text("version_name").notNull().default("1.0.0"),
    versionCode: integer("version_code").notNull().default(1),
    lastBuiltCode: integer("last_built_code").notNull().default(0),
    brandColor: text("brand_color").notNull().default("#1a1a2e"),
    listing: jsonb("listing").$type<AppListing>().notNull(),
    contentRating: jsonb("content_rating").$type<ContentRating>().notNull(),
    privacy: jsonb("privacy").$type<PrivacyPolicy>().notNull(),
    dataSafety: jsonb("data_safety").$type<DataSafety>().notNull(),
    privacySlug: text("privacy_slug").notNull(),
    completedSteps: text("completed_steps").array().notNull().default(sql`'{}'::text[]`),
    iconKey: text("icon_key"),
    iconSource: text("icon_source").$type<"generated" | "uploaded">(),
    splashKey: text("splash_key"),
    screenshots: jsonb("screenshots").$type<ScreenshotAsset[]>().notNull().default(sql`'[]'::jsonb`),
    mobilePlaytest: jsonb("mobile_playtest").$type<MobilePlaytestResult>(),
    activity: jsonb("activity").$type<ShipActivity>(),
    keystoreCiphertext: text("keystore_ciphertext"),
    keystoreIv: text("keystore_iv"),
    keystoreTag: text("keystore_tag"),
    keystoreKeyVersion: integer("keystore_key_version"),
    keystoreSha256: text("keystore_sha256"),
    keystoreBackedUpAt: timestamp("keystore_backed_up_at", { withTimezone: true }),
    playStage: storeStageEnum("play_stage").notNull().default("none"),
    appStoreStage: storeStageEnum("app_store_stage").notNull().default("none"),
    playFirstUploadDone: boolean("play_first_upload_done").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("app_projects_owner_package_uq").on(t.ownerId, t.packageId),
    uniqueIndex("app_projects_privacy_slug_uq").on(t.privacySlug),
    check("app_projects_version_code", sql`${t.versionCode} between 1 and 2100000000`),
    check("app_projects_package_id", sql`${t.packageId} ~ '^[a-z][a-z0-9]*(\\.[a-z][a-z0-9]*)+$'`),
  ],
);

export const nativeBuilds = pgTable(
  "native_builds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    platform: text("platform").$type<"android">().notNull().default("android"),
    status: nativeBuildStatusEnum("status").notNull().default("queued"),
    gameBuildId: uuid("game_build_id").references(() => gameBuilds.id, { onDelete: "set null" }),
    gameVersion: integer("game_version").notNull(),
    versionName: text("version_name").notNull(),
    versionCode: integer("version_code").notNull(),
    packageId: text("package_id").notNull(),
    phase: text("phase"),
    log: text("log").notNull().default(""),
    error: text("error"),
    aabKey: text("aab_key"),
    apkKey: text("apk_key"),
    aabBytes: integer("aab_bytes"),
    apkBytes: integer("apk_bytes"),
    report: jsonb("report").$type<Record<string, unknown>>(),
    installToken: text("install_token"),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("native_builds_game_created_idx").on(t.gameId, t.createdAt.desc()),
    uniqueIndex("native_builds_install_token_uq").on(t.installToken),
    uniqueIndex("native_builds_one_active_uq").on(t.gameId).where(sql`${t.status} in ('queued', 'building')`),
  ],
);

export const storeConnections = pgTable(
  "store_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    store: storeEnum("store").notNull(),
    ciphertext: text("ciphertext").notNull(),
    iv: text("iv").notNull(),
    tag: text("tag").notNull(),
    keyVersion: integer("key_version").notNull(),
    label: text("label").notNull(),
    status: keyStatusEnum("status").notNull().default("unverified"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("store_connections_user_store_uq").on(t.userId, t.store)],
);

export const storeReleases = pgTable(
  "store_releases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    nativeBuildId: uuid("native_build_id").references(() => nativeBuilds.id, { onDelete: "set null" }),
    store: storeEnum("store").notNull(),
    track: text("track").notNull(),
    versionCode: integer("version_code").notNull(),
    status: storeReleaseStatusEnum("status").notNull().default("uploading"),
    releaseStatus: text("release_status"),
    error: text("error"),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("store_releases_game_created_idx").on(t.gameId, t.createdAt.desc())],
);

export const assetKindEnum = pgEnum("asset_kind", ["model", "texture", "skybox", "icon", "sfx", "music"]);
export const assetStatusEnum = pgEnum("asset_status", ["queued", "generating", "processing", "ready", "failed"]);
export const assetSourceEnum = pgEnum("asset_source", ["generated", "uploaded"]);

export const gameAssets = pgTable(
  "game_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    runId: uuid("run_id").references(() => agentRuns.id, { onDelete: "set null" }),
    kind: assetKindEnum("kind").notNull(),
    source: assetSourceEnum("source").notNull().default("generated"),
    status: assetStatusEnum("status").notNull().default("queued"),
    name: text("name").notNull(),
    prompt: text("prompt").notNull().default(""),
    style: text("style").notNull().default(""),
    model: text("model"),
    path: text("path"),
    extraPaths: jsonb("extra_paths").$type<string[]>().notNull().default([]),
    contentType: text("content_type"),
    bytes: integer("bytes"),
    paidWith: billingModeEnum("paid_with"),
    costMicroUsd: integer("cost_micro_usd").notNull().default(0),
    sparksCharged: integer("sparks_charged").notNull().default(0),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("game_assets_game_created_idx").on(t.gameId, t.createdAt.desc()),
    check("game_assets_nonneg", sql`${t.costMicroUsd} >= 0 and ${t.sparksCharged} >= 0`),
    check("game_assets_name_len", sql`char_length(${t.name}) between 1 and 60`),
  ],
);

export type GameAsset = typeof gameAssets.$inferSelect;

export const portalConnections = pgTable(
  "portal_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    ciphertext: text("ciphertext").notNull(),
    iv: text("iv").notNull(),
    tag: text("tag").notNull(),
    keyVersion: integer("key_version").notNull(),
    label: text("label").notNull(),
    status: keyStatusEnum("status").notNull().default("unverified"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("portal_connections_user_kind_uq").on(t.userId, t.kind),
    check("portal_connections_kind", sql`${t.kind} in ('itch')`),
    check("portal_connections_label_len", sql`char_length(${t.label}) <= 200`),
  ],
);

export const portalSettings = pgTable("portal_settings", {
  gameId: uuid("game_id")
    .primaryKey()
    .references(() => games.id, { onDelete: "cascade" }),
  settings: jsonb("settings").$type<PortalSettings>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const portalReleases = pgTable(
  "portal_releases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    portal: text("portal").notNull(),
    status: text("status").notNull().default("uploading"),
    target: text("target").notNull(),
    buildId: uuid("build_id").references(() => gameBuilds.id, { onDelete: "set null" }),
    version: integer("version").notNull(),
    bytes: integer("bytes").notNull().default(0),
    log: text("log").notNull().default(""),
    error: text("error"),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("portal_releases_game_created_idx").on(t.gameId, t.createdAt.desc()),
    uniqueIndex("portal_releases_one_active_uq").on(t.gameId, t.portal).where(sql`${t.status} = 'uploading'`),
    check("portal_releases_portal", sql`${t.portal} in ('itch', 'poki', 'crazygames', 'discord', 'telegram', 'youtube')`),
    check("portal_releases_status", sql`${t.status} in ('uploading', 'uploaded', 'failed')`),
  ],
);

export type PortalConnectionRow = typeof portalConnections.$inferSelect;
export type PortalRelease = typeof portalReleases.$inferSelect;

export type AppProject = typeof appProjects.$inferSelect;
export type NativeBuild = typeof nativeBuilds.$inferSelect;
export type StoreConnectionRow = typeof storeConnections.$inferSelect;
export type StoreRelease = typeof storeReleases.$inferSelect;

export const gameServices = pgTable("game_services", {
  gameId: uuid("game_id")
    .primaryKey()
    .references(() => games.id, { onDelete: "cascade" }),
  publicKey: text("public_key").notNull().unique(),
  config: jsonb("config").$type<ServicesConfig>().notNull().default({ boards: [], achievements: [] }),
  usage: jsonb("usage").$type<ServicesUsage>(),
  allowedOrigins: text("allowed_origins").array().notNull().default(sql`'{}'::text[]`),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const playPlayers = pgTable(
  "play_players",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    deviceHash: text("device_hash").notNull(),
    displayName: text("display_name"),
    firstDay: date("first_day").notNull(),
    createdAt: createdAt(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("play_players_game_device_uq").on(t.gameId, t.deviceHash),
    index("play_players_game_first_day_idx").on(t.gameId, t.firstDay),
    check("play_players_name_len", sql`${t.displayName} is null or char_length(${t.displayName}) between 2 and 20`),
  ],
);

export const playSessions = pgTable(
  "play_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    playerId: uuid("player_id")
      .notNull()
      .references(() => playPlayers.id, { onDelete: "cascade" }),
    platform: text("platform").notNull().default("web"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    level: text("level"),
    levelOpen: boolean("level_open").notNull().default(false),
  },
  (t) => [
    index("play_sessions_game_started_idx").on(t.gameId, t.startedAt),
    index("play_sessions_player_idx").on(t.playerId),
    check("play_sessions_platform", sql`${t.platform} in ('web', 'android', 'ios')`),
  ],
);

export const playScores = pgTable(
  "play_scores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    board: text("board").notNull(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => playPlayers.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => playSessions.id, { onDelete: "cascade" }),
    score: doublePrecision("score").notNull(),
    nonce: text("nonce").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("play_scores_game_nonce_uq").on(t.gameId, t.nonce),
    index("play_scores_session_idx").on(t.sessionId),
    index("play_scores_player_idx").on(t.playerId),
  ],
);

export const playBest = pgTable(
  "play_best",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    board: text("board").notNull(),
    period: text("period").notNull(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => playPlayers.id, { onDelete: "cascade" }),
    score: doublePrecision("score").notNull(),
    rankKey: doublePrecision("rank_key").notNull(),
    achievedAt: timestamp("achieved_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.board, t.period, t.playerId] }),
    index("play_best_rank_idx").on(t.gameId, t.board, t.period, t.rankKey.desc().nullsFirst(), t.achievedAt),
    index("play_best_player_idx").on(t.playerId),
  ],
);

export const playSaves = pgTable(
  "play_saves",
  {
    playerId: uuid("player_id")
      .notNull()
      .references(() => playPlayers.id, { onDelete: "cascade" }),
    slot: text("slot").notNull(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    data: jsonb("data").notNull(),
    version: integer("version").notNull().default(1),
    bytes: integer("bytes").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.playerId, t.slot] }), index("play_saves_game_idx").on(t.gameId)],
);

export const playAchievements = pgTable(
  "play_achievements",
  {
    playerId: uuid("player_id")
      .notNull()
      .references(() => playPlayers.id, { onDelete: "cascade" }),
    achievementId: text("achievement_id").notNull(),
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    unlockedAt: timestamp("unlocked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.playerId, t.achievementId] }), index("play_achievements_game_idx").on(t.gameId, t.achievementId)],
);

export const playBatches = pgTable(
  "play_batches",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.id] }), index("play_batches_created_idx").on(t.createdAt)],
);

export const playPlayerDays = pgTable(
  "play_player_days",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => playPlayers.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.day, t.playerId] }), index("play_player_days_player_idx").on(t.playerId, t.day)],
);

export const playDaily = pgTable(
  "play_daily",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    sessions: integer("sessions").notNull().default(0),
    endedSessions: integer("ended_sessions").notNull().default(0),
    sessionMs: bigint("session_ms", { mode: "number" }).notNull().default(0),
    newPlayers: integer("new_players").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.day] })],
);

export const playLevelDaily = pgTable(
  "play_level_daily",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    level: text("level").notNull(),
    starts: integer("starts").notNull().default(0),
    completes: integer("completes").notNull().default(0),
    fails: integer("fails").notNull().default(0),
    quits: integer("quits").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.day, t.level] })],
);

export const playEventDaily = pgTable(
  "play_event_daily",
  {
    gameId: uuid("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    name: text("name").notNull(),
    count: integer("count").notNull().default(0),
    valueSum: doublePrecision("value_sum").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.day, t.name] })],
);

export type GameServices = typeof gameServices.$inferSelect;
export type PlayPlayer = typeof playPlayers.$inferSelect;
export type PlaySession = typeof playSessions.$inferSelect;
