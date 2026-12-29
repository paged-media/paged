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

// Links (paged.links): the placed-image links with their page, status (a
// dot, a "missing" badge) and resolution; Relink… and Locate for a picked
// placement (engine ADR 1308). The Links browser's views, its relink review
// and its one-step undo: links-browser.dom.test.tsx.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { createBindingProviderRegistry } from "@paged-media/plugin-sdk";
import { settleTimers } from "./support/styles";

import { LinksPanel } from "../../src/panels/structure/links-panel";
import { mountPanel, unmountAll } from "./harness";
import {
  rows,
  seamButtons,
  structureIdml,
  STRUCTURE,
} from "./support/structure";

afterEach(unmountAll);

const mount = (document: "none" | "blank" | Uint8Array = structureIdml()) =>
  mountPanel(LinksPanel, { id: "paged.links", document });

describe("Links panel: states", () => {
  test("no document: the empty state, and no button that waits on the engine", async () => {
    covers("panel:paged.links");
    const h = await mount("none");
    expect(h.root.querySelector("[data-empty-links]")?.textContent).toBe(
      "No image links in this document. Pictures placed in it are listed here with their files.",
    );
    expect(seamButtons(h.root)).toEqual([]);
  });

  test("a missing link: the file name, its page, its state, the missing badge", async () => {
    covers("panel:paged.links");
    const h = await mount();
    expect(rows(h.root)).toEqual([
      {
        key: STRUCTURE.imageFrame.id,
        primary: "photo.jpg",
        // The fixture names its pages by their ids. Nothing measured the
        // picture: its file is missing and carries no resolution.
        secondary: "p. sp1 · File missing",
        badge: "missing",
        selected: false,
      },
    ]);
  });

  test("one search box, the browser's: file or page", async () => {
    covers("panel:paged.links");
    const h = await mount();
    expect(h.root.querySelector("[data-list-search]")).toBeNull();
    expect(
      h.root.querySelector<HTMLInputElement>("[data-links-search]")
        ?.placeholder,
    ).toBe("Search file or page");
  });

  test("follows the model: a frame given an image is listed", async () => {
    covers("panel:paged.links");
    const h = await mount();
    const placed = await h.mutate({
      op: "insertFrame",
      args: { pageId: STRUCTURE.page2, bounds: [72, 72, 200, 200] },
    } as never);
    const frame = (placed as { payload: { createdId: { id: string } } }).payload
      .createdId;
    await h.mutate({
      op: "placeImage",
      args: { elementId: frame.id, uri: "file:///nowhere/second.png" },
    } as never);
    expect(rows(h.root).map((r) => r.primary)).toEqual([
      "photo.jpg",
      "second.png",
    ]);
  });

  test("an EPS whose bytes are there is not drawn, not missing (engine ADR 207)", async () => {
    covers("panel:paged.links");
    const h = await mount();
    const placed = await h.mutate({
      op: "insertFrame",
      args: { pageId: STRUCTURE.page2, bounds: [72, 72, 200, 200] },
    } as never);
    const frame = (placed as { payload: { createdId: { id: string } } }).payload
      .createdId;
    await h.mutate({
      op: "placeImage",
      args: { elementId: frame.id, uri: "file:///assets/legacy.eps" },
    } as never);
    // A program the PostScript interpreter stops on (an undefined
    // operator), and no preview: an EPS it runs to its end draws from its
    // PostScript, embedded as linked (engine ADR 1330).
    const eps = new TextEncoder().encode(
      "%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 72 72\npagednosuchop\n%%EOF\n",
    );
    await h.mutate({
      op: "replaceImageBytes",
      args: { elementId: frame.id, bytes: Array.from(eps) },
    } as never);
    expect(
      rows(h.root).map((r) => ({ primary: r.primary, badge: r.badge })),
    ).toEqual([
      { primary: "photo.jpg", badge: "missing" },
      { primary: "legacy.eps", badge: "not drawn" },
    ]);
  });
});

/** A 2 × 2 RGBA PNG (solid green). */
const PNG_2X2 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x72, 0xb6, 0x0d, 0x24, 0x00, 0x00, 0x00, 0x11, 0x49, 0x44,
  0x41, 0x54, 0x78, 0xda, 0x63, 0x50, 0x3a, 0x1a, 0xf7, 0x1f, 0x84, 0x19, 0x60,
  0x0c, 0x00, 0x4d, 0x42, 0x09, 0x11, 0x4f, 0x30, 0xb7, 0xb3, 0x00, 0x00, 0x00,
  0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

