# Formal models

TLA+ and Alloy models of the parts of GameSmith where a race or a missing check would lose work, money or privacy. The spec files hold no comments; this file explains them.

Run everything with:

```
bash formal/run.sh
```

It downloads the pinned tools on first use into `~/.cache/gamesmith-formal` (override with `FORMAL_TOOLS`) and checks their published SHA-1:

| Tool | Source | SHA-1 |
| --- | --- | --- |
| `tla2tools.jar` v1.7.4 (TLC) | GitHub release `tlaplus/tlaplus` v1.7.4 | `bee4a54f3ee3d4afc347c3240ec2d9e93b075104` (matches the release page) |
| Alloy 6.2.0 | Maven Central `org.alloytools:org.alloytools.alloy.dist:6.2.0` | `f399311928e4e9f5cc8a6c09facc36c6dd4f4b9c` (matches the `.sha1` on Maven Central) |

`run.sh` needs Java 17+ and Node 22.18+ (the route generator imports `lib/server/csrf.ts` with Node's built-in type stripping). It exits non-zero when a model that should hold has a counterexample, when a documented counterexample disappears (the model stopped seeing the bug it was built to see), when an Alloy sanity `run` has no instance (the checks would be vacuous), or when Alloy misses a hole that `run.sh` injects into the route list on purpose.

CI: `.github/workflows/formal.yml` runs it on demand and on pushes or pull requests that touch the modeled modules.

Every spec has a `Fixed` constant. `Fixed = TRUE` models the code as it is now. `Fixed = FALSE` models the code before this work, and `run.sh` checks that TLC still finds the counterexamples listed below in that mode.

## 1. Agent run lifecycle: `tla/AgentRuns.tla`

Runs, games and one deleter per game. A run goes `idle -> checked -> running -> settled | failed | canceled` (or `rejected`); its executor goes `none -> pending -> queued -> exec -> done | dead`.

| Action | Code |
| --- | --- |
| `Request` (access check, sweep, look for a running run) | `lib/server/agent/service.ts:108-120` |
| `Insert` (the `agent_runs` row; partial unique index on running runs) | `lib/server/billing/runs.ts:27-90`, `lib/db/schema.ts` `agent_runs_one_running_uq`, `service.ts:163-172` |
| `Dispatch` / `DispatchFails` (BullMQ add, `attempts: 1`; on error the run is finished as failed) | `lib/server/agent/queue.ts:45-48`, `service.ts:194-200` |
| `WorkerStart` (load; return if not running; fail if the game is deleted) | `lib/server/agent/runner.ts:114-130` |
| `SaveVersion` (the `checkpoint` save) | `runner.ts:372-403` |
| `Finish` (`settleRun`: retries, fallback, or left for the sweep) | `runner.ts:1011`, `lib/server/billing/runs.ts:245-269` |
| `FinishRun` (row locked `FOR UPDATE`, no-op unless still running) | `runs.ts:162-169` |
| `Fence` (heartbeat finds the row no longer running, or its game soft-deleted, and aborts) | `runner.ts` `beat` (the update is `WHERE status = 'running' AND EXISTS (game not deleted)`) |
| `Work` / `HeartbeatOk` (one model step between two heartbeats; only with `LostCancel`) | `runner.ts` step loop and `beat` |
| `DeleteCancelLost` (the Redis cancel after a delete fails, or never happens: account deletion soft-deletes games without cancelling) | `actions.ts` `deleteGameAction` (`.catch`), `lib/server/users.ts` `softDeleteUser` |
| `Crash` (worker dies; `maxStalledCount: 0` so BullMQ never redelivers) | `worker/main.mts:36-41` |
| `GoStale` / `Beat` (30 s heartbeat, 3 min staleness) | `runner.ts:247-270`, `lib/server/games/lock.ts:10` |
| `Sweep` | `service.ts:56-85`, `worker/main.mts:69-75` |
| `Cancel` (Redis cancel flag, polled every second) | `service.ts:224-227`, `runner.ts:230-240` |
| `DeleteRead` / `DeleteWrite` / `DeleteCancel` | `lib/server/games/actions.ts:95-102` |

Invariants: `OneRunningPerGame`, `SettledExactlyOnce` (settle counter stays at most 1 and is 1 exactly for terminal runs), `NoSaveByStoppedRun`, `DeleteCancelsRuns` (after a delete finishes, every running run of that game has its cancel flag). Liveness under weak fairness of the system steps (not of user actions): `EveryRunEnds`, `ExecutorsStop`, `CanceledRunEnds`.

Two more constants: `FenceOnDelete` (TRUE: the heartbeat also aborts a run whose game is deleted, added in audit3) and `LostCancel` (TRUE: a delete's cancel signal can be lost, and model steps are counted between heartbeats). With `LostCancel` the invariant `BoundedWorkAfterDelete` says a run does at most one heartbeat interval of work after its game is deleted, and `DeletedRunsEnd` that its executor stops.

Bounds: `AgentRuns_fixed.cfg` 3 runs on 2 games (two on one game), all safety invariants: 1,063,375 distinct states, about 1 to 3 minutes. `AgentRuns_live.cfg` 2 runs on 1 game with the liveness properties: 5,875 distinct states, 8 s. `AgentRuns_lostcancel.cfg` 2 runs on 1 game, lost cancels, all safety and liveness properties except `DeleteCancelsRuns` (which a lost cancel breaks by definition): 30,165 distinct states, about 1 minute.

Counterexamples (pre-fix mode) and what they mapped to:

- `NoSaveByStoppedRun` (8 steps): run starts, heartbeat goes stale while the executor is alive, the sweep fails the run, the executor then saves a version. Real: the runner never looked at its own row again, so a swept run kept writing versions (and could race a new run on the same game). Fix: the save transaction locks the game and run rows and refuses unless the run is still `running` and the game not deleted (`runner.ts:372-381`), and the heartbeat update is `WHERE status = 'running'`; zero rows aborts the run (`runner.ts:260-266`). Regression: `tests/formal-regressions.test.ts` "AgentRuns NoSaveByStoppedRun".
- `DeleteCancelsRuns` (6 steps): delete reads "no running run", a create inserts its run, delete marks the game deleted and cancels nothing. Real: `deleteGameAction` read the active run before the soft delete, and `startRun` inserted without rechecking `deleted_at` (the soft delete is an ordinary `UPDATE`, whose row lock does not conflict with the foreign key check of the insert). Fix: `startRun` locks the game row `FOR UPDATE` filtered on `deleted_at IS NULL` in the insert's transaction (`runs.ts:91-98`), and the delete looks for running runs after the soft delete (`actions.ts:97-99`). Regression: "AgentRuns DeleteCancelsRuns".
- `AtMostOneExecutorPerGame` is violated even with `Fixed = TRUE` (11 steps): a swept zombie executor is still running when the next run starts. This is a documented limitation, not a bug that can be closed in the database: the zombie stops at its next heartbeat (at most 30 s) and can no longer save a version or settle, but file writes it makes in that window are not fenced because the sandbox manager has no notion of run ownership. `run.sh` keeps checking that this trace exists so the README stays honest.
- `BoundedWorkAfterDelete` (9 steps, `AgentRuns_lostcancel_prefix.cfg`, `FenceOnDelete = FALSE`): a run executes, its game is deleted, the cancel is lost (Redis down, or the owner deleted their account), and the heartbeat keeps succeeding because it only looked at the run row, so the run keeps calling the model and spending sparks until it ends on its own. Real. Fix: the heartbeat update also requires the game to be not deleted; zero rows aborts the run, which settles as canceled. Regression: `tests/chaos-runner.test.ts` "a game deleted while the cancel signal is lost stops its run at the next heartbeat".
- `SettledExactlyOnce` and `OneRunningPerGame` hold in both modes: the row lock plus the `status = 'running'` guard in `finishRun` and the partial unique index already gave exactly-once settlement across worker crash, BullMQ stall, settle retries and the sweep.

## 2. Sparks billing: `tla/Sparks.tla`

One wallet (granted and purchased buckets), runs, Polar orders. The ledger is modeled as a set of idempotency keys plus running sums; `Apply` changes the wallet only when the key is new, mirroring `applyLedger` (`lib/server/billing/wallet.ts:25-64`).

| Action | Code |
| --- | --- |
| `StartRun` (hold `min(available, budget)`, granted first) | `lib/server/billing/runs.ts:56-87` |
| `ExtendRun` (key `run:<id>:reserve:<held>`) | `runs.ts:100-134` |
| `Spend` (usage grows, may pass the hold) | runner budget stop condition, `runner.ts` `extendRun` call |
| `FinishRun` (charge `min(owed, held)`, granted first, release the rest) | `runs.ts:162-237` |
| `NewPeriod` (expire the granted balance, grant the allowance) | `wallet.ts:88-133` |
| `OrderPaid` (delivery id dedupe, purchase unique, key `order:<id>`) | `lib/server/webhooks/polar.ts:35-46, 78-117` |
| `OrderRefunded` (cumulative `refunded_amount`, key `refund:<id>:<amount>`) | `polar.ts:119-151` |

Invariants: `BalancesNeverNegative`, `LedgerMatchesWallet`, `ChargeWithinHold`, `PurchasedConserved` (purchased balance + purchased held by running runs + purchased charged + taken back by refunds equals everything bought), `RefundNeverExceedsPack`, `UnusedHoldsReturned` (no unused hold of the current period is kept).

Bounds (`Sparks_fixed.cfg`): 2 runs, 2 orders, allowance 3, pack 2, budget 2, cost up to 2, one extension per run, one period change, refunds at 50% and 100% delivered any number of times, symmetry over runs and orders: 772,653 distinct states, about 45 s to 1 min.

Counterexamples (pre-fix mode):

- `RefundNeverExceedsPack` (6 steps): buy two packs, refund one order 50%, then 100%. Polar's `refunded_amount` is the running total, and each event took back `sparks * refunded_amount / total` again, so a partial then full refund took back 150% of the pack (out of other packs' sparks). Real. Fix: subtract what earlier refund entries of that purchase already took back (`polar.ts:129-133, 145-151`). Regression: `tests/polar-webhook.test.ts` "a partial refund followed by the full refund takes back the pack once".
- `UnusedHoldsReturned` (5 steps): a run starts before a period change, holds more after it (from the new allowance), then ends; `finishRun` returned no granted sparks for any run created before the period start, so the unused part of the new-period hold was lost. Real (month end, or buying a plan mid-run). Fix: reserve ledger entries are tagged with the period they were taken in; a run spanning a period change gets back at most what it held from the current period, and the old-period hold is charged first (`runs.ts:136-143, 214-216`). Regressions: `tests/billing.test.ts` "returns the unused part of a hold taken from the new period's allowance..." and "charges an old-period hold before the new-period part of it".
- `BalancesNeverNegative`, `LedgerMatchesWallet`, `PurchasedConserved`, `ChargeWithinHold` hold in both modes. Duplicate webhook deliveries, duplicate settle calls and concurrent runs on several games never double charge (TLC explores every interleaving of two runs and both orders).

## 3. Versions, restore, publish, editor writes: `tla/GameEdits.tla`

One game, one agent run, one editor (manual writes and autosave), a restore and a publish. `live` is the sandbox content, `snap[n]` the snapshot file `v<n>`, `rows` committed `game_versions` rows and `pending` rows inserted by a transaction that has not committed yet (other transactions do not see them, so `max(number)` reads past them).

| Action | Code |
| --- | --- |
| `AgentInsert` (run insert; the foreign key check already waits on a `FOR UPDATE` game lock) | `runs.ts:27-90` |
| `AgentReadNumber` / `AgentSnapshot` / `AgentInsertVersion` (pre-fix save: number and snapshot outside any lock) | old `runner.ts` save |
| `AgentSaveAtomic` (save under the game row lock) | `runner.ts:372-403` |
| `ManualCheck` / `ManualWrite` (pre-fix: `assertNoLiveRun` then write) | old `lib/server/sandbox/service.ts` `awake(..., { edit: true })` |
| `ManualWriteShared` (`FOR SHARE` on the game, live run check and write in one transaction) | `lib/server/games/lock.ts:39-57`, `sandbox/service.ts:129-175` |
| `RestoreLock` ... `RestoreCommit` (keep unsaved edits as a version, start from the snapshot, kit sync, new version) | `lib/server/games/versions.ts:244-297`, `lock.ts:60-90` |
| `PublishLock` / `PublishReadFirst` / `PublishReadSecond` (build read under the lock) | `lib/server/games/publish.ts:110-140` |
| `GoStale` (heartbeat older than 3 minutes while the run is alive; `withGameLock` then treats the game as free) | `lock.ts:10-26` |

Invariants: `HistoryIntact` (every committed version's snapshot file holds what that version recorded), `RestoreKeepsHistory`, `NoManualWriteDuringRun`, `LockedOperationsIsolated` (nothing writes the sandbox while a restore or publish holds the game), `PublishSnapshotConsistent`.

Bounds: up to 6 versions, 2 editor writes. `GameEdits_fixed.cfg`: 661 distinct states. `GameEdits_fixed_stale.cfg` (stale heartbeats allowed, checks the history invariants): 3,581 distinct states. Both under 2 s.

Counterexamples (pre-fix mode):

- `LockedOperationsIsolated` (4 steps) and `PublishSnapshotConsistent` (6 steps): an editor write passed its "no live run" check, then a restore or publish took the lock, then the write landed in the middle of it (lost by the restore, or half in the published build). Real whenever the sandbox was already running (when it was stopped, the `sandboxes` upsert's foreign key check happened to wait on the lock). Fix: editor writes, deletes and renames run inside `withGameEditLock` (`FOR SHARE` on the game, same transaction as the check). Regression: "GameEdits LockedOperationsIsolated".
- `NoManualWriteDuringRun` (5 steps): the editor check passes, a run starts, the write lands under the agent. Fixed by the same share lock: `startRun` now takes `FOR UPDATE` on the game, which waits for in-flight editor writes, and later writes see the live run and get 409.
- `HistoryIntact` (13 steps, stale-heartbeat mode): the agent reads `max(number) + 1`, its heartbeat looks stale so a restore takes the game, the agent's snapshot `v<n>` and the restore's snapshot of the same number overwrite each other, and the committed version `n` points at the wrong files. Real but needs a run whose heartbeat is three minutes old while it still works. Fix: the agent numbers, snapshots and inserts its version inside one transaction holding the game row (`runner.ts:372-403`), so it waits for the restore. Regression: "GameEdits HistoryIntact".
- An earlier draft of this model let a run start while a restore held the game. The regression test written for it passed on the old code: Postgres makes the `agent_runs` insert's foreign key check wait for the `FOR UPDATE` lock. The model was corrected (`AgentInsert` waits in both modes) and the test kept as a guard.
- With stale heartbeats, `LockedOperationsIsolated` and `NoManualWriteDuringRun` can still fail in the fixed code: a live executor whose heartbeat is three minutes behind looks dead to `withGameLock` and the editor. That window closes when the sweep fails the run (its next heartbeat then aborts it). Documented, not checked.

- Since audit3 the share lock in `withGameEditLock` and the update lock in `startRun` wait at most `GAME_LOCK_WAIT_MS` (5 s) and then refuse with 409 `locked`, and editor writes take one of `GAME_EDIT_SLOTS` (5) per-process slots. A refused write or insert is the action not being taken, so `ManualWriteShared` and `AgentInsert` (atomic, disabled while the game is held) still describe the code; no model change was needed.

## 4. Authorization: `alloy/access.als`, `alloy/checks.als`, `alloy/gen-routes.mjs`

`gen-routes.mjs` walks `app/api/**/route.ts` and writes `alloy/generated/routes.als` (40 routes today) with, per route:

- exported HTTP methods;
- the guard: `PlayGuard` (`handlePlay` or `playPreflight`), `SignatureGuard` (`validateEvent`, `verifyWebhook`), `OwnerGuard` (Clerk session through `requireApiUser`, `ownerId()` or `auth()`), else `NoGuard`;
- `scoped`: whether the handler, or a function it calls with the signed-in user id (followed through imports up to 6 calls deep), checks ownership (`requireGameAccessFor(..., "write")`, `withGameLock`, `withGameEditLock`, an `ownerId`/`userId` equality in SQL). This is a text heuristic; a route it cannot prove is reported, not assumed;
- `blockedCrossSite`: the methods for which the real `blocksUnsafeCrossOrigin` (`lib/server/csrf.ts:41-45`, used by `proxy.ts:14-17`) refuses a cross-site request, computed by calling that function on a sample path.

`access.als` models users (owner, other, signed out = no viewer), games with `private`/`link`/`public` visibility, deletion, owner deletion, published builds and content keys, native builds with install tokens, play sessions, the platform play origins (app, content, `null`, native) and per-game allowed site origins. Policy predicates mirror `canAccessGame` (`lib/server/games/access.ts:24-49`), the play origin rule (`lib/server/play/http.ts:32-47, 107-134`), `liveGame` and session claims (`lib/server/play/service.ts:62-89`), build content lookup (`publish.ts:240-266`) and the key rotation on going private (`lib/server/games/queries.ts:156`).

Assertions, all without counterexample at scope 3 (4 requests, 6 keys, 6 origins), about 1 minute in total:

| Assertion | Meaning |
| --- | --- |
| `NoForeignGameAccess` | any allowed request to `/api/games/**` comes from the owner of a game that is not deleted; covers reading and writing versions, runs, assets, files, builds, ship projects, keystores, install links, portal packages |
| `SignedOutOnlyReachesPublicSurfaces` | a signed-out request only gets through on play, webhooks or health |
| `CookieRoutesRefuseCrossSiteWrites` | every unsafe method of a cookie-authenticated route is refused cross-site |
| `CsrfExemptionsOnlyPlayAndWebhooks` | the routes the proxy lets through cross-site are exactly `/api/v1/play/**` and `/api/webhooks/**`, and none of them reads the Clerk session |
| `EveryRouteGuarded` | only health routes have no guard, and they are read-only |
| `GameRoutesCheckOwnership` | every signed-in `[gameId]` route reaches an ownership check |
| `PlaySessionsStayInTheirGame` | a play session token of one game never authorizes a request for another |
| `PlayOriginsArePerGame` | a third-party site origin is accepted only for the games whose owner allowed it |
| `NoPlayOnDeletedOrUnpublished` | play services answer only for published, undeleted games |
| `PrivateContentNeedsAFreshKey` | after a game goes private, no content key shown before works |

Four sanity `run` commands show the model is not vacuous (an owner can write, a signed-out player can post to a published game, an allowed site origin works, a cross-site write is refused). `run.sh` also injects three holes into a copy of the generated route list (drop one route's ownership check, unblock a cookie route cross-site, remove a guard) and requires Alloy to find each.

No counterexample in the current code. Design notes surfaced while modeling (no change made):

- Play services (`/api/v1/play/**`) ignore visibility on purpose: published games run on itch, native shells and custom domains, so a game made private keeps its services public key and its leaderboards answer to anyone holding the key from the shipped bundle. Only content keys rotate.
- The per-game allowed origins are a browser-side control. `Origin: null` (sandboxed iframes) and non-browser clients are always accepted, so the origin list keeps honest sites from embedding a game's services but is not an authentication boundary; play data is scoped by the public key and the signed session token.
- Install links (`/install/<token>`) are capability URLs shown only to the owner, and they keep working while the game is private (until it is deleted).
- Server actions (rename, visibility, delete, allowed origins, portal connections) are not in `app/api` and are not covered by the generated route list; they rely on Next.js's built-in Origin check for actions and do their own `requireGameAccessFor(..., "write")` / owner-filtered SQL.

## 5. First-version salvage with a compiled theme: `tla/Salvage.tla`

The runner's last resort when a build turn leaves the game broken (`runner.ts` `finalizeVersion`): try the agent's edits, then put back the compiled (themed) baseline, then the untouched template. `editOk` and `compiledOk` are chosen freely in the initial state (any of them may fail to build); the pristine template always builds (templates are type-checked in CI by `tests/theme-compiler.test.ts` and `tests/templates-real.test.ts`).

Invariants: `SavedVersionBuilds` (the version saved by the ladder builds), `KeepsWorkingEdits` (edits that build are never thrown away), `KeepsWorkingTheme` (a compiled theme that builds is never thrown away for the raw template). Liveness: `AlwaysSaves`.

Counterexample (pre-fix, `Salvage_prefix.cfg`): `SavedVersionBuilds` (3 steps): the edits fail, the compiled theme fails too, and the ladder ended at the compiled baseline and saved it with `force`, so the first version did not build. Real if a theme spec ever renders a `theme.ts` that fails the template's types (the class of bug cdd8c64 fixed for enum casts). Fix: when a compiled baseline exists, the ladder adds a last step that restores the untouched template files and only that step is forced. Regression: `tests/theme-runner.test.ts` "falls back to the untouched template when the compiled theme itself does not build".
