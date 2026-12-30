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

// Two decks open at the same time (extensions ADR 1117), on the real engine
// and the real slide wasm. The second is a copy of the first, so every id is
// the same in both: work begun in the one left must not land in, or be read
// from, the one shown since.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "bun:test";
import { waitFor } from "@paged-media/test-kit";

import type {
  BundleHost,
  ElementId,
  ExporterContribution,
  MutationInput,
  SceneTreeNode,
} from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  fakeWorkbookEditor,
  type HeadlessHost,
} from "@paged-media/plugin-sdk";

import { ChartEditing } from "../../src/charts";
import { readIndex } from "../../src/charts-model";
import { CMD, DECK_CONTEXT } from "../../src/commands";
import slideBundle from "../../src/index";
import {
  IMPORT_PPTX_COMMAND,
  LABEL_KEY,
  NEW_SLIDE_COMMAND,
} from "../../src/object-model";
import { hasOldLabels } from "../../src/preset-migration";
import { readSlides } from "../../src/slides-model";

const ENGINE_ANCHOR = fileURLToPath(new URL("..", import.meta.url));

const hosts: HeadlessHost[] = [];
afterEach(() => {
  for (const h of hosts.splice(0)) h.dispose();
});

/** The fixture deck and, beside it, a copy of it; the deck is on screen. */
async function twoDecks(name: string) {
  let page: string | null = null;
  const h = await createHeadlessHost({
    resolveFrom: ENGINE_ANCHOR,
    console: { debug() {}, info() {}, warn() {}, error() {} },
    pages: {
      goToPage(id) {
        page = id;
        return true;
      },
      activePage: () => page,
      onDidChangeActivePage: () => () => {},
    },
  });
  hosts.push(h);
  const editor = fakeWorkbookEditor("test.workbooks/editor");
  h.workbookEditors.register("test.workbooks", editor);
  let host!: BundleHost;
  h.loadBundle({
    manifest: slideBundle.manifest,
    activate(x) {
      host = x;
      return slideBundle.activate(x);
    },
  });
  await h.objects.invoke(IMPORT_PPTX_COMMAND, {
    bytes: new Uint8Array(
      readFileSync(
        new URL(
          `../../../../slide-conformance/fixtures/${name}.pptx`,
          import.meta.url,
        ),
      ),
    ),
    name: `${name}.pptx`,
  });
  const a = host.document.activeId()!;
  const copy = await host.documents.exportPaged();
  const b = await h.documents.openBeside(copy);
  await h.documents.show(a);
  return { h, host, a, b, editor };
}

const pageCount = async (host: BundleHost) =>
  (await host.document.collection("pages")).length;

