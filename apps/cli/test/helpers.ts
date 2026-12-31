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

import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createHeadlessHost,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";

import { describe } from "bun:test";

import { main } from "../src/main";
import { captureNative } from "../src/native";
import { engineProtocolOnDisk, packageRoot } from "../src/session";
import { minimalIdml } from "../../../platform/extensions/packages/plugin-sdk/test/fixtures/minimal-idml";
import { needs } from "../../../platform/extensions/packages/plugin-sdk/test/golden-kit";

export { silent };
export const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
/** The repository root (the goldens write it as `<REPO>`). */
export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** paged.data's InDesign Data Merge lane
 *  (modules/data/conformance/indesign-merge), read where the lane keeps it:
 *  the long-record-set template, its records, and InDesign's own recording
 *  of the merge (57 records, 2 columns, columns first, 3 pages). */
const DATA_MERGE_LANE = join(
  REPO_ROOT,
  "modules",
  "data",
  "conformance",
  "indesign-merge",
);
export const LONG_RECORD_SET = {
  idml: join(DATA_MERGE_LANE, "templates", "long-record-set.idml"),
  csv: join(DATA_MERGE_LANE, "csv", "long-record-set.csv"),
  recorded: join(DATA_MERGE_LANE, "recorded", "long-record-set.json"),
};

/** The small plug-in a spec names to have a shared verb run in the JavaScript
 *  host; without a plug-in it is the native program's (extensions ADR 1119). */
export const NOTES = `--plugins=${join(FIXTURES, "notes-plugin.ts")}`;

// The native `paged` (engine/core/crates/paged-cli): PAGED_BINARY_PATH, else
// the parity doors' PAGED_CLI_BIN, else this checkout's own build. A resource
// that may be missing (docs/development/testing.md): without it the specs that
// reach it say `unavailable` and are skipped, and PAGED_REQUIRE_PAGED_CLI=1
// makes that a failure.
const TARGET = join(REPO_ROOT, "engine", "core", "target");
const nativePath =
  process.env["PAGED_BINARY_PATH"] ||
  process.env["PAGED_CLI_BIN"] ||
  [
    join(TARGET, "cli-dist", "paged"),
    join(TARGET, "release", "paged"),
    join(TARGET, "debug", "paged"),
  ].find(existsSync);
export const hasNative = nativePath !== undefined && existsSync(nativePath);
if (hasNative) process.env["PAGED_BINARY_PATH"] = nativePath;

/** `it` for what reaches the native `paged`. */
export const itNative = needs(
  hasNative,
  "paged-cli",
  "PAGED_CLI",
  nativePath === undefined
    ? "no native paged: name one with PAGED_BINARY_PATH, or build it in engine/core (`cargo build -p paged-cli`)"
    : `${nativePath} does not exist`,
);
/** `describe` for the same; without the binary one test stands for it, skipped
 *  or failed as `itNative` says. */
export const describeNative = (name: string, body: () => void): void =>
  hasNative ? describe(name, body) : itNative(name, () => {});

/** Run the CLI in-process; stdout parsed as JSON when it is JSON. A verb the
 *  native program answers runs it, its output captured the same way. */
export async function cli(
  argv: string[],
  cwd?: string,
): Promise<{ code: number; json: any; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, {
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
    async native(args) {
      const said = await captureNative(args, cwd ?? process.cwd());
      if (said.stdout) out.push(said.stdout.trimEnd());
      if (said.stderr) err.push(said.stderr.trimEnd());
      return said.code;
    },
    ...(cwd ? { cwd } : {}),
  });
  const text = out.join("\n");
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* text output */
  }
  return { code, json, out: text, err: err.join("\n") };
}

/** The fields a refused `template fill` names, with what is wrong. */
export const refusedFields = (r: {
  err: string;
}): { name: string; problem: string }[] =>
  JSON.parse(/values do not fit their fields: (\[.*\])/.exec(r.err)![1]!);

/** Harness options that boot the INSTALLED engine, the way the CLI's
 *  session does. */
export async function engineOptions(): Promise<{
  resolveFrom: string;
  expectedProtocol: number;
}> {
  const resolveFrom = packageRoot();
  return {
    resolveFrom,
    expectedProtocol: (await engineProtocolOnDisk(resolveFrom)).protocol,
  };
}

/** The installed engine's protocol (the lane this run is on). */
export async function laneProtocol(): Promise<number> {
  return (await engineOptions()).expectedProtocol;
}

export function tempDir(): { dir: string; done(): void } {
  const dir = mkdtempSync(join(tmpdir(), "paged-cli-"));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

/** The SDK's minimal fixture (one page "usp", one black rectangle "urect")
 *  with a text frame ("Hello") and a label on the rectangle, saved as .paged. */
export async function writeFixture(
  dir: string,
): Promise<{ idml: string; paged: string; story: string; frame: string }> {
  const idml = join(dir, "min.idml");
  writeFileSync(idml, minimalIdml());
  const h = await createHeadlessHost({
    console: silent,
    ...(await engineOptions()),
  });
  try {
    const [pageId] = await h.load(minimalIdml());
    const made = await h.host.document.mutate({
      op: "batch",
      args: {
        ops: [
          {
            op: "insertTextFrame",
            args: { pageId: pageId!, bounds: [10, 10, 100, 200] },
          },
          { op: "bindCreated", args: { handle: "t" } },
          {
            op: "insertText",
            args: { storyId: "$h:t", offset: 0, text: "Hello" },
          },
        ],
      },
    } as never);
    if (!made.applied) throw new Error("fixture: text frame refused");
    const minted = made.minted?.[0] as
      { storyId: string; id?: { id: string } } | undefined;
    const labelled = await h.host.document.setMetadata(
      { kind: "rectangle", id: "urect" } as never,
      { v: 1, data: { role: "hero" } },
    );
    if (!labelled.applied) throw new Error("fixture: label refused");
    const { bytes } = await h.exportDocument("paged");
    const paged = join(dir, "fixture.paged");
    writeFileSync(paged, bytes);
    const frames = await h.objects.query("textFrame");
    return {
      idml,
      paged,
      story: (await h.objects.query("story"))[0]!,
      frame: frames[0]! ?? String(minted?.id?.id),
    };
  } finally {
    h.dispose();
  }
}
