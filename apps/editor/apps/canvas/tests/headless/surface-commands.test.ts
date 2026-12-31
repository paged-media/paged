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

// The modules' commands and objects called in the editor and from a native
// script (PM-0026 §6): the same calls on the same document give the same
// answers and the same document, part by part. The calls are in
// `module-chains.ts`.
//
// It needs a `paged` binary (`PAGED_CLI_BIN`): without one it says
// `unavailable` and passes, unless `PAGED_REQUIRE_PAGED_CLI=1`.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { differing } from "./file-parts";
import { type Chain, CHAINS } from "./module-chains";
import {
  command,
  doors,
  editorOf,
  paged,
  ran,
  type Ran,
  REPO,
  start,
} from "./module-surfaces";
import { unavailable } from "./parity/doors";

const work = mkdtempSync(join(tmpdir(), "paged-surface-commands-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** The commands `module-commands.json` says run everywhere. */
const EVERYWHERE = new Set(
  Object.values(
    JSON.parse(
      readFileSync(
        join(REPO, "engine/core/docs/reference/module-commands.json"),
        "utf8",
      ),
    ) as Record<string, { commands: Record<string, unknown> }>,
  ).flatMap(({ commands }) =>
    Object.keys(commands).filter((id) => commands[id] === "everywhere"),
  ),
);

/** A script the native host's own test runs (`paged-host/tests/scripts`), each
 *  command's answer said beside what the script says. */
function scripted(name: string): string {
  const at = join(REPO, "engine/core/crates/paged-host/tests/scripts");
  const [module] = name.split("/");
  const commands = JSON.stringify([...EVERYWHERE]);
  const text = [`${module}/prelude.js`, `${name}.js`].map((file) =>
    readFileSync(join(at, file), "utf8"),
  );
  return `
const EVERYWHERE = new Set(${commands});
const said = new Proxy(paged, {
  get(host, door) {
    const own = host[door];
    if (typeof own !== "function") return own;
    if (door === "commands") return async (module) => {
      const known = JSON.parse(await own.call(host, module));
      return JSON.stringify(known.filter(({ id }) => EVERYWHERE.has(id)));
    };
    if (door !== "invoke") return own.bind(host);
    return async (id, args) => {
      host.clearSelection(); // the command line has none
      const answer = await own.call(host, id, args);
      console.log(JSON.stringify([id.replace("media.paged.", ""), JSON.parse(answer ?? "null")]));
      return answer;
    };
  },
});
(async (paged) => {
${text.join("\n")}
})(said).then(() => console.log("done"), (e) => console.log("threw " + e.message));
`;
}

/** The chain as a script: the doors of {@link Modules}, each answer said. */
function script(chain: Chain): string {
  if ("script" in chain) return scripted(chain.script);
  return `${doors(chain.files)}
(${chain.run})(m).then(() => console.log("done"), (e) => console.log("threw " + e.message));
`;
}

function native(doc: string, source: string): Ran {
  const file = join(work, "chain.js");
  writeFileSync(file, source);
  const out = join(work, "native.paged");
  const args = ["script", doc, file, "-o", out, "--no-system-fonts"];
  const printed = command(...args).split("\n");
  return ran(
    printed.filter((line) => line.startsWith("[log] ")),
    new Uint8Array(readFileSync(out)),
  );
}

/** Those no chain gets an answer from, and what holds them instead. */
const ELSEWHERE: Record<string, string> = Object.fromEntries(
  ["bakeWebFrame", "renderWebFlow", "renderWebFrame"].map((command) => [
    `media.paged.web.command.${command}`,
    "draws with the web engine, which this host does not load: " +
      "`web-conformance/objects` is run on both sides (web ADR 420)",
  ]),
);

/** The commands a chain got an answer from. */
const answered = new Set<string>();

async function editor(doc: string, source: string): Promise<Ran> {
  const h = await editorOf(doc);
  try {
    const run = await h.runScript(source, {
      budget: { wall_clock_ms: 100_000 },
    });
    expect(run.error).toBeNull();
    await h.willSave.fire({ format: "paged" });
    return ran(run.output, await h.host.documents.exportPaged());
  } finally {
    h.dispose();
  }
}

describe.skipIf(!paged)("a module's calls are one implementation", () => {
  for (const [name, chain] of Object.entries(CHAINS))
    test(
      name,
      async () => {
        const doc = start("script" in chain ? {} : chain, work);
        const source = script(chain);
        const here = await editor(doc, source);
        const there = native(doc, source);
        for (const line of here.said) {
          if (!/^\["\w+\./.test(line)) continue; // what a script says itself
          const [call, answer] = JSON.parse(line) as [string, unknown];
          if (!(answer as { refused?: string } | null)?.refused)
            answered.add(`media.paged.${call}`);
        }
        const other = here.said.flatMap((answer, i) =>
          answer === there.said[i]
            ? []
            : [{ editor: answer, paged: there.said[i] }],
        );
        expect(other).toEqual([]);
        expect(there.said.length).toBe(here.said.length);
        expect(differing(there.document, here.document)).toEqual([]);
      },
      120_000,
    );
});

test.skipIf(!paged)("every command that runs everywhere answered", () => {
  const left = [...EVERYWHERE].filter((id) => !answered.has(id));
  expect(left.sort()).toEqual(Object.keys(ELSEWHERE).sort());
});

test("a `paged` binary was there to compare with", () => {
  if (!paged) unavailable("paged-cli", "no `paged` binary to compare with");
});
