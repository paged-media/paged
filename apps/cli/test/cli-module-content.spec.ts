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

// Module content in what the CLI writes: a web frame the plug-in inserted is
// in the PDF, which the native program draws (engine ADR 1545), the native
// `paged bake` makes the items the plug-in's own command makes (web ADR 418),
// and an object a module marks `pending` is reported (src/module-content.ts).

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import type { PagedBundle } from "@paged-media/plugin-api";
import { createHeadlessHost } from "@paged-media/plugin-sdk";

import {
  readZipText,
  zipEntries,
} from "../../editor/apps/canvas/tests/e2e/harness/read-zip";
import { minimalIdml } from "../../../platform/extensions/packages/plugin-sdk/test/fixtures/minimal-idml";
import { pendingContent, pendingLine } from "../src/module-content";
import { captureNative } from "../src/native";
import {
  cli,
  engineOptions,
  itNative,
  REPO_ROOT,
  silent,
  tempDir,
} from "./helpers";

const WEB = join(REPO_ROOT, "modules/web/packages/web-bundle/src/index.ts");
let tmp: ReturnType<typeof tempDir>;
let docPath = "";
let bakedPath = "";

/** A box with a gradient, rounded corners and a shadow, a picture, text of
 *  two weights over two lines, and a group at half its opacity. */
const HTML = `<div class="card"><b>Tide</b> tables for the harbour, week by week</div>
<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==">
<div class="dim"><p>Low water</p></div>`;
const CSS = `body { margin: 0; color: navy; }
.card { background: linear-gradient(90deg, #ffcc00, #ff6600); border-radius: 6px;
  box-shadow: 2px 3px 4px rgba(0, 0, 0, 0.4); padding: 8px; width: 160px; }
img { width: 24px; height: 12px; }
.dim { opacity: 0.5; background: #0055aa; color: white; }`;

beforeAll(async () => {
  tmp = tempDir();
  const h = await createHeadlessHost({
    console: silent,
    // Text measured by the engine, as the editor measures it.
    engineShaper: true,
    ...(await engineOptions()),
  });
  try {
    await h.load(minimalIdml());
    const { webBundle } = (await import(WEB)) as { webBundle: PagedBundle };
    h.loadBundle(webBundle);
    const made = (await h.objects.invoke(
      "media.paged.web.command.insertWebFrame",
      { page: "page:#1", bounds: [10, 10, 160, 190], html: HTML, css: CSS },
    )) as { frame: string };
    const save = async (name: string) => {
      const { bytes } = await h.exportDocument("paged");
      writeFileSync(join(tmp.dir, name), bytes);
      return join(tmp.dir, name);
    };
    docPath = await save("web.paged");
    const baked = await h.objects.invoke(
      "media.paged.web.command.bakeWebFrame",
      { frame: made.frame },
    );
    expect(baked).toMatchObject({ baked: true });
    bakedPath = await save("editor.paged");
  } finally {
    h.dispose();
  }
}, 60_000);
afterAll(() => tmp.done());

describe("web frames in a headless PDF", () => {
  itNative(
    "export -o x.pdf shows a web frame's content and leaves its frame",
    async () => {
      const out = join(tmp.dir, "web.pdf");
      const r = await cli(["export", docPath, "-o", out, `--plugins=${WEB}`]);
      expect(r.code, r.out + r.err).toBe(0);
      expect(r.err).not.toContain("web frame");
      // What the PDF's page shows.
      const drawn = await captureNative(
        ["render", "web.pdf", "-o", "web.svg"],
        tmp.dir,
      );
      expect(drawn.code, drawn.stderr).toBe(0);
      const svg = readFileSync(join(tmp.dir, "web.svg"), "utf8");
      expect(svg).toContain("#000080");
      expect(svg).toContain("#ffffff");
    },
    60_000,
  );
});

describe("a web frame made into page items", () => {
  itNative(
    "paged bake makes the items the module's command makes",
    async () => {
      const bake = await captureNative(
        ["bake", docPath, "-o", "native.paged"],
        tmp.dir,
      );
      expect(bake.code, bake.stderr).toBe(0);
      const parts = async (doc: string, out: string) => {
        const r = await captureNative(["export", doc, "-o", out], tmp.dir);
        expect(r.code, r.stderr).toBe(0);
        const zip = readFileSync(join(tmp.dir, out));
        return new Map(
          zipEntries(zip).map(({ name }) => [
            name,
            readZipText(zip, name) ?? "",
          ]),
        );
      };
      const ours = await parts("native.paged", "native.idml");
      expect(ours).toEqual(await parts(bakedPath, "editor.idml"));
      const stories = (all: Map<string, string>) =>
        [...all.keys()].filter((name) => name.startsWith("Stories/")).length;
      const before = await parts(docPath, "web.idml");
      expect(stories(ours)).toBeGreaterThan(stories(before));
    },
    60_000,
  );
});

describe("pending module content", () => {
  it("reports a module object marked pending", async () => {
    // A stand-in object model: one module kind with a `pending` row.
    const rows: Record<string, boolean> = {
      "plugin:media.paged.image/image/a": true,
      "plugin:media.paged.image/image/b": false,
    };
    const h = {
      objects: {
        kinds: async () => [
          { kind: "textFrame", owner: "core" },
          { kind: "image", owner: "media.paged.image" },
          { kind: "sheet", owner: "media.paged.sheet" },
        ],
        query: async (kind: string) =>
          kind === "image"
            ? Object.keys(rows)
            : kind === "sheet"
              ? ["plugin:media.paged.sheet/sheet/s"]
              : [],
        schema: async (a: string) =>
          a.includes("/image/") ? [{ path: "pending" }] : [{ path: "name" }],
        get: async (a: string) => ({ kind: "value", value: rows[a] }),
      },
    };
    const pending = await pendingContent({ h } as never);
    expect(pending).toEqual(["plugin:media.paged.image/image/a"]);
    expect(pendingLine(pending[0]!)).toContain("needs a GPU host");
  });
});
