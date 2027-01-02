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

// `host.documents.withCopy`: work on a copy of the document on screen that is
// never shown, and leaves the one on screen as it was.

import { describe, expect, it } from "bun:test";

import type { BundleHost, PluginManifest } from "@paged-media/plugin-api";

import { createBundleHost } from "../src";
import { createFakeEditor } from "../src/fake-editor";
import { createHeadlessHost } from "../src/harness";
import { mapBacking, silentConsole as silent } from "../src/testing";

const manifest = (mayExport: boolean): PluginManifest => ({
  id: "media.paged.test",
  name: "test",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities: {
    document: { read: "broad", write: "broad" },
    documents: { export: mayExport },
  },
});

const pageIds = async (host: BundleHost) =>
  (await host.document.collection<{ selfId: string }>("pages")).map(
    (page) => page.selfId,
  );

describe("host.documents.withCopy", () => {
  it("is refused without a host that keeps copies, and without the capability", async () => {
    const hostOf = (mayExport: boolean) =>
      createBundleHost(() => createFakeEditor().editor, manifest(mayExport), {
        console: silent,
      }).host;
    const plain = hostOf(true);
    expect(plain.supports("documents.copy@1")).toBe(false);
    await expect(plain.documents.withCopy(async () => {})).rejects.toThrow(
      "documents.copy@1",
    );
    await expect(
      hostOf(false).documents.withCopy(async () => {}),
    ).rejects.toThrow("capabilities.documents.export");
  });

  it("changes the copy, exports it, and leaves the document alone", async () => {
    const h = await createHeadlessHost({
      console: silent,
      storage: mapBacking(),
    });
    try {
      await h.newBlank(300, 300);
      const host = h.host;
      expect(host.supports("documents.copy@1")).toBe(true);
      const before = await pageIds(host);
      const opened: string[] = [];
      host.document.onDidOpen((e) => opened.push(e.docId));
      let heard = 0;
      host.document.onDidChange(() => (heard += 1));
      const shown = host.document.activeId();
      let kept: BundleHost | null = null;

      const bytes = await host.documents.withCopy(async (copy) => {
        kept = copy;
        expect(await pageIds(copy)).toEqual(before);
        const made = await copy.document.mutate({
          op: "insertPage",
          args: { afterPageId: before[0]!, masterId: null },
        });
        expect(made.applied).toBe(true);
        expect(await pageIds(copy)).toHaveLength(2);
        expect(await pageIds(host)).toEqual(before);
        return copy.documents.exportPaged();
      });

      expect(await pageIds(host)).toEqual(before);
      expect(host.document.activeId()).toBe(shown);
      expect(opened).toEqual([]);
      // What the copy went through is not said of the document.
      expect(heard).toBe(0);
      expect((await host.document.undoLog()).undoLen).toBe(0);
      // The copy is gone with the work; what it was written as is not.
      expect(
        (await kept!.document.mutate({ op: "batch", args: { ops: [] } }))
          .applied,
      ).toBe(false);
      await host.nativeDocument.open(bytes);
      expect(await pageIds(host)).toHaveLength(2);
    } finally {
      await h.dispose();
    }
  });

  it("lets the copy go when the work fails", async () => {
    const h = await createHeadlessHost({
      console: silent,
      storage: mapBacking(),
    });
    try {
      await h.newBlank(300, 300);
      const list = h.documents.list();
      await expect(
        h.host.documents.withCopy(async () => {
          throw new Error("no");
        }),
      ).rejects.toThrow("no");
      expect(h.documents.list()).toEqual(list);
    } finally {
      await h.dispose();
    }
  });
});
