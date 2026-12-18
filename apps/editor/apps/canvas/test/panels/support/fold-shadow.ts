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

// An eight-page document for the Fill and stroke picker's gradient and
// harmony tests (Direct Layout 19.05, 19.06, 19.07), built through the
// engine's own mutations:
//
//   swatches  Vermilion (process CMYK), Signal red (RGB #E43420)
//   gradient  Fold shadow: Black at 0, Vermilion at 40, Paper at 100
//   pages     eight; a rectangle filled with Fold shadow on pages 1, 3, 5
//             and 7, each with its own placement: angle 0, 30, 60 and 90
//             degrees, length 100, 120, 140 and 160 pt, and a start of its
//             own
//   text      a headline text frame on page 1 whose text is Signal red

import type { ElementId, Mutation } from "@paged-media/client";

import { apply, textScene, type SceneBuilder } from "../fixtures";

export interface FoldUse {
  /** 1-based page number. */
  page: number;
  frame: ElementId;
  address: string;
  angle: number;
  length: number;
  start: [number, number];
}

export interface FoldScene {
  pageIds: string[];
  gradient: string;
  vermilion: string;
  signalRed: string;
  /** The uses of Fold shadow, by page: 1, 3, 5, 7. */
  uses: FoldUse[];
  headlineStory: string;
  headlineFrame: ElementId;
  /** "Hello world", the headline's text. */
  headlineEnd: number;
}

const set = (address: string, path: string, value: unknown) =>
  ({ op: "set", args: { address, path, value } }) as unknown as Mutation;

export const rectangleAddress = (id: ElementId) =>
  `rectangle:${String((id as { id: unknown }).id)}`;

export const foldScene: SceneBuilder<FoldScene> = async (ctx) => {
  const { client } = ctx;
  const text = await textScene(ctx);
  const m = (x: unknown) => apply(client, x as Mutation);
  for (let n = 1; n < 8; n++) {
    const pages = (await client.collection("pages")) as Array<{
      selfId: string;
    }>;
    await m({
      op: "insertPage",
      args: { afterPageId: pages[pages.length - 1]!.selfId, masterId: null },
    });
  }
  const pageIds = (
    (await client.collection("pages")) as Array<{ selfId: string }>
  ).map((p) => p.selfId);
  await m({
    op: "createSwatch",
    args: {
      spec: {
        name: "Vermilion",
        space: "CMYK",
        value: [0, 80, 90, 0],
        model: "Process",
      },
    },
  });
  await m({
    op: "createSwatch",
    args: {
      spec: {
        name: "Signal red",
        space: "RGB",
        value: [228, 52, 32],
        model: "Process",
      },
    },
  });
  const swatches = (await client.collection("swatches")) as Array<{
    selfId: string;
    name: string;
  }>;
  const vermilion = swatches.find((s) => s.name === "Vermilion")!.selfId;
  const signalRed = swatches.find((s) => s.name === "Signal red")!.selfId;
  await m({
    op: "createGradient",
    args: {
      spec: {
        name: "Fold shadow",
        kind: "Linear",
        stops: [
          { stopColor: "Color/Black", locationPct: 0 },
          { stopColor: vermilion, locationPct: 40 },
          { stopColor: "Color/Paper", locationPct: 100 },
        ],
      },
    },
  });
  const gradient = (
    (await client.collection("gradients")) as Array<{
      selfId: string;
      name: string;
    }>
  ).find((g) => g.name === "Fold shadow")!.selfId;

  const uses: FoldUse[] = [];
  for (const [i, page] of [1, 3, 5, 7].entries()) {
    const reply = await m({
      op: "insertFrame",
      args: { pageId: pageIds[page - 1], bounds: [300, 72, 500, 372] },
    });
    const frame = reply.createdId!;
    const address = rectangleAddress(frame);
    const use: FoldUse = {
      page,
      frame,
      address,
      angle: i * 30,
      length: 100 + i * 20,
      start: [80 + i * 10, 480 - i * 10],
    };
    await m({
      op: "batch",
      args: {
        ops: [
          set(address, "frameFillColor", { type: "colorRef", value: gradient }),
          set(address, "frameGradientFillAngle", {
            type: "length",
            value: use.angle,
          }),
          set(address, "frameGradientFillLength", {
            type: "length",
            value: use.length,
          }),
          set(address, "frameGradientFillStart", {
            type: "lengths",
            value: use.start,
          }),
        ],
      },
    });
    uses.push(use);
  }
  const headlineEnd = text.text.indexOf("\n");
  await m(
    set(`storyRange:${text.storyId}@0..${headlineEnd}`, "characterFillColor", {
      type: "colorRef",
      value: signalRed,
    }),
  );
  return {
    pageIds,
    gradient,
    vermilion,
    signalRed,
    uses,
    headlineStory: text.storyId,
    headlineFrame: text.textFrame,
    headlineEnd,
  };
};
