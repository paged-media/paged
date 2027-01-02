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

// The pages of an application's web document follow its source: as many as
// the flow takes, of the size and margin its `@page` rule says. What both are
// is worked out in Rust (`web-render`'s sheet.rs and flow.rs, web ADR 421),
// for the editor and for a host without one; here the document is brought to
// it. Every write joins the undo step the edit made (`amend`), so one undo
// takes the edit and its pages back.

import type {
  BundleHost,
  ElementId,
  MutationInput,
  PageId,
} from "@paged-media/plugin-api";
import { escapeLabelValue } from "@paged-media/plugin-sdk";
import { labelKey, PX_PER_PT } from "@paged-media/helpers";

import manifest from "../../manifest.json";
import {
  asFrameTarget,
  flowGroups,
  referencesBoundData,
  type FrameTarget,
  type WebFrameSource,
} from "../../../web-model/src";
import { ask } from "../../../web-model/src/rust";
import { resolveBindings } from "../bindings";
import { engineDocument } from "../engine-document";
import { prepareEngineInputs } from "../engine-inputs";
import type { WebEngine } from "../engine-loader";
import { prepareSourceLabel } from "../source-part";

/** The sheet a source is laid out on, in points. */
export interface Sheet {
  size: [width: number, height: number];
  margin: number;
  /** What the margin leaves: `[top, left, bottom, right]`. */
  frame: [number, number, number, number];
}

export const sheetOf = (css: string): Sheet => ask("sheet", css);

/** How often the pages are counted for a source that shows how many there
 *  are: the number may change what fits. */
const COUNTS = 3;

const METADATA_KEY = labelKey(manifest.id);

/** The step that puts `source` on `frame`'s label, or why there is none. */
export async function labelWrite(
  here: BundleHost,
  frame: ElementId,
  source: WebFrameSource,
): Promise<{ op: MutationInput } | { refused: string }> {
  const prepared = await prepareSourceLabel(here, source);
  if ("refused" in prepared) return prepared;
  return {
    op: {
      op: "setPluginMetadata",
      args: {
        elementId: frame,
        key: METADATA_KEY,
        value: escapeLabelValue(JSON.stringify(prepared.label)),
        caller: manifest.id,
      },
    },
  };
}

/** `source` flowing on through `recipients`. */
export function threaded(
  source: WebFrameSource,
  recipients: FrameTarget[],
): WebFrameSource {
  const { flow: _, ...own } = source;
  const overflow = own.options.overflow === "thread" ? "clip" : undefined;
  if (recipients.length === 0)
    return overflow ? { ...own, options: { ...own.options, overflow } } : own;
  return {
    ...own,
    options: { ...own.options, overflow: "thread" },
    flow: { recipients },
  };
}

/** One page of the document with the frame the flow has on it. */
interface Place {
  page: PageId;
  frame: FrameTarget;
  /** `[top, left, bottom, right]` on the page. */
  bounds: readonly number[];
}

/** The pages the flow runs through, in its order. */
async function placesOf(
  here: BundleHost,
  frames: FrameTarget[],
): Promise<Place[]> {
  const geometry = await here.document.elementGeometry(
    frames as unknown as ElementId[],
  );
  return frames.flatMap((frame) => {
    const g = geometry.find((g) => (g.id as FrameTarget).id === frame.id);
    return g?.pageId && g.bounds
      ? [{ page: g.pageId, frame, bounds: g.bounds }]
      : [];
  });
}

/** The size of every page, by its id. */
async function pageSizes(here: BundleHost): Promise<Map<string, string>> {
  const rows = await here.document.collection<{
    selfId: string;
    sizePt: [number, number];
  }>("pages");
  return new Map(
    rows.map(({ selfId, sizePt }) => [selfId, sizeKey(...sizePt)]),
  );
}

const sizeKey = (w: number, h: number) => `${w.toFixed(1)}x${h.toFixed(1)}`;
const near = (a: readonly number[], b: readonly number[]) =>
  a.every((v, i) => Math.abs(v - b[i]!) < 0.05);

/** How many pages the flow of `source` takes on `sheet`, laid out for
 *  `frame`; null when the engine cannot say. */
