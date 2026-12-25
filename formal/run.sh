#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/.." && pwd)"
tools="${FORMAL_TOOLS:-$HOME/.cache/gamesmith-formal}"
workers="${FORMAL_WORKERS:-2}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

TLA_URL="https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar"
TLA_SHA1="bee4a54f3ee3d4afc347c3240ec2d9e93b075104"
ALLOY_URL="https://repo1.maven.org/maven2/org/alloytools/org.alloytools.alloy.dist/6.2.0/org.alloytools.alloy.dist-6.2.0.jar"
ALLOY_SHA1="f399311928e4e9f5cc8a6c09facc36c6dd4f4b9c"

fetch() {
  local url="$1" sha="$2" out="$3"
  if [[ -f "$out" ]] && echo "$sha  $out" | sha1sum -c --status; then return; fi
  mkdir -p "$(dirname "$out")"
  for attempt in 1 2 3 4 5; do
    if curl -fsSL --retry 3 -o "$out.part" "$url" && echo "$sha  $out.part" | sha1sum -c --status; then
      mv "$out.part" "$out"
      return
    fi
    sleep $((attempt * 3))
  done
  echo "could not download $url with sha1 $sha" >&2
  exit 1
}

fetch "$TLA_URL" "$TLA_SHA1" "$tools/tla2tools-1.7.4.jar"
fetch "$ALLOY_URL" "$ALLOY_SHA1" "$tools/alloy-6.2.0.jar"
tla="$tools/tla2tools-1.7.4.jar"
alloy="$tools/alloy-6.2.0.jar"

failures=0
fail() {
  echo "FAIL  $*"
  failures=$((failures + 1))
}

tlc() {
  local spec="$1" cfg="$2" log="$3"
  (cd "$here/tla" && java -XX:+UseParallelGC -cp "$tla" tlc2.TLC -workers "$workers" -deadlock -cleanup \
    -metadir "$work/states-$(basename "$log")" -config "$cfg" "$spec" >"$log" 2>&1) || true
}

summary() {
  grep -E "^[0-9]+ states generated|^Finished in" "$1" | tr '\n' ' ' | sed 's/ *$//'
}

holds() {
  local spec="$1" cfg="$2"
  local log="$work/${cfg%.cfg}.log"
  tlc "$spec" "$cfg" "$log"
  if grep -q "Model checking completed. No error has been found." "$log"; then
    echo "ok    $cfg: $(summary "$log")"
  else
    fail "$cfg should hold"
    grep -E "Error|violated|^State [0-9]+:" "$log" | head -40
  fi
}

violates() {
  local spec="$1" cfg="$2" property="$3"
  local one="$here/tla/_${cfg%.cfg}_$property.cfg"
  sed '/^INVARIANTS/,$d; /^PROPERTIES/,$d' "$here/tla/$cfg" >"$one"
  printf 'INVARIANTS\n  %s\n' "$property" >>"$one"
  local log="$work/${cfg%.cfg}-$property.log"
  tlc "$spec" "$(basename "$one")" "$log"
  rm -f "$one"
  if grep -q "Invariant $property is violated" "$log"; then
    echo "ok    $cfg: $property violated as documented ($(grep -cE '^State [0-9]+:' "$log") step trace)"
  else
    fail "$cfg: expected a counterexample to $property"
    tail -5 "$log"
  fi
}

echo "== TLA+ (TLC $(basename "$tla"))"
holds MC_AgentRuns.tla AgentRuns_fixed.cfg
holds MC_AgentRuns.tla AgentRuns_live.cfg
violates MC_AgentRuns.tla AgentRuns_fixed.cfg AtMostOneExecutorPerGame
violates MC_AgentRuns.tla AgentRuns_prefix.cfg NoSaveByStoppedRun
violates MC_AgentRuns.tla AgentRuns_prefix.cfg DeleteCancelsRuns
holds MC_AgentRuns.tla AgentRuns_lostcancel.cfg
violates MC_AgentRuns.tla AgentRuns_lostcancel_prefix.cfg BoundedWorkAfterDelete
holds MC_Sparks.tla Sparks_fixed.cfg
violates MC_Sparks.tla Sparks_prefix.cfg RefundNeverExceedsPack
violates MC_Sparks.tla Sparks_prefix.cfg UnusedHoldsReturned
holds GameEdits.tla GameEdits_fixed.cfg
holds GameEdits.tla GameEdits_fixed_stale.cfg
violates GameEdits.tla GameEdits_prefix_stale.cfg HistoryIntact
violates GameEdits.tla GameEdits_prefix.cfg NoManualWriteDuringRun
violates GameEdits.tla GameEdits_prefix.cfg LockedOperationsIsolated
violates GameEdits.tla GameEdits_prefix.cfg PublishSnapshotConsistent
holds Salvage.tla Salvage_fixed.cfg
violates Salvage.tla Salvage_prefix.cfg SavedVersionBuilds

