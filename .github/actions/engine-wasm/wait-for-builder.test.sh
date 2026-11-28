#!/usr/bin/env bash
# .github/actions/engine-wasm/wait-for-builder.test.sh
#
# wait-for-builder.sh against a stubbed `gh`: each case scripts the answers
# of successive `gh api` calls (the last one repeats) and checks the decision
# (`restore=true` or nothing), the number of calls and that the script did
# not sit out a wait (a wait is 600 s here, the bound per case 30 s). Needs
# bash and jq; runs in a few seconds.
#
#   bash .github/actions/engine-wasm/wait-for-builder.test.sh

set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

SHA=1111111111111111111111111111111111111111
OTHER_SHA=2222222222222222222222222222222222222222

# The stub: answer N is the file $GH_STUB_DIR/N — a first line "ok" or
# "fail", then the body (stdout for ok, stderr for fail). Past the last
# answer, the last one repeats.
mkdir -p "$WORK/bin"
cat >"$WORK/bin/gh" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
n=$(($(cat "$GH_STUB_DIR/calls") + 1))
echo "$n" >"$GH_STUB_DIR/calls"
echo "$*" >>"$GH_STUB_DIR/args"
file="$GH_STUB_DIR/$n"
while [ ! -f "$file" ]; do
  n=$((n - 1))
  file="$GH_STUB_DIR/$n"
done
if [ "$(head -n 1 "$file")" = "ok" ]; then
  tail -n +2 "$file"
else
  tail -n +2 "$file" >&2
  exit 1
fi
STUB
chmod +x "$WORK/bin/gh"

# run <id> <event> <branch> <status> <conclusion|null> [sha] [run_number]
run() {
  local conclusion="\"$5\""
  [ "$5" = "null" ] && conclusion=null
  printf '{"id":%s,"event":"%s","head_branch":"%s","status":"%s","conclusion":%s,"head_sha":"%s","run_number":%s}' \
    "$1" "$2" "$3" "$4" "$conclusion" "${6:-$SHA}" "${7:-$1}"
}
runs() {
  local IFS=,
  printf 'ok\n{"total_count":%s,"workflow_runs":[%s]}\n' "$#" "$*"
}
fail() { printf 'fail\n%s\n' "$1"; }

failed=0
passed=0

# check <name> <event> <ref> <want: restore|build> <want calls> <max seconds> <answer>...
check() {
  local name="$1" event="$2" ref="$3" want="$4" want_calls="$5" max="$6"
  shift 6
  local dir="$WORK/case-$((passed + failed))"
  mkdir -p "$dir"
  echo 0 >"$dir/calls"
  local i=0 answer
  for answer in "$@"; do
    i=$((i + 1))
    printf '%s\n' "$answer" >"$dir/$i"
  done
  : >"$dir/output"

  local start=$SECONDS rc=0
  PATH="$WORK/bin:$PATH" \
    GH_STUB_DIR="$dir" \
    GITHUB_REPOSITORY=example/repo \
    GITHUB_SHA="$SHA" \
    GITHUB_EVENT_NAME="$event" \
    GITHUB_REF="$ref" \
    GITHUB_REF_NAME="${ref#refs/heads/}" \
    GITHUB_RUN_ID=999 \
    GITHUB_OUTPUT="$dir/output" \
    WAIT_MINUTES="${CASE_WAIT_MINUTES:-40}" \
    ENGINE_WASM_WAIT_SECONDS="${CASE_WAIT_SECONDS:-600}" \
    ENGINE_WASM_POLL_SECONDS=0 \
    ENGINE_WASM_GRACE_SECONDS="${CASE_GRACE_SECONDS:-600}" \
    ENGINE_WASM_GRACE_POLL_SECONDS="${CASE_GRACE_POLL_SECONDS:-0}" \
    ENGINE_WASM_RETRY_SECONDS=0 \
    ENGINE_WASM_RATE_LIMIT_SECONDS=0 \
    bash "$HERE/wait-for-builder.sh" >"$dir/log" 2>&1 || rc=$?
  local took=$((SECONDS - start))

  local got=build
  grep -qx 'restore=true' "$dir/output" && got=restore
  local calls
  calls=$(cat "$dir/calls")

  local problem=""
  [ "$rc" -eq 0 ] || problem="exit ${rc}"
  [ "$got" = "$want" ] || problem="${problem} decision ${got}, expected ${want};"
  if [ "$want_calls" != "-" ] && [ "$calls" != "$want_calls" ]; then
    problem="${problem} ${calls} calls, expected ${want_calls};"
  fi
  [ "$took" -le "$max" ] || problem="${problem} took ${took}s, at most ${max}s;"
  if [ -n "$problem" ]; then
    failed=$((failed + 1))
    echo "FAIL  ${name}: ${problem}"
    sed 's/^/        /' "$dir/log"
  else
    passed=$((passed + 1))
    echo "ok    ${name} (${got}, ${calls} calls, ${took}s)"
  fi
}

MAIN=refs/heads/main
WIP=refs/heads/wip/x

# ---- push to main ------------------------------------------------------------
check "push: the builder runs, then succeeds" push "$MAIN" restore 3 30 \
  "$(runs "$(run 1 push main in_progress null)")" \
  "$(runs "$(run 1 push main in_progress null)")" \
  "$(runs "$(run 1 push main completed success)")"

check "push: the builder is queued, then runs, then succeeds" push "$MAIN" restore 3 30 \
  "$(runs "$(run 1 push main queued null)")" \
  "$(runs "$(run 1 push main in_progress null)")" \
  "$(runs "$(run 1 push main completed success)")"

