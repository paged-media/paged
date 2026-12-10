# ADR 1365 — Instances start warm, and a soak holds the servers steady

- **Status:** Accepted 2026-12-09.
- **Scope:** `crates/paged-serve` (`pool.rs`, `process.rs`, `server.rs`), `crates/paged-host`
  (`warm.rs`, `fonts.rs`), `crates/paged-cli` (`serve.rs`, `jobs.rs`, `ids.rs`, `instance.rs`;
  `tests/it/soak.rs`, `tests/it/isolation.rs`), `.config/nextest.toml`. Phase 8 of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md). Amends
  [ADR 1328](1328-instances-run-in-supervised-processes.md) (a restart's start) and
  [ADR 1331](1331-one-lazy-shared-font-registry.md) (the system's index, kept between processes).

## Context

A server's instance paid once, on its first call, for what every process pays: the system's font
index (every font file's naming tables read), the fallback face, the first document's model, the
scripting runtime's first context and the `paged.*` prelude. On a fresh server that was the first
caller's wait; after a crash or a time-out (ADR 1328) it was the next caller's, on top of starting
the process. Nothing had run the servers for long either: whether memory, open files, threads or
temporary files grow with the jobs a server has run was not known, nor how long an operation takes
under load. Phase 8 asks for warm instances, a soak, and its numbers as targets.

## Decision

1. **Warm instances.** An instance's worker is warmed before the instance reports ready
   (`Worker::warm`; `paged_host::warm` for every `paged` server): the system's font index, the
   fallback face, a throwaway document with a text frame set and laid out by a script, written as
   PDF and as IDML, and the IDML read back. Nothing of it stays but the process-wide caches it
   filled and the code it brought in, so a warm instance answers exactly as a cold one, only
   sooner. A warm-up that fails leaves the instance cold, never broken, and says so. The
   `warmed` event logs its time in the instance's log file (a configuration home's `logs/`), and
   is quiet on standard error as a first start is: it comes once an instance and a spare at every
   start; `PAGED_SERVE_WARM=0` turns it off (to measure a cold start).
2. **Warm spares.** `--spares N` (default 1; `paged serve`, `paged jobs serve`, `paged ids serve`)
   keeps N children per instance started and warmed beside the one that answers, under process
   isolation. A restart (a crash, a time-out, the administrator) hands the instance to a spare at
   once and starts another in the background; without one the child is started there and then.
   The `restarted` event's time runs from the end of the old child to a child ready for the next
   call, and says when a spare took over; `/instances` counts each instance's ready spares. A
   spare is a process like the instance's own: its memory is the price of the faster restart, and
   `--spares 0` saves it.
3. **The font-index cache.** The system's index is kept in a file (`PAGED_FONT_INDEX_CACHE`, else
   `paged/font-index-v1.json` in the user's cache folder; `off` keeps none), keyed by each font
   file's path, modification time and size. A process walks the system's folders (names and
   metadata only) and reads the naming tables of the files that are new or changed since; a file
   gone is gone from the index. The faces, and their order, are those a scan without the cache
   finds, so the missing-font report does not change. A cache that does not read is ignored and
   written anew, whole, through a file renamed over it.
4. **Call threads at rest.** A server's call threads (the runtime's blocking pool, one per call in
   flight) leave 2 s after their last call (`CALL_THREAD_KEEP_ALIVE`), so a server at rest holds
   only its fixed threads.
5. **The soak** (`paged-cli` `tests/it/soak.rs`). The job API and SOAP, each a `paged` server with
   two instances in child processes, take a mix of seven operations from four clients at once:
   over the job API an export, a data merge, a script and a failing job; over SOAP a script, an
   export and a failing script. 200 jobs of the same mix warm up unmeasured (an instance's caches
   fill and its allocator settles over its first few hundred jobs); then ten rounds, each followed
   by a sample of both servers' process trees at rest (once their idle call threads have left):
   resident memory, open files, threads, processes, the files in their temporary folders and the
   job store. The rules, the sample after the first round against the one after the last:
   - **Stable memory:** resident memory after the last job is within 5 % of that after the first
     tenth of the jobs (10 000 jobs: job 10 000 against job 1 000).
   - **No growth:** open files, threads, processes and temporary files no more than after the
     first round; the store holds no more jobs than its `--max-jobs`.
   - **Latency:** each operation's p95 within its target (below).

   `PAGED_SOAK_JOBS` sets the count; the CI's run is 300 jobs on the debug build in core-ci (one
   test of `paged-cli`'s suite, four test threads of its own, its samples and percentiles in the
   log when it passes); the 10 000-job run is local, on a release build (`cargo nextest run
   --release -p paged-cli -E 'test(soak::)'` with `PAGED_SOAK_JOBS=10000`), `PAGED_SOAK_REPORT`
   writing the samples and percentiles as JSON.
