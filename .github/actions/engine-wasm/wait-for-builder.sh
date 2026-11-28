#!/usr/bin/env bash
# .github/actions/engine-wasm/wait-for-builder.sh
#
# The decision of the engine-wasm action after a cache miss: wait for the
# builder (`engine / wasm`, .github/workflows/engine-wasm.yml) of this commit,
# or build here. It ALWAYS exits 0: waiting is an optimisation, never a gate.
#
# It writes `restore=true` to $GITHUB_OUTPUT when the builder's run has
# COMPLETED, whatever its conclusion: the action then tries the cache again
# (a builder that failed in its size ratchet has already saved its build),
# and builds on a miss. In every other outcome it writes nothing and the
# action builds here.
#
# Which run is "the builder of this commit": the newest run of
# engine-wasm.yml for $GITHUB_SHA that is not this run and is either
#   - a `push` run (the builder runs on every push to main; its cache entry
#     is readable from every branch), or
#   - a `workflow_dispatch` run on the caller's own branch, when the caller
#     was dispatched too (a set of workflows dispatched on a work branch,
#     the builder among them; a branch reads its own cache entries).
#
#   state of that run            decision
#   ---------------------------  --------------------------------------------
#   none                         build here at once; a push to main first
#                                asks again for two minutes (the runs of one
#                                push are not all created in the same second)
#   queued / in_progress / ...   wait, ask again every minute
#   completed (any conclusion)   restore=true, at once
#   anything unreadable          build here (three attempts for a transient
#                                API failure; a 401/403/404 at once: the
#                                job's token needs `actions: read`)
#   the wait runs out            build here
#
# A primary or secondary rate limit is not a failure: it asks again after two
# minutes, still bounded by the wait. One poll a minute keeps a dozen waiting
# jobs well under the token's hourly budget for the length of a cold build.
#
# Tested by wait-for-builder.test.sh (a stubbed `gh` on PATH), which
# engine-wasm.yml runs.

set -euo pipefail

: "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}" "${GITHUB_EVENT_NAME:?}"
GITHUB_REF="${GITHUB_REF:-}"
GITHUB_REF_NAME="${GITHUB_REF_NAME:-}"
GITHUB_RUN_ID="${GITHUB_RUN_ID:-0}"
GITHUB_OUTPUT="${GITHUB_OUTPUT:-/dev/null}"

WAIT_MINUTES="${WAIT_MINUTES:-40}"
case "$WAIT_MINUTES" in
  "" | *[!0-9]*)
    echo "::warning title=engine wasm::wait-minutes '${WAIT_MINUTES}' is not a whole number; using 40"
    WAIT_MINUTES=40
    ;;
esac

# Seconds; the tests shorten them.
WAIT_SECONDS="${ENGINE_WASM_WAIT_SECONDS:-$((WAIT_MINUTES * 60))}"
POLL_SECONDS="${ENGINE_WASM_POLL_SECONDS:-60}"
GRACE_SECONDS="${ENGINE_WASM_GRACE_SECONDS:-120}"
GRACE_POLL_SECONDS="${ENGINE_WASM_GRACE_POLL_SECONDS:-20}"
RETRY_SECONDS="${ENGINE_WASM_RETRY_SECONDS:-15}"
RATE_LIMIT_SECONDS="${ENGINE_WASM_RATE_LIMIT_SECONDS:-120}"

# A run that does not exist yet is worth a short wait only where the builder
# is certain to be created: a push to main.
grace=0
if [ "$GITHUB_EVENT_NAME" = "push" ] && [ "$GITHUB_REF" = "refs/heads/main" ]; then
  grace="$GRACE_SECONDS"
fi

build_here() {
  # A push to main that builds here is worth an annotation (the build-once
  # flow did not hold); elsewhere it is the normal case.
  if [ "$GITHUB_EVENT_NAME" = "push" ]; then
    echo "::notice title=engine wasm: building here::$1"
  else
    echo "engine wasm: building here: $1"
  fi
  exit 0
}

# "none", or "<status> <conclusion or ->" of the builder's run.
builder_state() {
  jq -r \
    --arg sha "$GITHUB_SHA" \
    --arg event "$GITHUB_EVENT_NAME" \
    --arg branch "$GITHUB_REF_NAME" \
    --arg self "$GITHUB_RUN_ID" '
      [ .workflow_runs[]
        | select(.head_sha == $sha)
        | select((.id | tostring) != $self)
        | select(.event == "push"
            or (.event == "workflow_dispatch" and $event == "workflow_dispatch"
                and .head_branch == $branch)) ]
      | sort_by(.run_number) | last
      | if . == null then "none" else "\(.status) \(.conclusion // "-")" end'
}

err=$(mktemp)
trap 'rm -f "$err"' EXIT

failures=0
unreadable() {
  failures=$((failures + 1))
  if [ "$failures" -ge 3 ]; then
    build_here "cannot read the builder's runs after three attempts: $1"
  fi
  echo "cannot read the builder's runs (attempt ${failures} of 3): $1"
  sleep "$RETRY_SECONDS"
}

deadline=$((SECONDS + WAIT_SECONDS))
while [ "$SECONDS" -lt "$deadline" ]; do
  if ! json=$(gh api "repos/${GITHUB_REPOSITORY}/actions/workflows/engine-wasm.yml/runs?head_sha=${GITHUB_SHA}&per_page=20" 2>"$err"); then
    reason=$(tr '\n' ' ' <"$err")
    case "$reason" in
      *"rate limit"*)
        echo "${SECONDS}s: rate limited; asking again in ${RATE_LIMIT_SECONDS}s"
        sleep "$RATE_LIMIT_SECONDS"
        ;;
      *"HTTP 401"* | *"HTTP 403"* | *"HTTP 404"*)
        build_here "cannot read the builder's runs (the job's token needs actions: read): ${reason}"
        ;;
      *)
        unreadable "$reason"
        ;;
    esac
    continue
  fi
  if ! state=$(builder_state <<<"$json" 2>"$err"); then
    unreadable "unexpected answer: $(tr '\n' ' ' <"$err")"
    continue
  fi
  failures=0

  case "$state" in
    none)
      if [ "$SECONDS" -ge "$grace" ]; then
        build_here "no engine / wasm run for ${GITHUB_SHA}"
      fi
      sleep "$GRACE_POLL_SECONDS"
      ;;
    "completed "*)
      echo "the builder finished (${state#completed }): trying the cache again"
      echo "restore=true" >>"$GITHUB_OUTPUT"
      exit 0
      ;;
    "queued "* | "in_progress "* | "waiting "* | "requested "* | "pending "*)
      echo "${SECONDS}s: the builder is ${state%% *}; waiting"
      sleep "$POLL_SECONDS"
      ;;
    *)
      build_here "the builder is in an unknown state (${state})"
      ;;
  esac
done

build_here "the builder did not finish within $((WAIT_SECONDS / 60)) minutes"
