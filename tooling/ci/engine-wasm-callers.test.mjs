/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// A job that fills the engine's wasm packages through
// .github/actions/engine-wasm may wait for the builder of its commit (up to
// `wait-minutes`) and, when the wait runs out, build the packages itself.
// The wait, that build and the job's own work must all fit into the job's
// `timeout-minutes`; otherwise the job is cancelled before its tests run.
// That happened when the builder of a push to main sat in the runner queue
// for 18 minutes and then built for 28.
//
// Only a Linux job asks, and only on a push or a dispatched run (a pull
// request or a scheduled run builds at once), so only those are held to the
// sum.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "bun:test";

const ROOT = join(import.meta.dir, "..", "..");
const WORKFLOWS = join(ROOT, ".github", "workflows");
const ACTION = "./.github/actions/engine-wasm";

// A cold build of the engine's wasm packages, with setup and the cache save.
const BUILD_MINUTES = 35;
// GitHub's limit for a job that sets none.
const GITHUB_DEFAULT_TIMEOUT = 360;

const action = Bun.YAML.parse(
  readFileSync(
    join(ROOT, ".github", "actions", "engine-wasm", "action.yml"),
    "utf8",
  ),
);
const DEFAULT_WAIT = Number(action.inputs["wait-minutes"].default);

/** The events a workflow runs on, whatever form its `on:` takes. */
function eventsOf(on) {
  if (typeof on === "string") return [on];
  if (Array.isArray(on)) return on;
  return Object.keys(on ?? {});
}

const callers = readdirSync(WORKFLOWS)
  .filter((f) => /\.ya?ml$/.test(f))
  .flatMap((file) => {
    const wf = Bun.YAML.parse(readFileSync(join(WORKFLOWS, file), "utf8"));
    const events = eventsOf(wf.on);
    return Object.entries(wf.jobs ?? {}).flatMap(([id, job]) =>
      (job.steps ?? [])
        .filter((s) => typeof s.uses === "string" && s.uses === ACTION)
        .map((s) => ({
          where: `${file} jobs.${id}`,
          events,
          linux: /ubuntu/.test(String(job["runs-on"])),
          timeout: Number(job["timeout-minutes"] ?? GITHUB_DEFAULT_TIMEOUT),
          wait: Number(s.with?.["wait-minutes"] ?? DEFAULT_WAIT),
        })),
    );
  });

test("the scan finds the jobs that use the engine-wasm action", () => {
  expect(Number.isInteger(DEFAULT_WAIT)).toBe(true);
  expect(callers.length).toBeGreaterThan(10);
  expect(callers.map((c) => c.where)).toContain(
    "extensions-vitest.yml jobs.vitest",
  );
});

test("a job that may wait for the builder has time for the wait and a build after it", () => {
  const short = callers
    .filter(
      (c) =>
        c.linux &&
        (c.events.includes("push") || c.events.includes("workflow_dispatch")),
    )
    .filter((c) => c.timeout < c.wait + BUILD_MINUTES)
    .map(
      (c) =>
        `${c.where}: timeout-minutes ${c.timeout} < wait ${c.wait} + build ${BUILD_MINUTES}`,
    );
  expect(short).toEqual([]);
});