6. **The supervisor's tests race no clock** (ADR 228). A crash is the end of the child's
   connection, so the crash tests run without a deadline; the hang test, which needs one, reads
   the restart back from the admin endpoint and polls for the fresh instance rather than timing a
   call against the deadline; a script's budget is asserted by its common message ("runtime
   budget exceeded"), whichever of its limits a build reaches first.

## Evidence

Measured 2026-12-09 on a 16-core arm64 laptop that other work kept at a load average of 9 to 18
throughout, on a release build; one instance, medians of seven starts (cold: `PAGED_SERVE_WARM=0`).

| Surface | First call, cold | First call, warm | The calls after | The warm-up |
| --- | --- | --- | --- | --- |
| `paged serve` (`/run`: open, script) | 91.7 ms | 39.6 ms | 38.2 ms | 73.1 ms |
| `paged ids serve` (`RunScript`: open, pages, close) | 105.4 ms | 43.6 ms | 41.0 ms | 69.8 ms |
| `paged jobs serve` (a `script` job, submit to done) | 89.0 ms | 51.4 ms | 48.6 ms | 52.8 ms |

A warm instance's first call costs what its next one does; the warm-up is paid before the
instance is ready, off every caller's path. The first warm-up, which wrote only the font index and
a script run, left 30 ms of the first call unpaid (the IDML reader, text layout, the PDF writer).

**The font-index cache.** The warm-up with the cache file: 52.5 ms; without one (the first start, or
`off`): 97.6 and 97.4 ms. Reading the system's naming tables costs about 45 ms a process on this
machine; with the cache a process reads only the files' metadata.
`fonts::tests::the_system_index_is_kept_between_processes_and_stays_true`: the cached index is
face for face and in order the one a scan finds, a second process reads no naming table, a
changed, added or removed file is found as such, and a cache that does not read is written anew.

**The restart** (a crash injected with `paged-fault:abort`, five each): with a spare the
`restarted` event reads 0.0 ms (the hand-over, under 0.05 ms) and the next call takes 45.5 ms
(`paged serve`) and 41.6 ms (`ids serve`), as any call does; without one the restart takes 55 to
102 ms and the next call 103.4 and 98.6 ms. A spare costs its process's memory, about 70 MB
resident here (a tree's memory less its server's, over its four children). `paged-serve` `tests/instances.rs` `a_warm_spare_takes_over_a_crashed_instance`;
`paged-cli` `tests/it/isolation.rs` logs each restart's time.

**The soak, 10 000 jobs** (release, 200 warm-up jobs, four clients, two instances and a spare
each per server; 281 s). After job 1 000 and after job 10 000:

| Server | Resident memory (tree) | The server process | Open files | Threads | Processes | Temporary files | Stored jobs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| job API | 303 520 → 308 640 KiB (+1.69 %) | 20 976 → 21 152 KiB | 39 → 39 | 23 → 23 | 5 → 5 | 0 → 0 | 64 → 64 |
| SOAP | 293 424 → 299 776 KiB (+2.16 %) | 17 984 → 18 000 KiB | 39 → 39 | 20 → 20 | 5 → 5 | 0 → 0 | — |

The memory that grows is the instances' (each server process grows by under 1 %), and it
levels off: +0.01 % (job API) and +0.34 % (SOAP) over the last three thousand jobs. Before the samples were taken at
rest, one run counted a thread more after job 10 000 than after job 1 000: a call thread still in
its keep-alive (decision 4).

