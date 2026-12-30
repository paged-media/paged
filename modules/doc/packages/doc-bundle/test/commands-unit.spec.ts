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

// The doc bundle's commands, UNIT: the bundle on the in-process host over a
// recording fake editor. "Insert Word document…" (the palette command): no
// picker, a cancelled pick and, on the real engine, a picked file placed as a
// text frame inside the Word page's margins, the outline panel raised. The
// typed commands: exportDocx and fillMergeFields refuse an address that is
// not a placed Word document, with the document untouched. The commands on
// the real engine: test/headless/object-model.spec.ts.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "bun:test";

import type {
  CommandContribution,
  PluginManifest,
} from "@paged-media/plugin-api";
import {
  createBundleHost,
  type CreateBundleHostOptions,
  createHeadlessHost,
  type ShellBackend,
  silentConsole,
} from "@paged-media/plugin-sdk";
import { covers, createFakeEditor, waitFor } from "@paged-media/test-kit";

import { docBundle } from "../src";
import { docxPresent, requireDocx } from "./conformance/harness";

const LETTER = new Uint8Array(
  readFileSync(new URL("./fixtures/merge-letter.docx", import.meta.url)),
);
const PANEL = "media.paged.doc.panel.outline";
const PLACE = "media.paged.doc.command.placeDoc";

requireDocx("doc unit — the commands");
/** The reason the docx-engine tests skip without the wasm (REQUIRE_REAL_DOCX=1 fails instead). */
const NEEDS_DOCX =
  "(unavailable without bin/docx_js_bg.wasm: bash scripts/build-wasm.sh)";

/** A shell whose picker answers `picked`, recording what it is asked. */
function shell(picked: Array<{ name: string; bytes: Uint8Array }>) {
  const opened: string[] = [];
  const asked: unknown[] = [];
  const backend = {
    openPanel: (id: string) => void opened.push(id),
    closePanel: () => {},
    pickFile: async (options?: unknown) => {
      asked.push(options);
      return picked.map((p) => ({ ...p, mimeType: "" }));
    },
  } as unknown as ShellBackend;
  return { backend, opened, asked };
}

function boot(options: Partial<CreateBundleHostOptions> = {}) {
  const logs: string[] = [];
  const fake = createFakeEditor();
  const handle = createBundleHost(
    () => fake.editor,
    docBundle.manifest as PluginManifest,
    {
      console: {
        debug() {},
        info() {},
        warn: (...a: unknown[]) => void logs.push(a.join(" ")),
        error: (...a: unknown[]) => void logs.push(a.join(" ")),
      },
      ...options,
    },
  );
  const bundle = docBundle.activate(handle.host);
  const command = () =>
    fake
      .registered<{
        id: string;
        handler: (p: unknown) => unknown;
      }>("commands")
      .find((c) => c.id === PLACE)!;
  return {
    fake,
    host: handle.host,
    logs,
    command,
    dispose() {
      bundle.dispose();
      handle.dispose();
    },
  };
}

/** The bundle over the real engine and its picker: a placement is page items
 *  the engine makes (doc ADR 631), so a recording editor has none to answer. */
async function bootOnEngine(options: Partial<CreateBundleHostOptions> = {}) {
  const h = await createHeadlessHost({
    resolveFrom: fileURLToPath(new URL(".", import.meta.url)),
    console: silentConsole,
  });
  const [page] = await h.newBlank(612, 792);
  const handle = createBundleHost(
    () => h.host.editor,
    docBundle.manifest as PluginManifest,
    { console: silentConsole, ...options },
  );
  const bundle = docBundle.activate(handle.host);
  return {
    host: handle.host,
    page: page!,
    place: () =>
      (
        h.contributions.find((c) => c.kind === "command" && c.id === PLACE)!
          .value as CommandContribution
      ).handler(undefined),
    dispose() {
      bundle.dispose();
      handle.dispose();
      h.dispose();
    },
  };
}

