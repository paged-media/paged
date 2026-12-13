# ADR 1360 — paged's job API runs the command line's functions asynchronously

- **Status:** Accepted 2026-12-08.
- **Scope:** the new crate `crates/paged-jobs` (`spec`, `ops`, `worker`, `jobs`, `service`,
  `client`); `paged-cli` (`jobs.rs`: `paged jobs serve|submit|status|result|cancel|list`;
  `instance.rs`: the `jobs` kind of `paged internal-instance`; `parity.rs`); `cli.json`,
  `docs/reference/cli-script-parity.json`, the goldens of `paged jobs`. Phase 6, core track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md). The fetch policy it
  reads and writes URLs with is [ADR 1361](1361-the-one-fetch-policy-lives-in-the-job-api.md); its
  store, limits, keys and signed URLs are [ADR 1362](1362-a-job-store-with-retention-limits-keys-and-signed-urls.md);
  the cloud routes that map onto it are [ADR 1363](1363-indesigns-cloud-routes-map-onto-pageds-jobs.md).

## Context

paged's work is reached through calls that answer when they are done: the command line, a script,
`paged serve`'s `/run`, a SOAP `RunScript`. A service that renders a catalogue, merges ten thousand
records or packages a job for print does not hold a connection open for minutes; it submits the
work, polls, and fetches the outputs from storage. InDesign's cloud routes are shaped that way
(an accepted job, a status URL, presigned storage URLs), and so are the batch systems paged's users
put in front of it. PM-0022 asks for the generic mechanism first, in the core, with the InDesign
routes as an adapter of it.

What a job does is already written once: `paged-host`'s `App` exports, renders, merges, relinks,
packages and runs scripts for the command line, the scripts and both servers. A job API that kept
its own copy of any of it would drift from the command line the first time either changed.

## Decision

1. **A job** is an operation, its inputs, its parameters and where its outputs go (`JobSpec`):

   ```json
   {
     "operation": "export",
     "inputs": [{ "path": "doc.idml", "url": "https://bucket.example/doc.idml?X-Sig=…" }],
     "params": { "document": "doc.idml", "format": "pdf", "pdf": { "profile": "print-x1a" } },
     "outputs": [{ "path": "doc.pdf", "url": "https://bucket.example/doc.pdf?X-Sig=…" }]
   }
   ```

   An input is fetched from a URL ([ADR 1361](1361-the-one-fetch-policy-lives-in-the-job-api.md)),
   copied from a folder the server mounts (`local`), or sent inline (`data`, base64). Each lands at
   its `path` in the job's working folder; outputs are the files the operation writes below `out/`,
   uploaded to a presigned PUT URL, copied to a writable mount, and always served at paged's signed
   URL ([ADR 1362](1362-a-job-store-with-retention-limits-keys-and-signed-urls.md)). `meta` is the
   submitter's, kept and answered unread (an adapter keeps its route there).
2. **The operations** (`ops::OPERATIONS`) are the application host's, each the function the command
   line calls: `export` (PDF through a named profile, the `standard`, `print`, `print-marks`,
   `print-x1a`, `print-x3` and `screen` profiles among them, or a page range one file a page; PNG
   and JPEG, one file a page, a spread (`render.spreads`, the host grouping the pages, engine ADR
   1356) or an item; IDML; `.paged`),
   `dataMerge` (`DocumentHost::data_merge`, engine ADR 1350, then written out as `export` writes),
   `relink` (links named by id or by URI, pointed at sent files, the document written in its own
   format), `info` (pages, spreads, links, fonts, a preflight report, the record template's merge
   fields), `package` (engine ADR 1353) and `script`. The parameters are the command line's options
   in their JSON spelling (`PdfExportOptions`, `RenderOptions`, `PackageOptions`, the merge's
   options): one type on every surface, so a parameter the build does not have is refused with the
   code `unsupported`, never dropped.
3. **Script runners.** `script` runs a file of the working folder with a runner the job names.
   `paged` (the default) runs a `paged.*` script as `paged script` does; a binary registers more
   (`ScriptRunners::with`). The core names no adapter: the `paged` binary, the composition root,
   registers the InDesign adapter's `ids-extendscript`, `ids-uxp` and `ids-capability`
   ([ADR 1364](1364-custom-scripts-are-bundles-run-by-the-adapters-runners.md)).
4. **States and phases.** A job is `queued`, `running`, then `succeeded`, `failed` or `cancelled`;
   a running job reports its phase (`fetch`, `run`, `upload`) with done and total. A failure keeps
   the outputs and the result found before it; an upload that fails after others went through is
   an error on that output, the others' `sentTo` set. Errors are `{code, message, path}` with
   paged's codes (`docs/automation/jobs.md` lists them).
5. **Where it runs.** A job's operation runs on one of `paged-serve`'s instances
   (engine ADR 1328): a supervised child process by default (`paged internal-instance jobs`), or a
   thread. The fetch and the upload run on the server's runner thread, so an instance does only
   document work and never touches the network. A runner per instance takes the next queued job;
   an instance's time limit fails the job and restarts it.
6. **Cancel.** A queued job is cancelled at once; a running one stops at the next phase boundary,
   its instance restarted if it is running the operation (a child is killed, a thread rebuilt).
7. **The routes** are a `paged_serve::Service` mounted at `/jobs` (and `/healthz`):
   `POST /jobs` (202 and the status, `Location`), `GET /jobs`, `GET /jobs/{id}`,
   `GET /jobs/{id}/outputs`, `GET /jobs/{id}/outputs/{path}` (signed), `POST /jobs/{id}/cancel` and
   `DELETE /jobs/{id}`. An error answers `{"error": {"code", "message"}}`.
8. **The command line.** `paged jobs serve` runs the server (the flags of `paged serve`'s document
   options, the instances, the store and its limits, the origins, the mounts, the keys, `--ids-cloud`
   for the adapter's routes beside it). `paged jobs submit` sends a job file (an input
   `{"path", "file"}` is read from the client's disk and sent inline) and with `--wait` or `--out`
   waits and downloads; `status`, `result`, `cancel` and `list` call the routes. The client reads
   `$PAGED_JOBS_URL` and `$PAGED_API_KEY`.

## Consequences

- One implementation per operation: a change to an export, a merge or a package reaches the job
  API with the command line. `jobs_surfaces` holds one rendition byte-identical over the cloud
  route, the job API, SOAP and `paged export`.
- `paged-jobs` is native only (hyper and tokio through `paged-serve`, a network client through
  ureq); the core-ci guard keeps it out of the wasm-clean crates' trees.
- Job records live in memory: a restart forgets them and removes their folders. A durable queue is
  a later decision, if a deployment needs one; the store's layout (one folder a job) does not
  preclude it.
- The parity table records the six commands as process commands (a server and its client), with
  no `paged.*` equivalent: a script runs inside a job, it does not submit one.

## Amendment — 2026-12-13: request ids

A production run ([ADR 1386](1386-a-production-run-releases-what-was-approved.md), PM-0023) must
not be released twice because a client retried after a lost answer. A job may carry a `requestId`
(1 to 200 printable ASCII characters). Its status answers the id and the request's digest
(`requestDigest`: SHA-256 of the spec without the id, its objects' keys in order), the receipt a
client keeps. A spec sent again with the same id and digest answers the job the first made (202,
the same `id`), not a second job; the same id with another request is refused, 409
`request-id-reused`, naming that job. Records stay in memory (ADR 1362; the owner's decision of
2026-12-12): the id is known as long as its job is kept, through its retention, and forgotten
with it or on a restart.
