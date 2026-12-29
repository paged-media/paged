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

// proto and moon download their built-in plugins from ghcr.io. Their
// organization was renamed from `moonrepo` to `titon` in December 2026 and the
// registry does not redirect the old name: a runner without a warm toolchain
// cache failed in setup with "Not authorized", while every warm runner stayed
// green. Until the pinned versions ask for the new name themselves, each
// workflow that installs the tools has to name it.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "bun:test";

const WORKFLOWS = join(import.meta.dir, "..", "..", ".github", "workflows");

const workflows = readdirSync(WORKFLOWS)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => {
    const text = readFileSync(join(WORKFLOWS, name), "utf8");
    return { name, text, workflow: Bun.YAML.parse(text) };
  });

const installsTools = ({ text }) => /uses: \S+\/setup-toolchain@/.test(text);

test("a workflow that installs proto and moon names their plugin registry", () => {
  const installing = workflows.filter(installsTools);
  expect(installing.length).toBeGreaterThan(0);
  const missing = installing
    .filter(
      ({ workflow }) =>
        workflow.env?.PROTO_BUILTIN_REGISTRY_NAMESPACE !== "titon" ||
        workflow.env?.MOON_BUILTIN_REGISTRY_NAMESPACE !== "titon",
    )
    .map(({ name }) => name);
  expect(missing).toEqual([]);
});

test("no workflow uses an action by the organization's old name", () => {
  const old = workflows
    .filter(({ text }) => /uses: moonrepo\//.test(text))
    .map(({ name }) => name);
  expect(old).toEqual([]);
});
