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

import { expect, test } from "bun:test";
import { staleness, violations } from "./adapter-layer.mjs";

/** `cargo metadata --no-deps` for crates `{ name: [dependency, …] }`; a
 *  dependency `name@dev` is a dev-dependency. */
function metadata(crates) {
  const packages = Object.entries(crates).map(([name, deps]) => ({
    id: `path+file:///ws/${name}#0.0.0`,
    name,
    dependencies: deps.map((d) => {
      const [dep, kind] = d.split("@");
      return { name: dep, kind: kind ?? null };
    }),
  }));
  return { packages, workspace_members: packages.map((p) => p.id) };
}

test("a core crate that names an adapter crate is a violation, of any kind", () => {
  const m = metadata({
    "paged-host-api": [],
    "paged-compat-ids-dom": ["paged-host-api"],
    "paged-script": ["paged-compat-ids-dom@dev"],
    "paged-serve": ["paged-compat-ids-soap"],
  });
  expect(violations(m)).toEqual([
    { crate: "paged-script", dependency: "paged-compat-ids-dom", kind: "dev" },
    {
      crate: "paged-serve",
      dependency: "paged-compat-ids-soap",
      kind: "normal",
    },
  ]);
});

test("adapters may build on each other, and the composition root on them", () => {
  const m = metadata({
    "paged-compat-ids-dom": [],
    "paged-compat-ids-soap": ["paged-compat-ids-dom"],
    "paged-cli": ["paged-compat-ids-soap", "paged-compat-ids-dom"],
  });
  expect(violations(m)).toEqual([]);
  expect(staleness(m)).toEqual([]);
});

test("a check that would pass on anything says so", () => {
  expect(staleness(metadata({ "paged-host": [] }))).toEqual([
    "no `paged-compat-*` crate in the workspace: the check would pass on anything",
    "the exception paged-cli names no workspace crate",
  ]);
});