describe("media.paged.doc.command.placeDoc — the palette command (unit)", () => {
  const itDocx = it.skipIf(!docxPresent);
  itDocx(
    `asks the picker for a Word file and places it as a text frame inside the page's margins, then raises the outline ${NEEDS_DOCX}`,
    async () => {
      covers("command:media.paged.doc.command.placeDoc");
      const s = shell([{ name: "letter.docx", bytes: LETTER }]);
      const b = await bootOnEngine({ shell: s.backend });
      // The command answers at once; the placement runs after the pick.
      await b.place();
      await waitFor(() => expect(s.opened).toContain(PANEL), {
        timeout: 4_000,
      });
      // Doc ADR 616: every Word format the engine reads (not the refused .doc).
      expect(s.asked).toEqual([
        {
          accept: [".docx", ".dotx", ".docm", ".dotm", ".rtf", ".odt", ".ott"],
        },
      ]);
      const frames = await b.host.objects.query("textFrame");
      expect(frames).toHaveLength(1);
      const id = frames[0]!.replace(/^textFrame:/, "");
      const [at] = await b.host.document.elementGeometry([
        { kind: "textFrame", id },
      ]);
      expect(at!.pageId).toBe(b.page);
      // [top, left, bottom, right] inside the Word page: positive margins.
      const [top, left, bottom, right] = at!.bounds;
      expect(top).toBeGreaterThan(0);
      expect(left).toBeGreaterThan(0);
      expect(bottom).toBeGreaterThan(top);
      expect(right).toBeGreaterThan(left);
      // One undo step takes the whole placement back.
      await b.host.document.undo();
      expect(await b.host.objects.query("textFrame")).toEqual([]);
      b.dispose();
    },
  );

  it("does nothing when the pick is cancelled", async () => {
    covers("command:media.paged.doc.command.placeDoc");
    const s = shell([]);
    const b = boot({ shell: s.backend });
    await b.command().handler(undefined);
    await b.fake.settle();
    expect(s.asked).toHaveLength(1);
    expect(b.fake.mutations()).toEqual([]);
    expect(s.opened).toEqual([]);
    b.dispose();
  });

  it("on a host without a file picker places nothing and says why", async () => {
    covers("command:media.paged.doc.command.placeDoc");
    const b = boot();
    await b.command().handler(undefined);
    await b.fake.settle();
    expect(b.fake.mutations()).toEqual([]);
    expect(b.logs.some((l) => l.includes("cannot pick files"))).toBe(true);
    b.dispose();
  });

  itDocx(
    `a file that is not a Word document is reported and places nothing ${NEEDS_DOCX}`,
    async () => {
      covers("command:media.paged.doc.command.placeDoc");
      const s = shell([
        { name: "notes.docx", bytes: new TextEncoder().encode("not a zip") },
      ]);
      const b = boot({ shell: s.backend });
      await b.command().handler(undefined);
      await waitFor(
        () =>
          expect(
            b.logs.some((l) => l.includes("could not insert notes.docx")),
          ).toBe(true),
        { timeout: 20_000 },
      );
      expect(b.fake.mutations()).toEqual([]);
      // The panel opens to show the notice.
      expect(s.opened).toContain(PANEL);
      b.dispose();
    },
  );
});

describe("the typed commands (unit)", () => {
  it("exportDocx refuses an address that is not a placed Word document", async () => {
    covers("command:media.paged.doc.command.exportDocx");
    const b = boot();
    await expect(
      b.host.objects.invoke("media.paged.doc.command.exportDocx", {
        document: "plugin:media.paged.doc/docxDocument/nope",
      }),
    ).rejects.toThrow(/invalidValue: .* is not a placed Word document/);
    expect(b.fake.mutations()).toEqual([]);
    b.dispose();
  });

  it.skipIf(!docxPresent)(
    `saveAsDocx refuses a document with no text to write, writing nothing ${NEEDS_DOCX}`,
    async () => {
      covers("command:media.paged.doc.command.saveAsDocx");
      const h = await createHeadlessHost({
        resolveFrom: fileURLToPath(new URL(".", import.meta.url)),
        console: silentConsole,
      });
      await h.newBlank(300, 300);
      h.loadBundle(docBundle);
      await expect(
        h.host.objects.invoke("media.paged.doc.command.saveAsDocx", {}),
      ).rejects.toThrow(/failed: this document has no text to write/);
      expect((await h.host.document.meta()).dirty).toBe(false);
      h.dispose();
    },
  );

  it.skipIf(!docxPresent)(
    `pasteRtf without a text caret is unavailable, writing nothing ${NEEDS_DOCX}`,
    async () => {
      covers("command:media.paged.doc.command.pasteRtf");
      const b = boot();
      await expect(
        b.host.objects.invoke("media.paged.doc.command.pasteRtf", {
          rtf: "{\\rtf1 Pasted\\par}",
        }),
      ).rejects.toThrow(/unavailable: no text caret/);
      expect(b.fake.mutations()).toEqual([]);
      b.dispose();
    },
  );

  it("fillMergeFields refuses an address that is not a placed Word document, writing nothing", async () => {
    covers("command:media.paged.doc.command.fillMergeFields");
    const b = boot();
    await expect(
      b.host.objects.invoke("media.paged.doc.command.fillMergeFields", {
        document: "plugin:media.paged.doc/docxDocument/nope",
        values: { City: "London" },
      }),
    ).rejects.toThrow(/invalidValue/);
    expect(b.fake.mutations()).toEqual([]);
    b.dispose();
  });
});
