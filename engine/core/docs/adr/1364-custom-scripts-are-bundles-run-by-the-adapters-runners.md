# ADR 1364 — Custom scripts are bundles run by the adapter's runners

- **Status:** Accepted 2026-12-08.
- **Scope:** `crates/paged-compat-ids-cloud` (`scripts.rs`: the registry; `runner.rs`: the
  `ids-extendscript`, `ids-uxp` and `ids-capability` runners; the script routes of `service.rs`);
  `paged-jobs` (`ScriptRunners`: the registry of runners a binary fills); `paged-cli` (`jobs.rs`:
  the composition root registers the adapter's runners); `paged-compat-ids-dom` (`ScriptArg.get`
  and `set`, `dom/classes/ScriptArg.toml`). Phase 6, adapter track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md), with
  [ADR 1363](1363-indesigns-cloud-routes-map-onto-pageds-jobs.md) (the other routes, the source and
  the date it was checked).

## Context

The cloud routes let a client register a ZIP of scripts with a manifest (a "capability"), list,
version, pin and delete it, and run it as a job on its own inputs and outputs. The script receives
one argument, `parameters`, a JSON string of the request's assets, its parameters, the job's id and
the working folder, and answers a JSON string: its status, the files to upload and a data file whose
content the status returns. The script is ExtendScript or UXP against InDesign's object model, which
paged's scripting adapter already runs (engine ADRs 1326, 1327, 1329). The job API's `script`
operation names a runner ([ADR 1360](1360-pageds-job-api-runs-the-command-lines-functions-asynchronously.md));
the core may not name InDesign.

## Decision

1. **The registry.** `POST /v3/scripts` takes the bundle as the multipart field `file` (at most
   5 MB, at most 1000 files, at most 64 MiB unpacked, every entry a plain relative path). The
   manifest sits at the bundle's root or in the one folder it was zipped from, and is checked as the
   description gives it: `manifestVersion` `1.0.0`; a `name` of 3 to 255 characters of
   `A-Z a-z 0-9 - _ . /`, the slash only between segments; a `version` `x.y.z` of 0 to 99 each;
   `host.app` `indesign`; `appVersionStrategy` `latest_version` (the default),
   `fixed_major_version` (with a major) or `fixed_major_and_minor_version` (with both); at most one
   entry point, of the type `capability` (`script.js` in ExtendScript when none is given), present
   in the bundle. A name registered again needs a higher version and keeps its id. The registry
   is kept on disk below the job store (`ids-cloud/scripts/<id>/bundle.zip` and `record.json`), so
   it outlives a restart, unlike the jobs.
2. **The routes.** `GET /v3/scripts` (ten a page, `?page`, with `paging`), `GET` and
   `DELETE /v3/scripts/{name}` (a name may hold slashes), `PUT /v3/scripts/{name}/app-version`,
   `GET /v3/app-versions` (paged's one object model: product `indesign`, the version
   `paged_compat_ids_dom::COMPAT_VERSION`, `active`), and `POST /v3/{id}/{name}` to run it. A
   script's details carry its run URL and a download URL of its bundle signed for 30 minutes, as the
   description's `downloadurl` is (`/ids-cloud/scripts/{id}/bundle.zip`, the signature its
   credential).
3. **Versions.** paged runs one version of InDesign's object model. A script pinned to another
   major (or major and minor) version is refused when it is run (`unsupported_option`, naming
   `appVersionStrategy`), not run on this one; `latest_version` runs.
4. **A run is a job.** `POST /v3/{id}/{name}` maps onto a `script` job: the request's assets
   fetched as inputs, the bundle's files sent inline below `_script/` (a folder the request's
   assets may not use), the entry point run by the runner `ids-capability`, with
   `{"assets": [{path}], "params": <the request's params>}` as its arguments and, when
   `generalSettings.appLogs.logsRelativePath` asks, the console written to that output.
5. **The capability runner** runs the entry point as InDesign Server's `RunScript` runs a script
   (`paged_compat_ids_soap::script::run`: the language, the source read through the job's sandbox,
   the refusals), with one script argument `parameters`: the JSON of the assets, the params, the
   job's id and the working folder (`/`, the sandbox's root). The script answers a JSON string:
   `status` `SUCCESS` or `FAILURE` (with `errorCode` and `errorString`), the files to upload
   (`assetsToBeUploaded`, and the singular spelling the guides also use) copied into the job's
   outputs, and `dataURL`, a JSON file of the working folder read into the status's `data` and
   served at a signed URL as its `dataURL`. Anything else is `script_error` with the reason.
6. **Runners are the binary's to register.** `paged-jobs` keeps a registry of runners
   (`ScriptRunners`), with paged's own `paged` always in it; the adapter offers `register`, which
   adds `ids-extendscript` and `ids-uxp` (a script as `RunScript` runs it, the job's `args` its
   script arguments) and `ids-capability`; `paged jobs serve` (the composition root) registers them
   for every instance. Nothing in the core names the adapter (`tooling/ci/adapter-layer.mjs`).
7. **`app.scriptArgs.get` and `set`.** The guides read the argument with `get`; InDesign's
   `ScriptArg` also answers `getValue` and `setValue`. The adapter's object model gains `get` and
   `set` as the same natives.

## Consequences

- A capability written for the cloud routes runs on paged as a job, with the same arguments and
  answer; its objects are paged's through the scripting adapter, so what the adapter's conformance
  holds is what a capability can rely on.
- The tests register a bundle the test builds (a manifest, a script that opens the sent document,
  exports its first page, writes a data file and answers the convention), refuse a pinned run, run
  it end to end against the presigned-URL stub, read its data and log, fetch the signed bundle,
  refuse a tampered signature, and delete it; a script that answers `FAILURE` fails its job; six
  malformed bundles are refused with the reason.
