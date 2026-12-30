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

// @feat: plugin-platform.object-model.node-cli
//
// `paged commands` / `paged invoke` (DESIGN.md §21.12): the typed core
// commands (`core.<op>`, generated from the wire) and every plugin's, run
// from the shell, each write ONE undo step saved to a .paged file and read
// back from it by a fresh session. Real engine.

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { CORE_COMMAND_OPS } from "@paged-media/plugin-sdk";

import { cli, NOTES, tempDir, writeFixture } from "./helpers";

let tmp: ReturnType<typeof tempDir>;
let fx: Awaited<ReturnType<typeof writeFixture>>;
beforeAll(async () => {
  tmp = tempDir();
  fx = await writeFixture(tmp.dir);
});
afterAll(() => tmp.done());

describe("paged commands", () => {
  it("lists every core command with its argument schema", async () => {
    const r = await cli(["commands", fx.paged, "--owner", "core", NOTES]);
    expect(r.code).toBe(0);
    const ids = (r.json.commands as Array<{ id: string }>).map((c) => c.id);
    expect(ids).toEqual(CORE_COMMAND_OPS.map((op) => `core.${op}`));
    const table = (
      r.json.commands as Array<{ id: string; args: unknown }>
    ).find((c) => c.id === "core.insertTable")!;
    expect(table.args).toMatchObject({
      kind: "struct",
      fields: {
        storyId: { kind: "ref", to: "story" },
        rows: { kind: "number" },
      },
    });
    const text = await cli([
      "commands",
      "--owner",
      "core",
      "--format",
      "text",
      NOTES,
    ]);
    expect(text.out).toMatch(
      /core\.insertTable\s+core\s+storyId: ref to story, rows: number, cols: number, headerRows\?: number/,
    );
  });
});

describe("paged invoke", () => {
  it("inserts a table into a story by address; the file holds it", async () => {
    const out = join(tmp.dir, "table.paged");
    const r = await cli([
      "invoke",
      fx.paged,
      "core.insertTable",
      JSON.stringify({ storyId: fx.story, rows: 2, cols: 3 }),
      "-o",
      out,
      NOTES,
    ]);
    expect(r.code, r.out).toBe(0);
    expect(r.json.result.undoSteps).toBe(1);
    const [table] = r.json.result.created as string[];
    expect(table).toMatch(/^table:/);
    expect((await cli(["query", out, "table", NOTES])).json.addresses).toEqual([
      table,
    ]);
    expect(
      (await cli(["get", out, table!, "tableColumnCount", NOTES])).json.value,
    ).toBe(3);
  });

  it("duplicates and moves a page (args from a file)", async () => {
    const dup = join(tmp.dir, "dup.paged");
    const r = await cli([
      "invoke",
      fx.paged,
      "core.duplicatePage",
      '{"page":"page:#1"}',
      "-o",
      dup,
      NOTES,
    ]);
    expect(r.code, r.out).toBe(0);
    const [made] = r.json.result.created as string[];
    expect(made).toMatch(/^page:/);
    const pages = (await cli(["query", dup, "page", NOTES])).json
      .addresses as string[];
    expect(pages).toHaveLength(2);
    const argsFile = join(tmp.dir, "move.json");
    writeFileSync(argsFile, JSON.stringify({ page: pages[1], after: null }));
    const moved = join(tmp.dir, "moved.paged");
    expect(
      (
        await cli([
          "invoke",
          dup,
          "core.movePage",
          argsFile,
          "-o",
          moved,
          NOTES,
        ])
      ).code,
    ).toBe(0);
    expect(
      (
        (await cli(["query", moved, "page", NOTES])).json.addresses as string[]
      )[0],
    ).toBe(pages[1]);
  });

  it("a core command joins `paged batch` beside a set: one undo step", async () => {
    const ops = join(tmp.dir, "ops.json");
    writeFileSync(
      ops,
      JSON.stringify([
        {
          op: "invoke",
          command: "core.insertFrame",
          args: {
            pageId: "page:#1",
            bounds: [300, 20, 340, 80],
            handle: "box",
          },
        },
        {
          op: "set",
          address: "$h:box",
          path: "itemName",
          value: "from the shell",
        },
      ]),
    );
    const out = join(tmp.dir, "batch.paged");
    const r = await cli(["batch", fx.paged, ops, "-o", out, NOTES]);
    expect(r.code, r.out).toBe(0);
    expect(r.json.result).toMatchObject({ applied: true, undoSteps: 1 });
    const [frame] = r.json.result.commands[0].created as string[];
    expect(
      (await cli(["get", out, frame!, "itemName", NOTES])).json.value,
    ).toBe("from the shell");
  });

  it("refuses an unknown command (usage) and bad args (failed) and writes nothing", async () => {
    const unknown = await cli(["invoke", fx.paged, "core.nope", "{}", NOTES]);
    expect(unknown.code).toBe(2);
    const bad = await cli([
      "invoke",
      fx.paged,
      "core.insertTable",
      JSON.stringify({ storyId: fx.story, rows: "two", cols: 2 }),
      NOTES,
    ]);
    expect(bad.code).toBe(1);
    expect(bad.json).toMatchObject({ applied: false, saved: null });
    expect(bad.json.error).toMatch(/^invalidValue/);
  });
});
