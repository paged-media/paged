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

// File ▸ Export artboards… over the real engine (draw ADR 385): the boards in
// their order, each to take or leave; a file for each, or one PDF; and what
// an SVG loses, said before it is written.

import { afterEach, describe, expect, test } from "bun:test";
import { unzip } from "@paged-media/helpers";
import { covers } from "@paged-media/test-kit";

import { ExportArtboards } from "../../src/asset-export/boards-dialog";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { pagesScene } from "./support/pages-module";

const click = HTMLAnchorElement.prototype.click;
const objectUrl = URL.createObjectURL;

afterEach(() => {
  HTMLAnchorElement.prototype.click = click;
  URL.createObjectURL = objectUrl;
  unmountAll();
});

interface Written {
  name: string;
  bytes(): Promise<Uint8Array>;
}

/** What the browser is asked to download. */
function downloads(): Written[] {
  const out: Written[] = [];
  const blobs = new Map<string, Blob>();
  URL.createObjectURL = (blob: Blob | MediaSource) => {
    const url = `blob:test/${blobs.size}`;
    blobs.set(url, blob as Blob);
    return url;
  };
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href)!;
    out.push({
      name: this.download,
      bytes: async () => new Uint8Array(await blob.arrayBuffer()),
    });
  };
  return out;
}

const q = <T extends Element = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;

/** Three boards, named in the order Front, Back, Flap, each of a size of
 *  its own, `decorate` adding to them. */
async function mount(
  decorate?: (
    ids: string[],
    mutate: (m: unknown) => Promise<unknown>,
  ) => Promise<void>,
) {
  let closed = 0;
  const h = (await mountPanel(
    () => <ExportArtboards onClose={() => void (closed += 1)} />,
    {
      id: "paged.export-artboards",
      scene: pagesScene(3, async (all, mutate) => {
        const ids = all.map((p) => p.selfId);
        for (const [i, name] of ["Front", "Back", "Flap"].entries()) {
          await mutate({ op: "nameArtboard", args: { page: ids[i], name } });
          await mutate({
            op: "resizePage",
            args: { pageId: ids[i], bounds: [0, 0, 100, 200 + 100 * i] },
          });
        }
        await decorate?.(ids, mutate);
      }),
    },
  )) as PanelHarness<{ pageIds: string[] }>;
  return { h, closed: () => closed };
}

describe("Export artboards [draw.app.exportArtboards]", () => {
  test("two of three boards become two pictures, in the order of the boards, each of its board's size", async () => {
    covers("command:paged.artboard.export");
    const files = downloads();
    const { h, closed } = await mount();
    const [front, back, flap] = h.scene.pageIds;
    await h.act(() =>
      h.client.mutate({
        op: "orderArtboard",
        args: { page: flap!, after: null },
      } as never),
    );
    await h.settle();
    await h.click(q(`[data-export-board="${back}"]`));
    await h.click(q('[data-export-format="png"]'));
    await h.click(q("[data-export-run]"));
    await h.settle();
    expect(files.map((f) => f.name)).toEqual([expect.stringMatching(/\.zip$/)]);
    const pictures = await unzip(await files[0]!.bytes());
    expect(pictures.map(([name]) => name)).toEqual(["Flap.png", "Front.png"]);
    const sizeOf = (png: Uint8Array) => {
      const view = new DataView(png.buffer, png.byteOffset);
      return [view.getUint32(16), view.getUint32(20)];
    };
    expect(pictures.map(([, png]) => sizeOf(png))).toEqual([
      [400, 100],
      [200, 100],
    ]);
    expect(front).not.toBe(flap);
    expect(closed()).toBe(1);
  });

  test("a PDF holds the chosen boards, a page each", async () => {
    const files = downloads();
    const { h } = await mount();
    await h.click(q(`[data-export-board="${h.scene.pageIds[1]}"]`));
    await h.click(q('[data-export-format="pdf"]'));
    await h.click(q("[data-export-run]"));
    await h.settle();
    expect(files.map((f) => f.name)).toEqual([expect.stringMatching(/\.pdf$/)]);
    const pdf = new TextDecoder("latin1").decode(await files[0]!.bytes());
    const boxes = [...pdf.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)].map((m) =>
      m[1]!.trim().split(/\s+/).map(Number),
    );
    expect(boxes).toEqual([
      [0, 0, 200, 100],
      [0, 0, 400, 100],
    ]);
  });

  test("none chosen, or two of one name: it says why and writes nothing", async () => {
    const files = downloads();
    const { h } = await mount(async (ids, mutate) => {
      await mutate({
        op: "nameArtboard",
        args: { page: ids[1], name: "Front" },
      });
    });
    await h.click(q("[data-export-run]"));
    expect(q("[data-export-why]").textContent).toBe(
      "Front.svg would be written more than once. Give the artboards different names.",
    );
    await h.click(q("[data-export-all]"));
    for (const id of h.scene.pageIds)
      if (q<HTMLInputElement>(`[data-export-board="${id}"]`).checked)
        await h.click(q(`[data-export-board="${id}"]`));
    expect(q("[data-export-why]").textContent).toBe(
      "Select an artboard to export.",
    );
    await h.click(q("[data-export-run]"));
    await h.settle();
    expect(files).toEqual([]);
  });

  test("an SVG that does not hold everything says so first; Back writes nothing, Export anyway does", async () => {
    const files = downloads();
    const { h, closed } = await mount(async (ids, mutate) => {
      const made = (await mutate({
        op: "insertFrame",
        args: { pageId: ids[0], bounds: [10, 10, 60, 60] },
      })) as { payload: { createdId: unknown } };
      await mutate({
        op: "setElementProperty",
        args: {
          elementId: made.payload.createdId,
          path: "frameFeatherEnabled",
          value: { type: "bool", value: true },
        },
      });
    });
    for (const id of h.scene.pageIds.slice(1))
      await h.click(q(`[data-export-board="${id}"]`));
    await h.click(q("[data-export-run]"));
    await h.settle();
    expect(q("[data-export-losses]").textContent).toContain(
      "A soft edge is left out.",
    );
    expect(files).toEqual([]);
    await h.click(q("[data-export-back]"));
    expect(files).toEqual([]);
    await h.click(q("[data-export-run]"));
    await h.settle();
    await h.click(q("[data-export-anyway]"));
    expect(files.map((f) => f.name)).toEqual(["Front.svg"]);
    expect(closed()).toBe(1);
  });
});
