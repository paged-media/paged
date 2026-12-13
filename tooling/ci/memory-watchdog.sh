#!/usr/bin/env bash
# Runs a build under a memory watchdog, on a hosted Linux runner.
#
# A runner that runs out of memory and swap stops answering: GitHub ends the
# job with "lost communication" and the step's log goes with the runner, so
# nothing says which crate outgrew it (engine / fuzz, 2026-12-09 and
# 2026-12-11). While the command runs, this
#   - logs every minute the memory and swap left and the largest compiler or
#     linker process, by crate or output file;
#   - when memory and swap together fall below the floor, kills that process
#     and names it in an error annotation, so the build fails with a reason
#     while the runner can still report it;
#   - at the end prints the lowest memory left and the largest process seen,
#     and exits with the command's status.
#
#   tooling/ci/memory-watchdog.sh cargo +nightly fuzz build --release
#
# MEMORY_WATCHDOG_FLOOR_MIB  memory + swap left that triggers a kill (2048)
# MEMORY_WATCHDOG_CHECK      seconds between checks (5); a log line a minute
#
# Without /proc/meminfo (not Linux) the command runs unwatched.
set -u

[ $# -gt 0 ] || { echo "usage: $0 <command> [args...]" >&2; exit 2; }
[ -r /proc/meminfo ] || exec "$@"

floor_kib=$((${MEMORY_WATCHDOG_FLOOR_MIB:-2048} * 1024))
check=${MEMORY_WATCHDOG_CHECK:-5}

# The processes that grow with a crate: the compiler, and the linker with
# its drivers.
builders='^(rustc|cc|c[+][+]|cc1|cc1plus|ld|ld[.]mold|mold)$'

mib() { echo $(($1 / 1024)); }

# "<pid> <resident KiB> <name>" of the largest builder process, or nothing.
# A rustc is named by its crate, a linker by the file it writes.
largest_builder() {
  ps -eo pid=,rss=,comm=,args= --sort=-rss | awk -v re="$builders" '
    $3 ~ re {
      name = $3
      for (i = 5; i < NF; i++) {
        if ($i == "--crate-name") { name = "rustc " $(i + 1); break }
        if ($i == "-o") { n = split($(i + 1), p, "/"); name = $3 " " p[n]; break }
      }
      print $1, $2, name
      exit
    }'
}

"$@" &
child=$!
trap 'kill -TERM "$child" 2>/dev/null' TERM INT

lowest_kib=
largest_kib=0
largest_name=none
tick=0
while kill -0 "$child" 2>/dev/null; do
  sleep 1
  tick=$((tick + 1))
  [ $((tick % check)) -eq 0 ] || continue

  avail=$(awk '$1 == "MemAvailable:" {print $2}' /proc/meminfo)
  swap=$(awk '$1 == "SwapFree:" {print $2}' /proc/meminfo)
  left=$((avail + swap))
  if [ -z "$lowest_kib" ] || [ "$left" -lt "$lowest_kib" ]; then
    lowest_kib=$left
  fi
  read -r pid rss name <<<"$(largest_builder)"
  if [ -n "$pid" ] && [ "$rss" -gt "$largest_kib" ]; then
    largest_kib=$rss
    largest_name=$name
  fi

  if [ $((tick % 60)) -eq 0 ]; then
    echo "memory watchdog $(date -u +%H:%M:%S): $(mib "$avail") MiB available, $(mib "$swap") MiB swap free; largest ${name:-none} $(mib "${rss:-0}") MiB"
  fi
  if [ -n "$pid" ] && [ "$left" -lt "$floor_kib" ]; then
    kill -KILL "$pid" 2>/dev/null
    echo "::error::memory and swap nearly gone ($(mib "$left") MiB left): killed $name at $(mib "$rss") MiB"
    echo "largest processes now (pid, resident KiB, command):"
    ps -eo pid=,rss=,comm= --sort=-rss | head -5
  fi
done

wait "$child"
status=$?
if [ -n "$lowest_kib" ]; then
  echo "memory watchdog: lowest memory + swap left $(mib "$lowest_kib") MiB; largest process $largest_name at $(mib "$largest_kib") MiB"
fi
exit "$status"
