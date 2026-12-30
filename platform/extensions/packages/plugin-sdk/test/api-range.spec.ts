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

// One grammar for a manifest's `apiVersion` (ADR 303, ADR 304): what
// `paged-plugin validate` and the schema accept is exactly what `loadBundle`
// reads, and both refuse in the same words. The CLI has no build step and
// the schema is JSON, so each writes the pattern out; this holds them to
// version.ts.

import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  API_RANGE_PATTERN,
  API_VERSION,
  explainApiMismatch,
  notAnApiRange,
} from "../src/version";

const CLI = join(import.meta.dir, "..", "bin", "paged-plugin.mjs");
const SCHEMA = join(
  import.meta.dir,
  "../../plugin-api/src/manifest.schema.json",
);

/** What `paged-plugin validate` says of a manifest with this range. */
function validate(apiVersion: string): { ok: boolean; said: string } {
  const dir = mkdtempSync(join(tmpdir(), "paged-range-"));
  try {
    const path = join(dir, "manifest.json");
    writeFileSync(
      path,
      JSON.stringify({
        id: "com.example.range",
        name: "Range",
        version: "1.0.0",
        apiVersion,
      }),
    );
    const r = spawnSync(process.execPath, [CLI, "validate", path], {
      encoding: "utf8",
    });
    return { ok: r.status === 0, said: `${r.stdout}${r.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const READ = ["*", "0.2", "0.2.0", "^0.2", "^0.2.646", "^1.0"];
const REFUSED = [
  "",
  "~0.2",
  ">=0.2.0",
  ">=0.2 <0.4",
  "0.2.x",
  "0.x",
  "0.2 || 0.3",
  "^0",
  "1",
  "latest",
  "v0.2.0",
  "^0.2.0-canary.1",
  "workspace:*",
];

describe("the apiVersion grammar", () => {
  it("is written the same in the schema, the CLI and the host", () => {
    const schema = JSON.parse(readFileSync(SCHEMA, "utf8")) as {
      properties: { apiVersion: { pattern?: string } };
    };
    expect(schema.properties.apiVersion.pattern).toBe(API_RANGE_PATTERN.source);
    expect(readFileSync(CLI, "utf8")).toContain(
      `const API_RANGE_PATTERN = /${API_RANGE_PATTERN.source}/;`,
    );
  });

  it.each(READ)("%p is a range to the validator and the host", (range) => {
    expect(validate(range).ok).toBe(true);
    // The host may still refuse it (another version), never as unreadable.
    expect(explainApiMismatch(range) ?? "").not.toContain("is not a range");
  });

  it.each(REFUSED)("%p is refused by both, in the same words", (range) => {
    const { ok, said } = validate(range);
    expect(ok).toBe(false);
    expect(said).toContain(notAnApiRange(range));
    expect(explainApiMismatch(range)).toBe(notAnApiRange(range));
  });

  it("the words say what to write", () => {
    expect(notAnApiRange("~0.2")).toBe(
      '"~0.2" is not a range Paged reads: write "^0.2" (any 0.2.x), "^0.2.5" (0.2.5 or a later 0.2.x), an exact version, or "*"',
    );
    expect(explainApiMismatch(`^${API_VERSION}`)).toBeNull();
  });
});
