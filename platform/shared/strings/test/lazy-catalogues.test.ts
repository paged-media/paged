/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

// A package's German that loads on demand (`defineTranslationsLoader`) is not
// there when a test reads German synchronously, so the test preload
// (tooling/js/bun-test-setup.ts) registers each such catalogue eagerly. This
// holds the preload's list to the loaders in the sources: a new lazy
// catalogue the preload does not name would leave its tests in English.

const ROOT = resolve(import.meta.dir, "../../../..");
const PRELOAD = join(ROOT, "tooling/js/bun-test-setup.ts");

/** Every tracked source that registers a loader, with the catalogue each
 *  loader imports (repository-relative). */
function lazyCatalogues(): string[] {
  const listed = Bun.spawnSync(
    ["git", "grep", "-l", "defineTranslationsLoader(", "--", "*.ts", "*.tsx"],
    { cwd: ROOT },
  );
  const out: string[] = [];
  for (const file of new TextDecoder().decode(listed.stdout).split("\n")) {
    if (!file || /\/test\/|\.test\.tsx?$/.test(file)) continue;
    const source = readFileSync(join(ROOT, file), "utf8");
    for (const m of source.matchAll(
      /defineTranslationsLoader\(\s*"[^"]+",\s*\(\)\s*=>\s*import\(\s*"([^"]+\.json)"/g,
    ))
      out.push(relative(ROOT, resolve(dirname(join(ROOT, file)), m[1]!)));
  }
  return [...new Set(out)].sort();
}

/** The catalogues the preload imports (repository-relative). */
function preloaded(): string[] {
  const source = readFileSync(PRELOAD, "utf8");
  return [...source.matchAll(/from\s+"([^"]+\/locales\/[^"]+\.json)"/g)]
    .map((m) => relative(ROOT, resolve(dirname(PRELOAD), m[1]!)))
    .sort();
}

describe("the catalogues that load on demand", () => {
  test("are each registered eagerly by the test preload", () => {
    const lazy = lazyCatalogues();
    // The editor's own and this package's, at least.
    expect(lazy).toContain("apps/editor/apps/canvas/src/locales/de.json");
    expect(lazy).toContain("platform/shared/strings/locales/de.json");
    expect(preloaded()).toEqual(lazy);
  });
});
