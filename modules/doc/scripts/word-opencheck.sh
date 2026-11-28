#!/usr/bin/env bash
# paged.doc — Word OPEN-CHECK lane, step 2: have Microsoft Word open each
# written .docx and say whether it took it as it is.
#
# Usage:  modules/doc/scripts/word-opencheck.sh [build dir]
#   (default: docx-conformance/oracle/word/build/opencheck, or
#   $PAGED_ORACLE_BUILD; the files come from
#   `word_opencheck::write_the_paged_files`, the recording is made by
#   `word_opencheck::record_what_word_made_of_them` — see that test file)
#
# MAINTAINER tool (macOS + Microsoft Word 16). CI never runs it; CI replays
# the committed recording.
#
# For each <case>.docx: stage a copy inside Word's own sandbox container (it
# cannot be relied on to read anywhere else), open it, count its paragraphs,
# close it without saving, and write `<case>.meta`:
#   rc=0 OK name=<name> paragraphs=<n>     Word opened it
#   rc=0 ERR <n>: <message>                Word refused it
#   rc=0 UNSETTLED name=<name> …         it opened once and left the application
#                                          refusing the next open (a prompt raised
#                                          after the load)
#   rc=124 BLOCKED                         Word showed a dialog (a repair or
#                                          conversion prompt) and never answered
# Nothing but "OK" counts as opened; a prompt is a finding, not a retry.
#
# The script never touches open work: it refuses to start while Word has a
# document open. It starts Word again after any answer but OK, and quits
# the Word it started when it is done.
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
BUILD="${1:-${PAGED_ORACLE_BUILD:-$HERE/../docx-conformance/oracle/word/build/opencheck}}"
APP="Microsoft Word"
CONTAINER="$HOME/Library/Containers/com.microsoft.Word/Data/Documents"
TIMEOUT="${TIMEOUT:-90}"

STARTED=0
if pgrep -x "$APP" >/dev/null 2>&1; then
    n_open="$(timeout 10 osascript -e "tell application \"$APP\" to count of documents" 2>/dev/null || echo "?")"
    if [ "$n_open" != "0" ]; then
        echo "error: Word is running with $n_open open document(s) — save and close them first" >&2
        exit 1
    fi
else
    STARTED=1
fi

ls "$BUILD"/*.docx >/dev/null 2>&1 || { echo "error: no .docx in $BUILD" >&2; exit 1; }
mkdir -p "$CONTAINER"
SCRATCH="$(mktemp -d "$CONTAINER/paged-opencheck.XXXXXX")" || {
    echo "error: cannot stage inside $CONTAINER" >&2; exit 1; }

cat > "$SCRATCH/open.applescript" <<'OSA'
-- Opens the file, counts, closes without saving; then opens it once more.
-- A file the application takes with a prompt it raises afterwards leaves it
-- refusing the next open: that second open tells.
on openOnce(src, nm)
  tell application "Microsoft Word"
    open POSIX file src
    delay 2
    set d to document nm
    set n to count of paragraphs of d
    close d saving no
    delay 1
    return n
  end tell
end openOnce

on run argv
  set src to item 1 of argv
  set nm to item 2 of argv
  try
    set n to openOnce(src, nm)
  on error errMsg number errNum
    try
      tell application "Microsoft Word" to close every document saving no
    end try
    return "ERR " & errNum & ": " & errMsg
  end try
  try
    openOnce(src, nm)
  on error errMsg number errNum
    return "UNSETTLED name=" & nm & " paragraphs=" & n & ": opened once, then Word refused the next open (" & errNum & ")"
  end try
  return "OK name=" & nm & " paragraphs=" & n
end run
OSA

launch_app() {
    open -g -a "$APP" 2>/dev/null
    for _ in $(seq 1 30); do
        if timeout 8 osascript -e "tell application \"$APP\" to get version" >/dev/null 2>&1; then
            sleep 4   # answering `get version` is not proof `open` works yet
            return 0
        fi
        sleep 1
    done
    echo "error: $APP never became scriptable (Automation permission?)" >&2
    return 1
}

quit_app() {
    timeout 20 osascript -e "tell application \"$APP\" to quit saving no" >/dev/null 2>&1
    for _ in 1 2 3 4 5; do
        pgrep -x "$APP" >/dev/null 2>&1 || return 0
        sleep 1
    done
    pkill -x "$APP" 2>/dev/null; sleep 2
    pgrep -x "$APP" >/dev/null 2>&1 || return 0
    pkill -9 -x "$APP" 2>/dev/null; sleep 1
}

cleanup() {
    rm -rf "$SCRATCH"
    if [ "$STARTED" = 1 ]; then quit_app; fi
}
trap cleanup EXIT

launch_app || exit 1
ok=0; other=0
for src in "$BUILD"/*.docx; do
    case="$(basename "$src" .docx)"
    cp "$src" "$SCRATCH/$case.docx"
    out="$(timeout "$TIMEOUT" osascript "$SCRATCH/open.applescript" \
        "$SCRATCH/$case.docx" "$case.docx" 2>&1 < /dev/null)"
    rc=$?
    case "$out" in
        OK\ *) ;;
        *)  # After anything but a clean open the application is not trusted
            # to take the next file: start it again.
            [ $rc -eq 124 ] || [ $rc -eq 143 ] || { quit_app; STARTED=1; launch_app || exit 1; } ;;
    esac
    if [ $rc -eq 124 ] || [ $rc -eq 143 ]; then
        out="BLOCKED (Word showed a dialog and did not answer in ${TIMEOUT}s)"
        # A Word behind a modal dialog answers nothing: start it again. It
        # holds only this lane's copy.
        quit_app; STARTED=1; launch_app || exit 1
    fi
    printf '%s\n' "rc=$rc $out" > "$BUILD/$case.meta"
    case "$out" in
        OK\ *) ok=$((ok + 1)) ;;
        *) other=$((other + 1)) ;;
    esac
    echo "  $case: rc=$rc $out"
    rm -f "$SCRATCH/$case.docx"
done
echo "word open-check: opened=$ok not-opened=$other"
