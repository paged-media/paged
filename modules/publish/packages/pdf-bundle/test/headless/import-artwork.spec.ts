/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// Import artwork (Direct Layout 13.10), headless over the real engine,
// PDFium and the mapper: the panel's two steps, the dry run that says what
// a page and box convert to and what cannot be carried exactly before
// anything is placed (`previewVectors`), then the placement on the page the
// user is on (`placeVectors`), one undo step.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { createHeadlessHost, type HeadlessHost } from "@paged-media/plugin-sdk";
import type { SceneTreeNode } from "@paged-media/plugin-api";

import { pdfBundle } from "../../src/activate";
import { _resetPdfMapperCache } from "../../src/engine-loader";
import { placeVectors, previewVectors } from "../../src/vectors/place";
import { threePagePdf } from "../fixtures/vector-pdf";

const ENGINE_ANCHOR = fileURLToPath(new URL("..", import.meta.url));
const IDML = new URL(
  "../../../../../../engine/core/crates/idml-export/tests/fixtures/indesign-20.0.1-navigation.idml",
  import.meta.url,
);

let h: HeadlessHost;

beforeEach(async () => {
  _resetPdfMapperCache();
  h = await createHeadlessHost({ resolveFrom: ENGINE_ANCHOR });
  h.loadBundle(pdfBundle);
  await h.load(new Uint8Array(readFileSync(IDML)));
}, 60_000);

afterEach(() => h.dispose());

const pages = async () =>
  (await h.host.document.collection<{ selfId: string }>("pages")).map(
    (p) => p.selfId,
  );

/** Every node of the scene tree, depth first. */
function nodes(tree: readonly SceneTreeNode[]): SceneTreeNode[] {
  const out: SceneTreeNode[] = [];
  const walk = (n: SceneTreeNode) => {
    out.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  for (const n of tree) walk(n);
  return out;
}

describe("Import artwork (Direct Layout 13.10)", () => {
  it("DL-13.10 — the third page of a PDF, its trim box, previewed with its exception and then imported as paths on page 7 of a 96-page publication: the editor stays on page 7 and one undo removes the imported group", async () => {
    // A 96-page publication.
    const have = (await pages()).length;
    const added = await h.host.document.mutate({
      op: "batch",
      args: {
        ops: Array.from({ length: 96 - have }, () => ({
          op: "insertPage",
          args: { afterPageId: null, masterId: null },
        })),
      },
    } as never);
    expect(added.applied, JSON.stringify(added)).toBe(true);
    const ids = await pages();
    expect(ids.length).toBe(96);
    const page7 = ids[6]!;
    const activeBefore = (await h.host.document.meta()).activePage;
    const bytes = threePagePdf();
    const args = {
      bytes,
      name: "Fold diagrams.pdf",
      page: 3,
      pageBox: "trim" as const,
      pageId: page7,
    };

    // Before insertion: what page 3 converts to, and what it cannot carry.
    const before = nodes(await h.host.document.tree()).length;
    const preview = await previewVectors(h.host, args);
    expect(preview.pageCount).toBe(3);
    expect(preview.counts.paths).toBe(3);
    expect(preview.losses.map((l) => l.code)).toContain("stroke.hairline");
    expect(preview.destination.pageId).toBe(page7);
    expect(preview.destination.name).toBe("7");
    // The dry run placed nothing.
    expect(nodes(await h.host.document.tree()).length).toBe(before);

    // Import: page 3's paths on page 7, as one group.
    const out = await placeVectors(h.host, args);
    expect(out.placed).toBe(true);
    expect(out.counts).toEqual(preview.counts);
    expect(out.losses.map((l) => l.code)).toEqual(
      preview.losses.map((l) => l.code),
    );
    expect(out.root?.kind).toBe("group");
    const tree = await h.host.document.tree();
    expect(nodes(tree).some((n) => n.id?.id === out.root!.id)).toBe(true);
    // On page 7, the trim box (280 pt square) centred there, and the
    // editor is where it was.
    const [placed] = await h.host.document.elementGeometry([out.root!]);
    expect(placed?.pageId).toBe(page7);
    expect((await h.host.document.meta()).activePage).toBe(activeBefore);
    expect((await pages()).length).toBe(96);

    // One undo removes the imported group and nothing else.
    await h.host.document.undo();
    expect(nodes(await h.host.document.tree()).length).toBe(before);
    expect(
      nodes(await h.host.document.tree()).some(
        (n) => n.id?.id === out.root!.id,
      ),
    ).toBe(false);
    expect((await pages()).length).toBe(96);
  });
});
