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
// ADR 323/324 — plugin object kinds through the CLI: a bundle that
// contributes an object model (the SDK's reference "notes" bundle, whose
// state lives in container parts behind a label hash) is discovered with
// --plugins, its kinds show in schema/plugins, and get/set reach its objects
// across separate invocations (the state rides in the saved .paged).

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { explainApiMismatch } from "@paged-media/plugin-sdk";

import { parseArgs } from "../src/args";
import { openSession, type CliSession } from "../src/session";
import { GLOBAL_OPTIONS, sessionOptions, VERBS } from "../src/verbs";
import { cli, FIXTURES, REPO_ROOT, tempDir, writeFixture } from "./helpers";

const THIRD_PARTY = join(
  REPO_ROOT,
  "platform/extensions/packages/plugin-sdk/test/fixtures/third-party",
);

/** One session shared by several verb runs (opened by the first). */
function keptSession() {
  let s: Promise<CliSession> | null = null;
  return {
    open: (doc: string | null, args: ReturnType<typeof parseArgs>) =>
      (s ??= openSession(doc, sessionOptions(args, tmp.dir))),
    get: () => s!,
  };
}
async function verb(
  name: string,
  argv: string[],
  kept: ReturnType<typeof keptSession>,
) {
  const v = VERBS.find((x) => x.name === name)!;
  const args = parseArgs(argv, [...v.options, ...GLOBAL_OPTIONS]);
  const r = await v.run({
    args,
    cwd: tmp.dir,
    session: (doc) => kept.open(doc, args),
  });
  return r as typeof r & { json: any };
}

const NOTES = `--plugins=${join(FIXTURES, "notes-plugin.ts")}`;
const NOTE = "plugin:acme.notes/note/n1";

let tmp: ReturnType<typeof tempDir>;
let fx: Awaited<ReturnType<typeof writeFixture>>;
beforeAll(async () => {
  tmp = tempDir();
  fx = await writeFixture(tmp.dir);
});
afterAll(() => tmp.done());

describe("plugin object kinds", () => {
  it("appear in plugins / schema, are created by a typed command, and round-trip get/set through files", async () => {
    const listed = await cli(["plugins", NOTES]);
    expect(listed.json.plugins).toEqual([
      expect.objectContaining({
        id: "acme.notes",
        kinds: ["plugin:acme.notes/note"],
      }),
    ]);
    const kinds = await cli(["schema", fx.paged, NOTES]);
    // core's typed commands (owner "core") are listed beside the plugin's
    // Besides core's, the plugin's command and the CLI's own paged.ai.complete
    // and paged.ml.generate / paged.ml.edit (extensions ADR 1100).
    expect(
      kinds.json.commands
        .filter((c: { owner: string }) => c.owner !== "core")
        .map((c: { id: string }) => c.id)
        .sort(),
    ).toEqual([
      "acme.notes.attach",
      "paged.ai.complete",
      "paged.ml.edit",
      "paged.ml.generate",
    ]);
    expect(
      (
        await cli(["schema", fx.paged, "plugin:acme.notes/note", NOTES])
      ).json.rows.map((r: { path: string }) => r.path),
    ).toEqual(
      expect.arrayContaining(["text", "size", "visible", "tone", "length"]),
    );

    // The reference bundle keeps its host frame per session (it does not
    // rediscover it on load), so the verbs share ONE session here.
    const sess = keptSession();
    const script = join(tmp.dir, "attach.mjs");
    writeFileSync(
      script,
      "export default (paged) => paged.invoke('acme.notes.attach', { frame: 'rectangle:urect', count: 2 });",
    );
    expect(
      (await verb("run", [fx.paged, script, "--no-save", NOTES], sess)).json,
    ).toMatchObject({ result: 2 });
    expect(
      (await verb("query", [fx.paged, "plugin:acme.notes/note"], sess)).json
        .addresses,
    ).toEqual([NOTE, "plugin:acme.notes/note/n2"]);
    const set = await verb(
      "set",
      [fx.paged, NOTE, "size", "18", "--no-save"],
      sess,
    );
    expect(set.json.result).toMatchObject({ applied: true, undoSteps: 1 });
    expect((await verb("get", [fx.paged, NOTE, "size"], sess)).json.value).toBe(
      18,
    );
    expect(
      (await verb("query", [fx.paged, "plugin:acme.notes/note[size=18]"], sess))
        .json.addresses,
    ).toEqual([NOTE]);
    // One undo step reverts the plugin state (label-hash pattern).
    await (await sess.get()).driver.document.undo();
    expect((await verb("get", [fx.paged, NOTE, "size"], sess)).json.value).toBe(
      12,
    );

    // Values are refused by the PLUGIN's schema: range, enum, derived.
    await expect(
      verb("set", [fx.paged, NOTE, "size", "100", "--no-save"], sess),
    ).rejects.toThrow(/size 100 is above 72/);
    await expect(
      verb("set", [fx.paged, NOTE, "tone", "green", "--no-save"], sess),
    ).rejects.toThrow(/expected enum \(red \| blue\)/);
    await expect(
      verb("set", [fx.paged, NOTE, "length", "3", "--no-save"], sess),
    ).rejects.toThrow(/length: is derived/);

    // `create` on a PLUGIN kind answers the new address (the plugin's
    // write reports it in ObjectWrite.created).
    const made = await verb(
      "create",
      [fx.paged, "plugin:acme.notes/note", '{"text":"made"}', "--no-save"],
      sess,
    );
    expect(made.json.created).toEqual(["plugin:acme.notes/note/n3"]);
    expect(made.text).toMatch(/^created plugin:acme\.notes\/note\/n3 /);
    expect(
      (await verb("get", [fx.paged, made.json.created[0], "text"], sess)).json
        .value,
    ).toBe("made");
    (await sess.get()).dispose();
  });

  // The SDK's third-party fixtures (plugin-sdk test/third-party-load.spec.ts):
  // written against the published SDK's `./api` alone, loaded by path.
  it("a third-party extension loads by path, and its typed command runs through invoke", async () => {
    const hello = `--plugins=${join(THIRD_PARTY, "hello", "src", "index.ts")}`;
    const listed = await cli(["plugins", hello]);
    expect(listed.code, listed.out).toBe(0);
    expect(listed.json.plugins).toEqual([
      expect.objectContaining({ id: "com.example.hello" }),
    ]);
    const r = await cli([
      "invoke",
      fx.paged,
      "com.example.hello.command.hello",
      "{}",
      "--no-save",
      hello,
    ]);
    expect(r.code, r.out).toBe(0);
    expect(r.json.result).toBe("hello from com.example.hello: 1 page(s)");
  });

  it("a third-party extension that needs a newer plugin API is refused, saying so (usage error)", async () => {
    const r = await cli([
      "plugins",
      `--plugins=${join(THIRD_PARTY, "needs-newer-host", "src", "index.ts")}`,
    ]);
    expect(r.code).toBe(2);
    expect(r.json.error.message).toContain(explainApiMismatch("^0.2.99999")!);
  });

  it("an explicit plugin that cannot load is a usage error", async () => {
    const r = await cli([
      "query",
      fx.paged,
      "doc",
      "--plugins=@paged-media/not-installed",
    ]);
    expect(r.code).toBe(2);
    expect(r.json.error.message).toMatch(/plugin @paged-media\/not-installed/);
  });
});
