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

// Source parts no label can reach are dropped on save (ADR 410), against the
// real host: a part the opened file carried that no label names, and a
// legacy `<frame>/source.json` of a frame the file no longer has, go; a part
// a label names, and every part written this session (undo may return to
// it), stay. With several documents open, switching is no save, and a
// document come back to keeps what its undo still reaches.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type {
  BundleHost,
  ElementId,
  WillSaveEvent,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import {
  DEFAULT_SOURCE,
  storeSource,
  type WebFrameSource,
} from "@paged-media/web-model";

import { webBundle } from "../../src";
import { autoRendererFor } from "../../src/auto-render";
import {
  DOCUMENT_VALUES_PART,
  loadWebSource,
  readDocumentValues,
  writeDocumentValues,
  writeWebSource,
} from "../../src/source-part";
import { W1_EMPTY_PAGE } from "../fixtures/corpus";
import { openBehind, openHost } from "./host";

const big = (tag: string): WebFrameSource => ({
  ...DEFAULT_SOURCE,
  html: `<p>${tag}</p>` + "<p>lorem ipsum dolor</p>".repeat(5000),
});
const enc = (s: string) => new TextEncoder().encode(s);

/** The will-save listeners, fired as the editor does: for a save, and
 *  with `switching` before another document comes on screen (the harness
 *  says nothing of which it is). */
function willSaves() {
  const listeners = new Set<(e: WillSaveEvent) => Promise<void>>();
  return {
    register(_plugin: string, listener: (e: WillSaveEvent) => Promise<void>) {
      listeners.add(listener);
      return { dispose: () => void listeners.delete(listener) };
    },
    async fire(e: WillSaveEvent): Promise<void> {
      await Promise.all([...listeners].map((l) => l(e)));
    },
  };
}

// Deleting a part needs the engine's delete door (protocol 66); an older
// engine refuses it and the parts stay (test/parts-gc.spec.ts covers the
// collector's choices on a modelled host either way).
const engineDeletes = await (async () => {
  const probe = await openHost();
  const ok = probe.protocolVersion >= 66;
  probe.dispose();
  return ok;
})();

