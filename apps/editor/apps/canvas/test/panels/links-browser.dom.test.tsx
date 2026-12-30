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

// The Links browser (Direct Layout 15.05) over the real engine: one file
// placed twice — full page on page 7, small in the contents on page 2.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { LinkSummary, PageSummary } from "@paged-media/client";
import { operationFeedbackOf } from "@paged-media/shell";

import type { PickedFile } from "../../src/document/shell-file-picker";
import { relinkPlacements } from "../../src/panels/structure/links/relink-placements";
import { LinksBrowser } from "../../src/panels/structure/links-panel";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { rows } from "./support/structure";

afterEach(unmountAll);

/** A 2 × 2 RGBA PNG (solid green). */
const PNG_2X2 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x72, 0xb6, 0x0d, 0x24, 0x00, 0x00, 0x00, 0x11, 0x49, 0x44,
  0x41, 0x54, 0x78, 0xda, 0x63, 0x50, 0x3a, 0x1a, 0xf7, 0x1f, 0x84, 0x19, 0x60,
  0x0c, 0x00, 0x4d, 0x42, 0x09, 0x11, 0x4f, 0x30, 0xb7, 0xb3, 0x00, 0x00, 0x00,
  0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

/** A 1 × 1 PNG: a relink to it keeps the picture's size on the page, so
 *  its crop (the pixels-to-frame transform) changes. */
const PNG_1X1 = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

const ORIGINAL = "file:///art/paper-fold.png";

/** The full-page placement's crop: its 2 × 2 pixels at 450 pt each,
 *  panned left and up. */
const CROP = [450, 0, 0, 450, -144, -54];

interface Scene {
  h: PanelHarness<unknown>;
  /** The full-page placement on page 7. */
  full: string;
  /** The contents placement on page 2. */
  contents: string;
  /** What the picker hands the panel, in order; each call takes one. */
  picks: (PickedFile | null)[];
}

function created(reply: unknown): string {
  return (reply as { payload: { createdId: { id: string } } }).payload.createdId
    .id;
}

async function scene(): Promise<Scene> {
  const picks: (PickedFile | null)[] = [];
  function Injected() {
    return <LinksBrowser pickFile={async () => picks.shift() ?? null} />;
  }
  const h = await mountPanel(Injected, { id: "paged.links" });
  const client = h.paged.client;
  for (let i = 0; i < 6; i++) {
    const pages = (await client.collection("pages")) as PageSummary[];
    await h.mutate({
      op: "insertPage",
      args: { afterPageId: pages[pages.length - 1]!.selfId, masterId: null },
    } as never);
  }
  const pages = (await client.collection("pages")) as PageSummary[];
  expect(pages.length).toBe(7);
  const [w, hgt] = pages[6]!.sizePt;
  const full = created(
    await h.mutate({
      op: "insertFrame",
      args: { pageId: pages[6]!.selfId, bounds: [0, 0, hgt, w] },
    } as never),
  );
  const contents = created(
    await h.mutate({
      op: "insertFrame",
      args: { pageId: pages[1]!.selfId, bounds: [96, 72, 168, 144] },
    } as never),
  );
  for (const id of [full, contents])
    await h.mutate({
      op: "relinkImage",
      args: { elementId: id, uri: ORIGINAL, bytes: Array.from(PNG_2X2) },
    } as never);
  // The full-page placement is cropped: a 300 × cover, panned.
  await h.mutate({
    op: "setElementProperty",
    args: {
      elementId: { kind: "rectangle", id: full },
      path: "imageContentTransform",
      value: { type: "transform", value: CROP },
    },
  } as never);
  await h.settle();
  return { h, full, contents, picks };
}

async function linkOf(h: PanelHarness<unknown>, id: string) {
  const links = (await h.paged.client.collection("links")) as LinkSummary[];
  const l = links.find((x) => x.hostSelfId === id)!;
  return { uri: l.uri, imageTransform: l.imageTransform ?? null };
}

/** Wait until `ready` holds. By the clock, not by a count of settles: the
 *  review is loaded on the first click, which the engine being quiet says
 *  nothing about. */
async function until(h: PanelHarness<unknown>, ready: () => boolean) {
  const end = performance.now() + 10_000;
  while (!ready() && performance.now() < end) await h.settle();
  expect(ready()).toBe(true);
}

const q = <T extends Element = HTMLElement>(
  h: PanelHarness<unknown>,
  s: string,
) => h.root.querySelector<T>(s);

const NEW: PickedFile = {
  name: "paper-fold-v2.png",
  bytes: PNG_1X1,
  mimeType: "image/png",
};

const click = async (h: PanelHarness<unknown>, selector: string) => {
  const el = q(h, selector);
  expect(el).not.toBeNull();
  await h.click(el!);
};