check "push: the builder already failed" push "$MAIN" restore 1 30 \
  "$(runs "$(run 1 push main completed failure)")"

check "push: the builder was already cancelled" push "$MAIN" restore 1 30 \
  "$(runs "$(run 1 push main completed cancelled)")"

check "push: the builder fails while a consumer waits" push "$MAIN" restore 2 30 \
  "$(runs "$(run 1 push main in_progress null)")" \
  "$(runs "$(run 1 push main completed failure)")"

check "push: the builder is cancelled while a consumer waits" push "$MAIN" restore 2 30 \
  "$(runs "$(run 1 push main in_progress null)")" \
  "$(runs "$(run 1 push main completed cancelled)")"

check "push: the builder timed out" push "$MAIN" restore 1 30 \
  "$(runs "$(run 1 push main completed timed_out)")"

check "push: the run appears within the grace period" push "$MAIN" restore 3 30 \
  "$(runs)" \
  "$(runs "$(run 1 push main queued null)")" \
  "$(runs "$(run 1 push main completed success)")"

CASE_GRACE_SECONDS=2 CASE_GRACE_POLL_SECONDS=1 \
  check "push: no run after the grace period" push "$MAIN" build - 30 \
  "$(runs)"

CASE_WAIT_SECONDS=2 \
  check "push: the builder never finishes, the wait runs out" push "$MAIN" build - 30 \
  "$(runs "$(run 1 push main in_progress null)")"

check "push: a re-run builder is waited for (the newest run counts)" push "$MAIN" restore 2 30 \
  "$(runs "$(run 1 push main completed failure)" "$(run 2 push main in_progress null)")" \
  "$(runs "$(run 1 push main completed failure)" "$(run 2 push main completed success)")"

# The next three have no builder run; without a grace period they end at once.
CASE_GRACE_SECONDS=0 \
  check "push: a run of another commit is not the builder" push "$MAIN" build 1 30 \
  "$(runs "$(run 1 push main in_progress null "$OTHER_SHA")")"

CASE_GRACE_SECONDS=0 \
  check "push: this run itself is not the builder" push "$MAIN" build 1 30 \
  "$(runs "$(run 999 push main in_progress null)")"

CASE_GRACE_SECONDS=0 \
  check "push: a dispatched builder is not a push's builder" push "$MAIN" build 1 30 \
  "$(runs "$(run 1 workflow_dispatch main in_progress null)")"

check "push to another ref: no run, no grace period" push refs/tags/v1.0.0 build 1 30 \
  "$(runs)"

# ---- workflow_dispatch on a branch ------------------------------------------
check "dispatch: no builder run, build at once" workflow_dispatch "$WIP" build 1 30 \
  "$(runs)"

check "dispatch: another branch's dispatched builder is ignored" workflow_dispatch "$WIP" build 1 30 \
  "$(runs "$(run 1 workflow_dispatch wip/y in_progress null)")"

check "dispatch: this branch's dispatched builder is waited for" workflow_dispatch "$WIP" restore 2 30 \
  "$(runs "$(run 1 workflow_dispatch wip/x in_progress null)")" \
  "$(runs "$(run 1 workflow_dispatch wip/x completed success)")"

check "dispatch: this branch's dispatched builder was cancelled" workflow_dispatch "$WIP" restore 1 30 \
  "$(runs "$(run 1 workflow_dispatch wip/x completed cancelled)")"

check "dispatch: a push builder of the same commit is waited for" workflow_dispatch "$MAIN" restore 2 30 \
  "$(runs "$(run 1 push main in_progress null)")" \
  "$(runs "$(run 1 push main completed success)")"

# ---- the API ----------------------------------------------------------------
check "api: 403 (no actions: read) builds at once" push "$MAIN" build 1 30 \
  "$(fail 'gh: Resource not accessible by integration (HTTP 403)')"

check "api: 404 (no such workflow on this ref) builds at once" push "$MAIN" build 1 30 \
  "$(fail 'gh: Not Found (HTTP 404)')"

check "api: two transient failures, then the builder's state" push "$MAIN" restore 3 30 \
  "$(fail 'gh: Bad Gateway (HTTP 502)')" \
  "$(fail 'gh: Bad Gateway (HTTP 502)')" \
  "$(runs "$(run 1 push main completed success)")"

check "api: three transient failures build here" push "$MAIN" build 3 30 \
  "$(fail 'gh: Bad Gateway (HTTP 502)')"

check "api: an answer that is not the runs list builds here after three" push "$MAIN" build 3 30 \
  "$(printf 'ok\n<html>not json</html>\n')"

check "api: a rate limit is waited out, not counted as a failure" push "$MAIN" restore 5 30 \
  "$(fail 'gh: API rate limit exceeded for installation (HTTP 403)')" \
  "$(fail 'gh: API rate limit exceeded for installation (HTTP 403)')" \
  "$(fail 'gh: API rate limit exceeded for installation (HTTP 403)')" \
  "$(fail 'gh: You have exceeded a secondary rate limit (HTTP 429)')" \
  "$(runs "$(run 1 push main completed success)")"

check "an unknown status builds here" push "$MAIN" build 1 30 \
  "$(runs "$(run 1 push main hibernating null)")"

CASE_WAIT_MINUTES=soon \
  check "a wait-minutes that is not a number does not break the step" push "$MAIN" restore 1 30 \
  "$(runs "$(run 1 push main completed success)")"

echo
echo "${passed} passed, ${failed} failed"
[ "$failed" -eq 0 ]