describe("two open decks", () => {
  it("a chart's commit goes into the deck it was edited in", async () => {
    const { h, host, a, b, editor } = await twoDecks("charts");
    const part = "ppt/charts/chart1.xml";
    const { workbook } = (await readIndex(host))!.charts[part]!;
    const editing = new ChartEditing(host);
    await editing.refresh();
    expect(await editing.open(part)).toBe(true);
    const other = (await readIndex(host))!.charts["ppt/charts/chart3.xml"]!;
    const edited = Buffer.from((await host.parts.read(other.workbook))!);
    editor.sessions[0]!.edit(new Uint8Array(edited));
    // Esc, and the next document's tab before the chart is written.
    const writing = editing.commit();
    await h.documents.show(b);
    expect(await writing).toBe(1);

    const inA = host.forDocument!(a)!;
    expect((await readIndex(inA))!.charts[part]!.edited).toBe(true);
    expect(edited.equals((await inA.parts.read(workbook))!)).toBe(true);
    expect((await readIndex(host))!.charts[part]!.edited).toBe(false);
    expect(edited.equals((await host.parts.read(workbook))!)).toBe(false);
    editing.dispose();
  }, 180_000);

  it("a new or deleted slide asked for just before a switch goes to its own deck", async () => {
    const { h, host, a, b } = await twoDecks("placeholders");
    const before = await pageCount(host);
    const asked = Promise.resolve(h.objects.invoke(NEW_SLIDE_COMMAND, {}));
    await h.documents.show(b);
    await asked;
    expect(await pageCount(host)).toBe(before);
    expect(await pageCount(host.forDocument!(a)!)).toBe(before + 1);

    // The palette's delete reads the page order before it deletes.
    await h.documents.show(a);
    const deck = (
      await host.document.collection<{ selfId: string }>("pages")
    )[0]!;
    await h.host.viewport.goToPage(deck.selfId);
    const del = h.contributions.find(
      (c) => c.kind === "command" && c.id === CMD.deleteSlide,
    )!.value as unknown as {
      when(): boolean;
      handler(x: null): Promise<void>;
    };
    await h.documents.show(b);
    await h.documents.show(a);
    await waitFor(() => expect(del.when()).toBe(true));
    const deleting = del.handler(null);
    await h.documents.show(b);
    await deleting;
    expect(await pageCount(host)).toBe(before);
    expect(await pageCount(host.forDocument!(a)!)).toBe(before);
  }, 120_000);

  it("an export begun before a switch is the deck it was asked for", async () => {
    const { h, host, a, b } = await twoDecks("placeholders");
    const exporter = h.exportersContributed()[0] as ExporterContribution;
    const exported = async () => Buffer.from((await exporter.export())!.bytes);
    await h.documents.show(b);
    const copy = await exported();
    await h.documents.show(a);
    const { pageId } = (await readSlides(host))!.at(-1)!;
    await host.document.mutate({
      op: "deleteSlides",
      args: { slides: [pageId] },
    });
    const own = await exported();
    expect(own.equals(copy)).toBe(false);
    const asked = exported();
    await h.documents.show(b);
    expect((await asked).equals(own)).toBe(true);
  }, 120_000);

  it("says the deck context of the document on screen, none for another kind", async () => {
    const { h, host, b } = await twoDecks("placeholders");
    await waitFor(() => expect(h.documentContext()?.type).toBe(DECK_CONTEXT));
    // In the place of the one on screen.
    await h.newBlank(612, 792);
    const blank = host.document.activeId()!;
    await waitFor(() => expect(h.documentContext()).toBeNull());
    await h.documents.show(b);
    await waitFor(() => expect(h.documentContext()?.type).toBe(DECK_CONTEXT));
    await h.documents.show(blank);
    await waitFor(() => expect(h.documentContext()).toBeNull());
  }, 120_000);

  it("the earlier preset labels are not lifted again when the user comes back", async () => {
    const { h, host, a, b } = await twoDecks("connectors");
    // As after the user's Undo of the lift: an earlier label is there.
    const labelled = (nodes: readonly SceneTreeNode[]): ElementId | null => {
      for (const n of nodes) {
        if (
          n.id?.kind === "polygon" &&
          n.pluginMetadata?.some((m) => m.key === LABEL_KEY)
        )
          return n.id;
        const inside = labelled(n.children ?? []);
        if (inside) return inside;
      }
      return null;
    };
    const id = labelled(await host.document.tree())!;
    const value = JSON.stringify({
      v: 1,
      data: {
        shape: "ppt/slides/slide1.xml#6",
        preset: { prst: "rect", adj: [] },
        box: [10, 10],
      },
    });
    const out = await host.document.mutate({
      op: "setPluginMetadata",
      args: { elementId: id, key: LABEL_KEY, value },
    } as MutationInput);
    expect(out.applied).toBe(true);
    expect(await hasOldLabels(host)).toBe(true);
    await h.documents.show(b);
    await h.documents.show(a);
    await new Promise((r) => setTimeout(r, 500));
    expect(await hasOldLabels(host)).toBe(true);
  }, 120_000);
});