describe("web conformance — unreachable source parts are dropped on save", () => {
  let h: HeadlessHost;
  let host: BundleHost;
  let bundle: { dispose(): void };

  const start = async (extra?: Parameters<typeof openHost>[0]) => {
    h = await openHost(extra);
    await h.load(W1_EMPTY_PAGE.bytes());
    bundle = h.loadBundle(webBundle);
    host = h.host as unknown as BundleHost;
    await autoRendererFor(host)!.idle();
  };
  beforeEach(() => start());
  afterEach(() => h?.dispose());

  async function frame(): Promise<ElementId> {
    const out = await host.document.mutate({
      op: "insertFrame",
      args: { pageId: W1_EMPTY_PAGE.pageId, bounds: [60, 60, 240, 300] },
    } as never);
    if (!out.applied || !out.createdId) throw new Error("no frame");
    return out.createdId as ElementId;
  }

  /** A new session over the document as it stands: the harness cannot save
   *  one to open it again, so the bundle starts anew. */
  async function reopened(): Promise<void> {
    bundle.dispose();
    bundle = h.loadBundle(webBundle);
    host = h.host as unknown as BundleHost; // each session has its own
    await autoRendererFor(host)!.idle();
  }

  /** Stand in for a file opened with these parts: write them outside the
   *  bundle's writer, then start a session over it. */
  async function openedWith(paths: string[]): Promise<void> {
    for (const p of paths) await host.parts.write(p, enc('{"v":1}'));
    await reopened();
  }

  it.skipIf(!engineDeletes)(
    "drops the file's orphan parts and keeps the one a label names",
    async () => {
      const live = await frame();
      expect((await writeWebSource(host, live, big("live"))).applied).toBe(
        true,
      );
      await openedWith(["sources/00000000deadbeef.json", "uGONE/source.json"]);
      const named = (await host.parts.list("sources/")).filter(
        (p) => p !== "sources/00000000deadbeef.json",
      );

      await h.willSave.fire();

      const after = await host.parts.list("");
      expect(after).not.toContain("sources/00000000deadbeef.json");
      expect(after).not.toContain("uGONE/source.json");
      for (const p of named) expect(after).toContain(p);
      expect(
        (await loadWebSource(host, live))?.html.startsWith("<p>live</p>"),
      ).toBe(true);
    },
  );

  it("keeps a part written this session that no label names any more, so undo still finds it", async () => {
    const id = await frame();
    await writeWebSource(host, id, big("one"));
    await writeWebSource(host, id, big("two"));
    await h.willSave.fire();
    await host.document.undo();
    expect((await loadWebSource(host, id))?.html.startsWith("<p>one</p>")).toBe(
      true,
    );
  });

  it("keeps a legacy part whose frame still exists", async () => {
    const id = await frame();
    const legacy = `${(id as { id: string }).id}/source.json`;
    await openedWith([legacy]);
    await h.willSave.fire();
    expect(await host.parts.list("")).toContain(legacy);
  });

  it("on an engine without the delete door, saving still succeeds and drops nothing", async () => {
    await openedWith(["sources/00000000deadbeef.json"]);
    await h.willSave.fire();
    const after = await host.parts.list("");
    if (engineDeletes)
      expect(after).not.toContain("sources/00000000deadbeef.json");
    else expect(after).toContain("sources/00000000deadbeef.json");
  });

  it.skipIf(!engineDeletes)(
    "the old document-values part stays through the migrating session and goes when a migrated file is opened",
    async () => {
      expect(host.supports("document.documentMetadata@1")).toBe(true);
      await host.parts.write(
        DOCUMENT_VALUES_PART,
        enc(JSON.stringify({ edition: "Legacy" })),
      );
      await openedWith([]);
      // The first change migrates the values into the document metadata.
      const values = await readDocumentValues(host);
      expect(
        (await writeDocumentValues(host, { ...values, year: "2026" })).applied,
      ).toBe(true);
      await h.willSave.fire();
      expect(await host.parts.list("")).toContain(DOCUMENT_VALUES_PART);
      // Undo of the migration still finds the values.
      await host.document.undo();
      expect(await readDocumentValues(host)).toEqual({ edition: "Legacy" });
      await host.document.redo();
      expect(await readDocumentValues(host)).toEqual({
        edition: "Legacy",
        year: "2026",
      });
      // A file opened already migrated: its save drops the part.
      await reopened();
      await h.willSave.fire();
      expect(await host.parts.list("")).not.toContain(DOCUMENT_VALUES_PART);
      expect(await readDocumentValues(host)).toEqual({
        edition: "Legacy",
        year: "2026",
      });
    },
  );

  it.skipIf(!engineDeletes)(
    "switching to another document is no save of the one left",
    async () => {
      const orphan = "sources/00000000deadbeef.json";
      h.dispose();
      const saves = willSaves();
      await start({ willSave: saves });
      await openedWith([orphan]);
      const a = h.documents.activeId()!;
      const b = await openBehind(h, W1_EMPTY_PAGE.bytes());
      await saves.fire({ format: "paged", switching: true });
      await h.documents.show(b);
      expect(await host.forDocument(a)!.parts.list("")).toContain(orphan);
      // Nor is the other one's save.
      await saves.fire({ format: "paged" });
      expect(await host.forDocument(a)!.parts.list("")).toContain(orphan);
      await h.documents.show(a);
      // Its own drops what the file carried for nothing.
      await saves.fire({ format: "paged" });
      expect(await host.parts.list("")).not.toContain(orphan);
    },
  );

  it("a document come back to keeps the source its undo returns to", async () => {
    // The file carries a frame whose source is in a part.
    const id = await frame();
    const stored = storeSource(big("from the file"));
    if (stored.kind !== "part") throw new Error("expected a part");
    await host.parts.write(
      `sources/${stored.ref.hash}.json`,
      enc(stored.partText),
    );
    await host.document.setMetadata(id, stored.label);
    await reopened();
    // This session gives the frame another source, so no label names the
    // part; the document is left, come back to and saved.
    await writeWebSource(host, id, big("edited"));
    await openBehind(h, W1_EMPTY_PAGE.bytes());
    await autoRendererFor(host)!.idle();
    await h.willSave.fire();
    await host.document.undo();
    expect(
      (await loadWebSource(host, id))?.html.startsWith("<p>from the file</p>"),
    ).toBe(true);
  });
});
