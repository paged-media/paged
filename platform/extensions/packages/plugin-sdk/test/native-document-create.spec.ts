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

// `host.nativeDocument.create`: a new document of blank pages takes the
// active one's place, filled by the module, with nothing to undo.

import { describe, expect, it } from "bun:test";

import type { PluginManifest } from "@paged-media/plugin-api";

import { createBundleHost } from "../src";
import { createFakeEditor } from "../src/fake-editor";
import { createHeadlessHost } from "../src/harness";
import { mapBacking, silentConsole as silent } from "../src/testing";

const manifest = (openNative: boolean): PluginManifest => ({
  id: "media.paged.test",
  name: "test",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities: { document: { openNative, read: "broad", write: "broad" } },
});

const A5 = [420, 595] as const;

const hostOn = (backend: object | undefined, openNative = true) =>
  createBundleHost(() => createFakeEditor().editor, manifest(openNative), {
    console: silent,
    nativeDocument: backend as never,
  }).host;

const backend = {
  readModel: async () => null,
  readComposition: async () => null,
  listParts: async () => [],
  open: async () => {},
};

describe("host.nativeDocument.create", () => {
  it("is there when the host's backend makes documents", async () => {
    const asked: unknown[] = [];
    const host = hostOn({
      ...backend,
      create: async (pages: unknown) => void asked.push(pages),
    });
    expect(host.supports("document.createNative@1")).toBe(true);
    await host.nativeDocument.create({ size: A5 });
    expect(asked).toEqual([{ size: A5, count: 1, margin: 0 }]);
    for (const pages of [
      { size: [0, 595] as const },
      { size: A5, count: 0 },
      { size: A5, margin: -1 },
    ])
      await expect(host.nativeDocument.create(pages)).rejects.toThrow("pages");
    expect(asked).toHaveLength(1);
  });

  it("is refused without a backend for it, and without the capability", async () => {
    const without = hostOn(backend);
    expect(without.supports("document.createNative@1")).toBe(false);
    await expect(without.nativeDocument.create({ size: A5 })).rejects.toThrow(
      "document.createNative@1",
    );
    const undeclared = hostOn({ ...backend, create: async () => {} }, false);
    await expect(
      undeclared.nativeDocument.create({ size: A5 }),
    ).rejects.toThrow("openNative");
  });

  it("makes the pages, lets the module fill them and starts the history there", async () => {
    const h = await createHeadlessHost({
      console: silent,
      storage: mapBacking(),
    });
    try {
      await h.newBlank(300, 300);
      await h.host.nativeDocument.create(
        { size: A5, count: 2, margin: 36 },
        async () => {
          const pages = await h.host.document.collection("pages");
          const pageId = (pages[0] as { selfId: string }).selfId;
          const made = await h.host.document.mutate({
            op: "insertFrame",
            args: { pageId, bounds: [36, 36, 200, 200] },
          });
          expect(made.applied).toBe(true);
        },
      );
      const meta = await h.host.document.meta();
      expect(meta.pageCount).toBe(2);
      const { undoLen } = await h.host.document.undoLog();
      expect(undoLen).toBe(0);
    } finally {
      h.dispose();
    }
  });
});