| Operation | p50 | p95 | p99 | p95 target, release | p95 target, debug (CI) |
| --- | --- | --- | --- | --- | --- |
| job API: export | 93.1 ms | 567.2 ms | 763.8 ms | 1 250 ms | 250 ms |
| job API: data merge | 93.2 ms | 570.8 ms | 747.0 ms | 1 250 ms | 250 ms |
| job API: script | 97.0 ms | 585.5 ms | 767.2 ms | 1 250 ms | 500 ms |
| job API: a failing job | 22.3 ms | 125.2 ms | 683.9 ms | 1 250 ms | 250 ms |
| SOAP: script | 18.1 ms | 33.4 ms | 226.7 ms | 500 ms | 500 ms |
| SOAP: export | 74.8 ms | 349.1 ms | 519.6 ms | 750 ms | 750 ms |
| SOAP: a failing script | 13.6 ms | 214.9 ms | 505.6 ms | 750 ms | 500 ms |

The p50 is an operation's own cost; the p95 and p99 are mostly the machine's other load, which
varied between runs (the worst p95 of four runs, three of 10 000 jobs and one of 1 000: 698, 674,
763, 732, 208, 382 and 491 ms in the order above). A target is about 1.5 times the worst p95 measured, rounded up
to the next 250 ms: a ceiling that catches a regression of the tail, not a promise of speed.

The debug column is core-ci's, by the same rule over its first two runs of the 300-job soak on a
CI runner's debug build (Ubuntu, four cores, the soak alone on them; n = 43 an operation, 42 for
the SOAP export):

| Operation | p95, run 1 | p95, run 2 | worst p99 | p95 target, debug |
| --- | --- | --- | --- | --- |
| job API: export | 111.5 ms | 63.8 ms | 126.5 ms | 250 ms |
| job API: data merge | 162.9 ms | 100.4 ms | 190.7 ms | 250 ms |
| job API: script | 193.1 ms | 128.0 ms | 235.5 ms | 500 ms |
| job API: a failing job | 132.0 ms | 84.0 ms | 158.4 ms | 250 ms |
| SOAP: script | 206.4 ms | 124.2 ms | 295.9 ms | 500 ms |
| SOAP: export | 260.8 ms | 377.8 ms | 493.1 ms | 750 ms |
| SOAP: a failing script | 233.1 ms | 136.9 ms | 390.2 ms | 500 ms |

In both runs resident memory stayed within 0.2 % from job 30 to job 300 (job API 468 264 →
468 332 and 468 248 → 468 408 KiB, SOAP 457 924 → 458 328 and 457 516 → 457 028 KiB), with 49
open files, 23 and 20 threads, five processes, no temporary file and 64 stored jobs throughout.
Further runs lower a target by the rule; none is raised.

The debug column gates where it was measured, on Linux. core-ci's macOS lane, a slower shared
runner, runs the same soak with its memory and growth checks and prints its latencies without
gating them: its first measured run (n = 43 an operation, 42 for the SOAP export) had every p50
about 1.6 times Ubuntu's and the data merge's p95 at 270.9 ms over the 250 ms ceiling, with memory
and every count flat:

| Operation | p50 | p95 | p99 |
| --- | --- | --- | --- |
| job API: export | 110.0 ms | 234.6 ms | 283.1 ms |
| job API: data merge | 165.9 ms | 270.9 ms | 297.1 ms |
| job API: script | 176.1 ms | 301.3 ms | 464.3 ms |
| job API: a failing job | 96.2 ms | 159.9 ms | 349.6 ms |
| SOAP: script | 199.1 ms | 355.8 ms | 426.3 ms |
| SOAP: export | 235.7 ms | 403.1 ms | 470.6 ms |
| SOAP: a failing script | 159.8 ms | 327.2 ms | 429.9 ms |

A release build gates on every platform: its column was measured on one.

**The isolation tests** (`paged-cli` `tests/it/isolation.rs`, five tests): no assertion waits on a
clock that a loaded runner could miss. They pass in core-ci and in the local release runs.
