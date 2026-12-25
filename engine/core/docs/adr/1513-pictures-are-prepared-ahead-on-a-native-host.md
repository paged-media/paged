# ADR 1513 — Pictures are prepared ahead on a native host

- **Status:** Accepted 2026-12-25.
- **Scope:** `paged-export-pdf` (`picture.rs`).

## Context

Reading a picture's pixels and compressing them again was 1.7 s of the 1.8 s the 134-page workload's
pages took to write, one picture at a time. It needs nothing of the file being written. A picture
placed on several pages was also read and stored once for each.

## Decision

1. **Preparing and writing are two steps.** `prepare` turns a picture and the export's settings into
   the bytes of its XObject; `write` puts them in the file with the refs, soft mask and profile.
2. **Preparing may run ahead.** Before a page is written, a native host prepares the next pictures its
   pages draw, one a thread, at most eight and never more than the machine's cores. Writing stays in
   page order on the session's thread, so the file is the same however many threads there are. A
   browser has no threads here and prepares each picture as it is drawn.
3. **A picture is written once.** Placements whose pictures hold the same bytes, convert the same way
   and are written at the same size share an XObject.
4. **Levels that flatten prepare none ahead.** PDF/X-1a and X-3 draw other pictures than the page
   lists.

## Consequences

- Workload, release build, Apple silicon: pages 1,700 ms → 550 ms, peak memory 4 % higher. The
  files compare equal, byte for byte, as they come, downsampled, as JPEG and as Zip.
- A server that runs several exports at once may start up to eight short-lived threads for each.