echo "== Alloy ($(basename "$alloy"))"
alloy_dir="$work/alloy"
mkdir -p "$alloy_dir/generated"
cp "$here/alloy/access.als" "$here/alloy/checks.als" "$alloy_dir/"
node "$here/alloy/gen-routes.mjs" "$repo" "$alloy_dir/generated/routes.als" 2>/dev/null | head -1

alloy_exec() {
  local dir="$1" log="$2"
  shift 2
  (cd "$dir" && java -jar "$alloy" exec -f -o "$dir/out" "$@" checks.als >"$log" 2>&1) || true
}

alloy_exec "$alloy_dir" "$work/alloy.log"
checks=$(grep -cE "^[0-9]+\. check " "$work/alloy.log" || true)
runs=$(grep -cE "^[0-9]+\. run " "$work/alloy.log" || true)
if [[ "$checks" -eq 0 ]]; then
  fail "alloy produced no results"
  tail -20 "$work/alloy.log"
fi
while read -r line; do
  name=$(awk '{print $3}' <<<"$line")
  if [[ "$line" =~ \ check\  ]]; then
    if [[ "$line" =~ UNSAT ]]; then echo "ok    alloy check $name: no counterexample"; else fail "alloy check $name found a counterexample"; fi
  else
    if [[ "$line" =~ UNSAT ]]; then fail "alloy run $name has no instance, so the checks above may be vacuous"; else echo "ok    alloy run $name: has an instance"; fi
  fi
done < <(grep -E "^[0-9]+\. (check|run) " "$work/alloy.log")
echo "      $checks checks, $runs sanity runs"

mutant() {
  local label="$1" pattern="$2" replacement="$3" command="$4"
  local dir="$work/mutant-$label"
  cp -r "$alloy_dir" "$dir"
  rm -rf "$dir/out"
  local line
  line=$(grep -nE "$pattern" "$dir/generated/routes.als" | head -1 | cut -d: -f1)
  if [[ -z "$line" ]]; then
    fail "mutant $label: nothing to mutate"
    return
  fi
  sed -i "${line}s/.*/$replacement/" "$dir/generated/routes.als"
  alloy_exec "$dir" "$work/mutant-$label.log" -c "$command"
  if grep -qE "^[0-9]+\. check .* SAT" "$work/mutant-$label.log" && ! grep -qE "^[0-9]+\. check .* UNSAT" "$work/mutant-$label.log"; then
    echo "ok    mutant $label: alloy finds the counterexample"
  else
    fail "mutant $label: alloy missed the injected hole"
  fi
}

first_scoped=$(grep -oE "some Route[0-9]+\.scoped" "$alloy_dir/generated/routes.als" | head -1 | grep -oE "Route[0-9]+")
first_cookie=$(grep -oE "some Route[0-9]+\.cookieAuth" "$alloy_dir/generated/routes.als" | head -1 | grep -oE "Route[0-9]+")
blocked_cookie=$(grep -E "^  (Route[0-9]+)\.blockedCrossSite = [A-Z]" "$alloy_dir/generated/routes.als" | grep -oE "Route[0-9]+" | head -1)
mutant unscoped-route "some $first_scoped\.scoped" "  no $first_scoped.scoped" 0
mutant unblocked-cookie-route "^  $blocked_cookie\.blockedCrossSite" "  $blocked_cookie.blockedCrossSite = none" 2
mutant unguarded-route "^  $first_cookie\.guard" "  $first_cookie.guard = NoGuard" 4

if [[ "$failures" -gt 0 ]]; then
  echo "$failures formal check(s) failed"
  exit 1
fi
echo "all formal checks passed"