// UX audit F-43, engine ADR 1313 — a picture placed from bytes, with no
// file behind it, is a link too: counted, named, embedded. Its resolution
// is worked out (engine ADR 1397): 2 × 2 pixels in a 128 pt frame are low
// resolution, the badge that outranks "embedded".
describe("Links panel: an embedded picture", () => {
  test("a frame given a picture's bytes is listed as an embedded picture", async () => {
    covers("panel:paged.links");
    const h = await mount();
    const placed = await h.mutate({
      op: "insertFrame",
      args: { pageId: STRUCTURE.page2, bounds: [72, 72, 200, 200] },
    } as never);
    const frame = (placed as { payload: { createdId: { id: string } } }).payload
      .createdId;
    await h.mutate({
      op: "replaceImageBytes",
      args: { elementId: frame.id, bytes: Array.from(PNG_2X2) },
    } as never);
    expect(
      rows(h.root).map((r) => ({ primary: r.primary, badge: r.badge })),
    ).toEqual([
      { primary: "photo.jpg", badge: "missing" },
      { primary: "Embedded picture", badge: "lo-res" },
    ]);
  });
});

describe("Links panel: controls", () => {
  test("Locate and Relink… wait for a picked placement and send nothing before", async () => {
    covers("panel:paged.links");
    const h = await mount();
    const from = h.mark();
    for (const action of ["locate", "relink-document"]) {
      const b = h.root.querySelector<HTMLButtonElement>(
        `[data-link-action="${action}"]`,
      )!;
      expect(b.disabled).toBe(true);
      await h.click(b);
    }
    expect(h.mutations(from)).toEqual([]);
  });
});

// Engine ADR 1308 — a document link is relinked: Relink… waits for a picked
// row, and the relink the button sends (`relinkImage`, a picked file's name
// and bytes) gives the row its new name and draws.
describe("Links panel: relink", () => {
  // A 1 × 1 PNG.
  const PNG = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    ),
    (c) => c.charCodeAt(0),
  );
  test("Relink… waits for a picked link; a relink renames the row and it draws", async () => {
    covers("panel:paged.links");
    const h = await mount();
    const button = () =>
      h.root.querySelector<HTMLButtonElement>(
        '[data-link-action="relink-document"]',
      )!;
    expect(button().disabled).toBe(true);
    await h.click(
      h.root.querySelector(`[data-list-row="${STRUCTURE.imageFrame.id}"]`)!,
    );
    expect(button().disabled).toBe(false);
    const reply = await h.mutate({
      op: "relinkImage",
      args: {
        elementId: STRUCTURE.imageFrame.id,
        uri: "file:///photo-v2.png",
        bytes: Array.from(PNG),
      },
    } as never);
    expect((reply as { kind: string }).kind).toBe("mutationApplied");
    await h.settle();
    expect(rows(h.root)).toEqual([
      {
        key: STRUCTURE.imageFrame.id,
        primary: "photo-v2.png",
        // The picked file's bytes live in the document now (engine ADR
        // 1313); one pixel at a point is 72 ppi, below the export check's
        // 150.
        secondary: "p. sp1 · Embedded · 72 ppi",
        badge: "lo-res",
        selected: true,
      },
    ]);
  });
});

// Image ADR 482 — a bundle whose content links files (paged.image's smart
// objects) serves `links` rows while its edit context is active; the row
// names the commands the panel's Relink / Update / Embed run.
describe("Links panel: rows a binding provider serves", () => {
  const PLUGIN = "media.paged.image";
  const RELINK = "media.paged.image.command.smartRelink";
  const EMBED = "media.paged.image.command.smartEmbed";
  const owner = () => {
    const registry = createBindingProviderRegistry();
    registry.register({
      plugin: PLUGIN,
      contextType: "rasterImage",
      provider: {
        provides: { collections: ["links"] },
        readCollection: () => ({
          kind: "rows",
          rows: [
            {
              hostSelfId: "smart:7",
              hostKind: "smartObject",
              uri: "/art/logo.psb",
              status: "ok",
              actions: { relink: RELINK, embed: EMBED },
            },
          ],
        }),
      },
    });
    registry.setContextActive(PLUGIN, "rasterImage", null, true);
    return registry;
  };

  test("lists the smart object's file after the document's links; a selected row's actions run the row's commands", async () => {
    covers("panel:paged.links");
    const h = await mountPanel(LinksPanel, {
      id: "paged.links",
      document: structureIdml(),
      bindingProviders: owner(),
    });
    const relinks = h.spyCommand(RELINK);
    const embeds = h.spyCommand(EMBED);
    await settleTimers(h);
    const keys = rows(h.root).map((r) => r.key);
    expect(keys).toEqual([STRUCTURE.imageFrame.id, "smart:7"]);
    expect(h.root.querySelector("[data-provided-link-actions]")).toBeNull();
    const row = h.root.querySelector<HTMLElement>('[data-list-row="smart:7"]')!;
    await h.act(() => row.click());
    const button = (a: string) =>
      h.root.querySelector<HTMLButtonElement>(`[data-link-action="${a}"]`)!;
    expect(button("update").disabled).toBe(true);
    await h.act(() => button("relink").click());
    await h.act(() => button("embed").click());
    expect(relinks).toEqual([{ link: "smart:7" }]);
    expect(embeds).toEqual([{ link: "smart:7" }]);
  });
});