describe("Links browser: placements are not files", () => {
  test("DL-15.05 — relinking the full-page placement leaves the contents placement on the original file; one undo restores the link and the crop", async () => {
    covers("panel:paged.links");
    const { h, full, contents, picks } = await scene();
    const before = await linkOf(h, full);
    expect(before).toEqual({ uri: ORIGINAL, imageTransform: CROP });

    // Two placements of one file, each on its own page.
    expect(
      rows(h.root).map((r) => [r.key, r.primary, r.secondary?.split(" · ")[0]]),
    ).toEqual([
      [contents, "paper-fold.png", "p. 2"],
      [full, "paper-fold.png", "p. 7"],
    ]);

    // The full-page placement: "Relink both placements" is offered, off.
    await click(h, `[data-list-row="${full}"]`);
    const both = q<HTMLInputElement>(h, "[data-link-relink-all] input");
    expect(both?.checked).toBe(false);
    expect(q(h, "[data-link-relink-all]")?.textContent).toContain(
      "Relink both placements",
    );

    // Relink… picks a file and draws page 7 with it before writing.
    picks.push(NEW);
    const from = h.mark();
    await click(h, '[data-link-action="relink-document"]');
    await until(h, () => q(h, "[data-link-review]") !== null);
    expect(q(h, "[data-link-review-scope]")?.textContent).toBe(
      "Only this placement changes.",
    );
    await until(h, () => q(h, "[data-link-preview-pending]") === null);
    // The engine drew page 7 from a copy with the new picture in place.
    expect(
      q<HTMLImageElement>(h, "[data-link-preview]")?.getAttribute("src"),
    ).toStartWith("data:image/png;base64,iVBORw0KGgo");
    // The preview wrote nothing.
    expect(h.mutations(from)).toEqual([]);
    expect(await linkOf(h, full)).toEqual(before);

    await click(h, "[data-link-review-apply]");
    await until(h, () => q(h, "[data-link-review]") === null);
    await h.settle();

    const after = await linkOf(h, full);
    expect(after.uri).toBe("file:///paper-fold-v2.png");
    // The new picture keeps the size the old one had: the crop changed.
    expect(after.imageTransform).not.toEqual(CROP);
    // The other placement still points to the original file.
    expect((await linkOf(h, contents)).uri).toBe(ORIGINAL);
    expect(rows(h.root).map((r) => [r.key, r.primary])).toEqual([
      [contents, "paper-fold.png"],
      [full, "paper-fold-v2.png"],
    ]);

    // One undo: the previous link and crop are back on page 7.
    await h.act(() => h.paged.client.undo());
    await h.settle();
    expect(await linkOf(h, full)).toEqual(before);
    expect((await linkOf(h, contents)).uri).toBe(ORIGINAL);
  });

  test("Relink both placements relinks every placement of the file as one undo step", async () => {
    covers("panel:paged.links");
    const { h, full, contents, picks } = await scene();
    await click(h, `[data-list-row="${full}"]`);
    await click(h, "[data-link-relink-all] input");
    expect(
      q<HTMLInputElement>(h, "[data-link-relink-all] input")?.checked,
    ).toBe(true);
    picks.push(NEW);
    await click(h, '[data-link-action="relink-document"]');
    await until(h, () => q(h, "[data-link-review]") !== null);
    expect(q(h, "[data-link-review-scope]")?.textContent).toBe(
      "These 2 placements change.",
    );
    await until(h, () => q(h, "[data-link-preview-pending]") === null);
    await click(h, "[data-link-review-apply]");
    await until(h, () => q(h, "[data-link-review]") === null);
    await h.settle();
    expect((await linkOf(h, full)).uri).toBe("file:///paper-fold-v2.png");
    expect((await linkOf(h, contents)).uri).toBe("file:///paper-fold-v2.png");
    await h.act(() => h.paged.client.undo());
    await h.settle();
    expect(await linkOf(h, full)).toEqual({
      uri: ORIGINAL,
      imageTransform: CROP,
    });
    expect((await linkOf(h, contents)).uri).toBe(ORIGINAL);
  });

  // An amend renumbers the step it joins: the third placement named the
  // step by its first number, was refused, and all three were taken back.
  test("a file placed three times is relinked in all three as one undo step", async () => {
    covers("panel:paged.links");
    const { h, full, contents } = await scene();
    const pages = (await h.client.collection("pages")) as PageSummary[];
    const third = created(
      await h.mutate({
        op: "insertFrame",
        args: { pageId: pages[2]!.selfId, bounds: [96, 72, 168, 144] },
      } as never),
    );
    await h.mutate({
      op: "relinkImage",
      args: { elementId: third, uri: ORIGINAL, bytes: Array.from(PNG_2X2) },
    } as never);
    const ids = [full, contents, third];
    const before = (await h.client.undoLog()).undoLen;
    expect(await relinkPlacements(h.client, ids, NEW)).toBeNull();
    for (const id of ids)
      expect((await linkOf(h, id)).uri).toBe("file:///paper-fold-v2.png");
    expect((await h.client.undoLog()).undoLen).toBe(before + 1);
    await h.client.undo();
    for (const id of ids) expect((await linkOf(h, id)).uri).toBe(ORIGINAL);
  });

  test("Cancel writes nothing; a cancelled pick opens no review", async () => {
    covers("panel:paged.links");
    const { h, full, picks } = await scene();
    await click(h, `[data-list-row="${full}"]`);
    const from = h.mark();
    picks.push(null);
    await click(h, '[data-link-action="relink-document"]');
    await h.settle();
    expect(q(h, "[data-link-review]")).toBeNull();
    picks.push(NEW);
    await click(h, '[data-link-action="relink-document"]');
    await until(h, () => q(h, "[data-link-review]") !== null);
    await click(h, "[data-link-review-cancel]");
    expect(q(h, "[data-link-review]")).toBeNull();
    expect(h.mutations(from)).toEqual([]);
    expect((await linkOf(h, full)).uri).toBe(ORIGINAL);
  });

  test("a refused write leaves the original link and says why", async () => {
    covers("panel:paged.links");
    const { h, full, contents, picks } = await scene();
    await click(h, `[data-list-row="${contents}"]`);
    await click(h, "[data-link-relink-all] input");
    picks.push(NEW);
    await click(h, '[data-link-action="relink-document"]');
    await until(h, () => q(h, "[data-link-preview]") !== null);
    // The full-page frame goes while the review is open: the relink of
    // the contents placement applies, the second is refused, and the step
    // is taken back whole.
    await h.mutate({
      op: "deleteFrame",
      args: { frameId: full },
    } as never);
    await click(h, "[data-link-review-apply]");
    await until(h, () => q(h, "[data-link-review]") === null);
    await h.settle();
    expect((await linkOf(h, contents)).uri).toBe(ORIGINAL);
    const log = operationFeedbackOf(h.scope).snapshot().log;
    expect(log[log.length - 1]).toMatchObject({
      action: "relink paper-fold-v2.png",
      outcome: "blocked",
      document: "unchanged",
      source: "paged.links",
    });
    expect(log[log.length - 1]!.reason).toBe(
      "The frame is no longer in the document.",
    );
    // The half that applied is gone for good: Redo does not offer it.
    const steps = await h.client.undoLog();
    expect(steps.redoLen).toBe(0);
    // Only the deletion is left to undo: it brings the frame back with
    // its original link and crop.
    await h.act(() => h.client.undo());
    await h.settle();
    expect(await linkOf(h, full)).toEqual({
      uri: ORIGINAL,
      imageTransform: CROP,
    });
  });
});

