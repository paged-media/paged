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

// Insert (the Direct Layout brief's 08.03) over the real engine: Place
// image is ONE command whichever menu it is reached from (File and Insert),
// and Insert ▸ Links and references ▸ New index entry… works at a caret and,
// with the caret gone, stays greyed and says where to click (ADR 1218).

import { afterEach, describe, expect, test } from "bun:test";
import type { ElementId, Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import {
  buildInsertCommands,
  INSERT_MENU_ITEMS,
  PAGED_INSERT_PLACE_IMAGE,
  placeImage,
  type InsertReport,
} from "../../src/commands/insert";
import {
  buildReferenceCommands,
  REFERENCE_MENU_ITEMS,
} from "../../src/commands/reference-commands";
import { IndexPanel } from "../../src/panels/type/index-panel";
import { apply } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";
import { rows, structureIdml, STRUCTURE } from "./support/structure";

/** A 1 × 1 PNG. */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

// happy-dom decodes no pictures: the browser's decode, for a 1 × 1 PNG.
const bitmaps = globalThis as { createImageBitmap?: unknown };
const realBitmap = bitmaps.createImageBitmap;
const realClick = HTMLInputElement.prototype.click;
afterEach(() => {
  bitmaps.createImageBitmap = realBitmap;
  HTMLInputElement.prototype.click = realClick;
  unmountAll();
});

/** Every file chooser opened answers with `file`. */
function chooseEvery(file: File): void {
  bitmaps.createImageBitmap = async () => ({
    width: 1,
    height: 1,
    close() {},
  });
  HTMLInputElement.prototype.click = function (this: HTMLInputElement) {
    Object.defineProperty(this, "files", { value: [file] });
    queueMicrotask(() => this.dispatchEvent(new Event("change")));
  };
}

const PLACE_ROUTES = ["File/Place image…", "Insert/Place image…"];
const INDEX_ROW = "Insert/Links and references/New index entry…";

// The claim is the describe's: its two tests are the acceptance together.
describe("DL-08.03 — Insert: Place image from File and from Insert runs one command; New index entry… at a caret adds an entry, and with the caret gone the row says where to click", () => {
  test("Place image from File and from Insert runs one command, into the selected frame each time", async () => {
    covers(
      "command:paged.insert.placeImage",
      "menu:File/Place image…",
      "menu:Insert/Place image…",
    );
    // Two empty frames, one per route.
    const reports: string[] = [];
    const report: InsertReport = (_s, m) => void reports.push(m);
    const none = () => undefined;
    const h = await mountPanel(() => null, {
      scene: async ({ client, handle }) => {
        const frames: ElementId[] = [];
        for (const top of [72, 300]) {
          const { createdId } = await apply(client, {
            op: "insertFrame",
            args: {
              pageId: handle.pageIds[0],
              bounds: [top, 72, top + 100, 200],
            },
          } as Mutation);
          frames.push(createdId!);
        }
        return frames;
      },
      registries: (r) => {
        for (const c of buildInsertCommands({
          textFrame: none,
          rectangle: none,
          ellipse: none,
          line: none,
          table: none,
          generateImage: none,
          newPage: none,
          appendPage: none,
          deletePage: none,
          facingPages: none,
          // The app's handler (register-commands.ts).
          placeImage: (p, dropped) => placeImage(p, report, dropped),
        }))
          r.commands.register(c);
        for (const row of INSERT_MENU_ITEMS) r.menus.register(row);
      },
    });
    chooseEvery(new File([PNG], "dot.png", { type: "image/png" }));
    const menus = h.registries.menus.list();
    const ran: string[] = [];
    for (const [i, path] of PLACE_ROUTES.entries()) {
      const row = menus.find((m) => m.path === path)!;
      expect(row).toBeDefined();
      await h.select([h.scene[i]!]);
      const before = h.invoked().length;
      await h.act(() => h.registries.commands.invoke(row.command));
      await h.settle();
      ran.push(
        ...h
          .invoked()
          .slice(before)
          .map((c) => c.id),
      );
    }
    // One command, whichever menu ran it; each frame took the picture.
    expect(ran).toEqual([PAGED_INSERT_PLACE_IMAGE, PAGED_INSERT_PLACE_IMAGE]);
    expect(reports).toEqual([]);
    const geometry = await h.client.elementGeometry(h.scene);
    expect(geometry.map((g) => g.hasImage)).toEqual([true, true]);
  });

  test("New index entry… at a caret opens the Index form, whose Mark reference adds the entry; with the caret gone the row says where to click", async () => {
    covers(
      "command:paged.insert.indexEntry",
      "menu:Insert/Links and references/New index entry…",
    );
    const opened: string[] = [];
    const reports: string[] = [];
    const h = await mountPanel(IndexPanel, {
      id: "paged.index",
      document: structureIdml(),
      registries: (r) => {
        for (const c of buildReferenceCommands(
          {
            client: {
              send: (...a) => h.client.send(...a),
              mutate: (...a) => h.client.mutate(...a),
            },
            getSelection: () => h.paged.contentSelection.contentSelection,
          },
          (id) => void opened.push(id),
          (m) => void reports.push(m),
          () => {},
        ))
          r.commands.register(c);
        for (const row of REFERENCE_MENU_ITEMS) r.menus.register(row);
      },
    });
    const row = h.registries.menus.list().find((m) => m.path === INDEX_ROW)!;
    expect(row.command).toBe("paged.insert.indexEntry");
    const topics = () => rows(h.root).map((r) => r.primary);
    expect(topics()).toEqual(["Apples", "Bananas"]);

    // At a caret: the row runs and opens the Index form there.
    await h.caret(STRUCTURE.story, 3);
    expect(h.registries.commands.applicability!(row.command).state).toBe(
      "here",
    );
    await h.act(() => h.registries.commands.invoke(row.command));
    expect(opened).toEqual(["paged.index"]);
    await h.user.type(
      h.root.querySelector<HTMLInputElement>('[data-index-level="1"]')!,
      "Cherries",
    );
    const from = h.mark();
    await h.click(
      h.root.querySelector<HTMLButtonElement>(
        '[data-cockpit-action="index-mark-reference"]',
      )!,
    );
    expect(h.mutations(from).map((m) => (m as { op: string }).op)).toContain(
      "insertIndexMarker",
    );
    expect(topics()).toContain("Cherries");
    expect(reports).toEqual([]);

    // The caret gone: greyed, and the reason says where to click.
    await h.leaveText();
    expect(h.registries.commands.applicability!(row.command)).toEqual({
      state: "disabled",
      reason:
        "Click in the text where the entry belongs, or select the words to index.",
    });
    const before = opened.length;
    await h.act(() => h.registries.commands.invoke(row.command));
    expect(opened.length).toBe(before);
  });
});
