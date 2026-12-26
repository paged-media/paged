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

// The other two ways a PDF page arrives (publish ADR 658, amendment
// 2026-12-24), on the real engine and PDFium: the file itself in a frame
// that shows the page chosen, and the page's pixels. Each is one undo step.
// And the page picker's door, `choosePage`.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";
import { createHeadlessHost, type HeadlessHost } from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import { pdfBundle } from "../../src/activate";
import { CHOOSE_PAGE_COMMAND, contributePdfCommands } from "../../src/commands";
import { _resetPdfMapperCache } from "../../src/engine-loader";
import { flowView, importFlow } from "../../src/vectors/import-flow";
import { IMPORT_VECTORS_PANEL } from "../../src/vectors/import-panel";
import { inspectPdf } from "../../src/vectors/place";
import { sizedPdf } from "../fixtures/sized-pdf";
import { aiWithoutPdfContent } from "../fixtures/vector-pdf";

const ENGINE_ANCHOR = fileURLToPath(new URL("..", import.meta.url));
const IDML = new URL(
  "../../../../../../engine/core/crates/idml-export/tests/fixtures/indesign-20.0.1-navigation.idml",
  import.meta.url,
);
/** Three boards of three sizes. */
const BOARDS = sizedPdf([
  [100, 50],
  [200, 100],
  [80, 160],
]);

let h: HeadlessHost;

beforeEach(async () => {
  _resetPdfMapperCache();
  h = await createHeadlessHost({ resolveFrom: ENGINE_ANCHOR });
  await h.load(new Uint8Array(readFileSync(IDML)));
}, 60_000);
afterEach(() => h.dispose());

const pictures = async () =>
  (await h.host.document.collection<{ hostSelfId: string }>("links")).length;

/** A flow with the boards in it, following the document. */
async function flowWithBoards() {
  const flow = importFlow(h.host);
  const close = flow.open();
  flow.offer(
    { name: "boards.ai", bytes: BOARDS },
    await inspectPdf(h.host, BOARDS),
  );
  while (!flowView(flow.get()).destination)
    await new Promise((r) => setTimeout(r, 5));
  return { flow, close };
}

describe("a PDF page as the file or as pixels", () => {
  it("the file unchanged: a frame of the page's size shows the board chosen, in one undo step", async () => {
    const { flow, close } = await flowWithBoards();
    const before = await pictures();
    flow.setAs("file");
    flow.setPage(3);
    expect(flowView(flow.get()).dryKey).toBeNull();
    expect(await flow.place(), JSON.stringify(flow.get().notice)).toBe(true);
    expect(flow.get().answer).toEqual({ losses: [] });
    const rows = await h.host.document.collection<{ hostSelfId: string }>(
      "links",
    );
    expect(rows.length).toBe(before + 1);
    const id = rows.at(-1)!.hostSelfId;
    const item = { kind: "rectangle", id } as never;
    const [geo] = await h.host.document.elementGeometry([item]);
    const [top, left, bottom, right] = geo!.bounds;
    expect([right - left, bottom - top].map(Math.round)).toEqual([80, 160]);
    const props = await h.host.document.elementProperties(item);
    expect(
      props!.entries.find((e) => e.path === "framePdfPage")?.value,
    ).toMatchObject({ value: 3 });
    // The bytes are the file's own.
    const asset = await h.host.assets.getPlacedImage(id);
    expect(asset!.bytes).toEqual(BOARDS);
    await h.host.document.undo();
    expect(await pictures()).toBe(before);
    close();
  }, 60_000);

  it("pixels: a picture at the resolution typed, and none too large or without a resolution", async () => {
    const { flow, close } = await flowWithBoards();
    const before = await pictures();
    flow.setAs("pixels");
    flow.setPage(2);
    flow.setPpi(null);
    expect(flowView(flow.get()).blocked).toBe("blankPpi");
    expect(await flow.place()).toBe(false);
    flow.setPpi(1200);
    flow.setScale(1000);
    expect(flowView(flow.get()).blocked).toBe("tooLarge");
    flow.setScale(100);
    flow.setPpi(144);
    expect(await flow.place(), JSON.stringify(flow.get().notice)).toBe(true);
    const rows = await h.host.document.collection<{ hostSelfId: string }>(
      "links",
    );
    const asset = await h.host.assets.getPlacedImage(rows.at(-1)!.hostSelfId);
    // A PNG of 400 × 200: the board's 200 × 100 pt at 144 ppi.
    const png = new DataView(asset!.bytes.slice().buffer);
    expect(png.getUint32(0)).toBe(0x89504e47);
    expect([png.getUint32(16), png.getUint32(20)]).toEqual([400, 200]);
    await h.host.document.undo();
    expect(await pictures()).toBe(before);
    close();
  }, 60_000);
});

describe("choosePage", () => {
  it("without panels nobody can choose: it answers the page count and opens nothing", async () => {
    covers("command:media.paged.pdf.choosePage");
    h.loadBundle(pdfBundle);
    const args = { bytes: BOARDS, name: "boards.ai" };
    if (!h.host.supports("shell.openPanel@1"))
      expect(await h.host.objects.invoke(CHOOSE_PAGE_COMMAND, args)).toEqual({
        opened: false,
        pageCount: 3,
      });
    await expect(
      h.host.objects.invoke(CHOOSE_PAGE_COMMAND, {
        bytes: aiWithoutPdfContent(),
        name: "bare.ai",
      }),
    ).rejects.toThrow(/aiWithoutPdf: /);
  }, 60_000);

  it("with panels it hands the file to the picker, which starts over on its first page", async () => {
    const opened: string[] = [];
    let handler: ((c: unknown, a: unknown) => Promise<unknown>) | undefined;
    const host = new Proxy(h.host, {
      get(target, key, receiver) {
        if (key === "supports")
          return (f: string) => f === "shell.openPanel@1" || target.supports(f);
        if (key === "shell")
          return { openPanel: (id: string) => opened.push(id) };
        if (key === "contribute")
          return {
            objectModel: (m: {
              commands: { id: string; handler: typeof handler }[];
            }) => {
              handler = m.commands.find(
                (c) => c.id === CHOOSE_PAGE_COMMAND,
              )!.handler;
              return { dispose() {} };
            },
          };
        const v = Reflect.get(target, key, receiver);
        return typeof v === "function" ? v.bind(target) : v;
      },
    }) as BundleHost;
    const flow = importFlow(host);
    flow.setPage(2);
    contributePdfCommands(host, flow);
    expect(await handler!(null, { bytes: BOARDS, name: "boards.ai" })).toEqual({
      opened: true,
      pageCount: 3,
    });
    expect(opened).toEqual([IMPORT_VECTORS_PANEL]);
    expect(flow.get()).toMatchObject({
      file: { name: "boards.ai" },
      page: 1,
      answer: null,
    });
    expect(flow.get().info?.pages).toHaveLength(3);
  }, 60_000);
});