async function pagesNeeded(
  here: BundleHost,
  engine: WebEngine,
  frame: ElementId,
  source: WebFrameSource,
  sheet: Sheet,
): Promise<number | null> {
  const bound = (await resolveBindings(here, frame, source)).vars;
  const { html } = engineDocument(source, bound);
  await prepareEngineInputs(here, engine, html);
  const [top, left, bottom, right] = sheet.frame;
  const px = (pt: number) => Math.round(pt * PX_PER_PT);
  return engine.flowPages?.(html, px(right - left), px(bottom - top)) ?? null;
}

/** What the pages were brought to. */
export interface Fit {
  source: WebFrameSource;
  /** The undo step all of it is in: the one given, by its number now. */
  seq: number;
}

/** Bring the pages to what `source` on `frame` takes, in the undo step
 *  `seq`. Null when a write was refused, as it is once another step was made
 *  or one was undone: what comes next starts over. */
export async function fitPages(
  here: BundleHost,
  engine: WebEngine,
  frame: ElementId,
  given: WebFrameSource,
  seq: number,
): Promise<Fit | null> {
  const first = asFrameTarget(frame);
  if (!first) return null;
  let source = given;
  let step = seq;
  const sheet = sheetOf(source.css);
  const write = async (ops: MutationInput[]) => {
    const made = await here.document.mutate(
      { op: "batch", args: { ops } } as MutationInput,
      { amend: step },
    );
    if (made.applied) step = made.appliedSeq ?? step;
    else here.log.info("the pages did not follow the source", made.error);
    return made;
  };
  const counts = referencesBoundData(source) ? COUNTS : 1;
  for (let i = 0; ; i += 1) {
    const frames = flowGroups(source, first).flatMap((g) => g.frames);
    const places = await placesOf(here, frames);
    const needed =
      i < counts
        ? await pagesNeeded(here, engine, frame, source, sheet)
        : places.length;
    if (!needed || places.length === 0) return null;

    const sizes = await pageSizes(here);
    const [width, height] = sheet.size;
    const { margin } = sheet;
    const setup = (page: PageId) =>
      ({
        op: "setPageSetup",
        args: {
          page,
          size: [width, height],
          margins: [margin, margin, margin, margin],
        },
      }) as MutationInput;
    const ops: MutationInput[] = [];
    for (const { page, frame: at, bounds } of places.slice(0, needed)) {
      const sized = sizes.get(page) === sizeKey(width, height);
      if (sized && near(bounds, sheet.frame)) continue;
      ops.push(setup(page), {
        op: "resizeFrame",
        args: { frameId: at.id, bounds: sheet.frame },
      } as MutationInput);
    }
    const added: string[] = [];
    for (let n = places.length; n < needed; n += 1) {
      const handle = (what: string, at: number) => `${what}${at}`;
      const after = n === places.length;
      ops.push(
        {
          op: "insertPage",
          args: {
            afterPageId: after
              ? places[n - 1]!.page
              : `$h:${handle("page", n - 1)}`,
            masterId: null,
          },
        } as MutationInput,
        { op: "bindCreated", args: { handle: handle("page", n) } },
        setup(`$h:${handle("page", n)}` as PageId),
        {
          op: "insertFrame",
          args: { pageId: `$h:${handle("page", n)}`, bounds: sheet.frame },
        } as MutationInput,
        { op: "bindCreated", args: { handle: handle("frame", n) } },
      );
      added.push(handle("frame", n));
    }
    for (const { page } of places.slice(needed))
      ops.push({ op: "deletePage", args: { pageId: page } });
    if (ops.length > 0) {
      const made = await write(ops);
      if (!made.applied) return null;
      const minted = new Map(
        (made.minted ?? []).map((m) => [m.handle, m.element]),
      );
      const chain = [
        ...places.slice(0, needed).map((p) => p.frame),
        ...added.flatMap((name) => {
          const element = minted.get(name);
          return (element && asFrameTarget(element)) ?? [];
        }),
      ];
      if (chain.length !== frames.length || needed !== places.length) {
        source = threaded(source, chain.slice(1));
        const label = await labelWrite(here, frame, source);
        if ("refused" in label) return null;
        if (!(await write([label.op])).applied) return null;
      }
    }
    if (needed === places.length || i + 1 >= counts)
      return { source, seq: step };
  }
}