describe("Links browser: views", () => {
  test("Files lists the file once with its placements; Issues lists what falls below the target", async () => {
    covers("panel:paged.links");
    const { h, full, contents } = await scene();
    expect(q(h, "[data-links-target]")?.textContent).toBe(
      "Export check 150 ppi",
    );
    await click(h, '[data-links-tab="files"]');
    expect(rows(h.root).map((r) => [r.key, r.primary, r.secondary])).toEqual([
      [`file:${ORIGINAL}`, "paper-fold.png", "2 placements"],
      [contents, "p. 2", "Embedded · 2 ppi"],
      [full, "p. 7", "Embedded · 0.2 ppi"],
    ]);
    // Both fall below 150 ppi: 2 pixels across an inch (the contents
    // placement, its resolution worked out, engine ADR 1397) and the
    // cropped full page.
    await click(h, '[data-links-tab="issues"]');
    expect(rows(h.root).map((r) => [r.key, r.badge])).toEqual([
      [contents, "lo-res"],
      [full, "lo-res"],
    ]);
  });

  test("the search finds a placement by its page", async () => {
    covers("panel:paged.links");
    const { h, full } = await scene();
    const search = q<HTMLInputElement>(h, "[data-links-search]")!;
    expect(search.placeholder).toBe("Search file or page");
    await h.typeInto(search, "7");
    expect(rows(h.root).map((r) => r.key)).toEqual([full]);
  });

  test("Locate selects the placement's frame", async () => {
    covers("panel:paged.links");
    const { h, full } = await scene();
    await click(h, `[data-list-row="${full}"]`);
    await click(h, '[data-link-action="locate"]');
    await until(h, () => h.paged.selection.elementSelection.length === 1);
    expect(h.paged.selection.elementSelection[0]).toEqual({
      kind: "rectangle",
      id: full,
    });
  });
});
