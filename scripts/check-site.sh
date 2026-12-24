#!/usr/bin/env bash
# Opens the live site's readiness check (database, Redis, sandbox manager)
# up to three times and, if it stays down, reports the outage to Sentry.
#
#   SENTRY_DSN=https://<key>@<host>/<project> scripts/check-site.sh https://gamesmith.sanskarshukla.com
#
# Run every ten minutes by .github/workflows/check-site.yml. Without
# SENTRY_DSN it only prints and exits 1, which fails the workflow run.
set -uo pipefail

site="${1:?Give the address of the site}"
site="${site%/}"
reason=""

for attempt in 1 2 3; do
  body="$(curl --silent --show-error --max-time 20 --write-out '\n%{http_code}' "$site/api/health" 2>/dev/null)"
  status="${body##*$'\n'}"
  body="${body%$'\n'*}"
  if [ "$status" = "200" ]; then
    echo "$site is up"
    exit 0
  fi
  case "$status" in
    000) reason="it did not answer" ;;
    503)
      down="$(grep -o '"[a-z]*":{"status":"down"' <<< "$body" | cut -d'"' -f2 | paste -sd, -)"
      reason="${down:-a dependency} cannot be reached"
      ;;
    502 | 504) reason="the app is not running behind Caddy (status $status)" ;;
    *) reason="it answered with status $status" ;;
  esac
  echo "Attempt $attempt: $reason"
  [ "$attempt" = 3 ] || sleep "${PAUSE_SECONDS:-20}"
done

dsn="${SENTRY_DSN:-}"
if [[ "$dsn" =~ ^https://([^@]+)@([^/]+)/([0-9]+)$ ]]; then
  key="${BASH_REMATCH[1]}"
  host="${BASH_REMATCH[2]}"
  project="${BASH_REMATCH[3]}"
  event_id="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
  printf '%s\n' \
    "{\"event_id\":\"$event_id\"}" \
    '{"type":"event"}' \
    "{\"event_id\":\"$event_id\",\"platform\":\"other\",\"level\":\"fatal\",\"environment\":\"production\",\"message\":\"GameSmith is down: $reason\",\"tags\":{\"site_event\":\"down\"},\"fingerprint\":[\"site-down\",\"$(date -u +%Y%m%d%H)\"]}" |
    curl --silent --show-error --fail --max-time 20 --output /dev/null \
      --header "Content-Type: application/x-sentry-envelope" --data-binary @- \
      "${SENTRY_ADDRESS:-https://$host}/api/$project/envelope/?sentry_version=7&sentry_key=$key" &&
    echo "Reported to Sentry"
fi
exit 1
