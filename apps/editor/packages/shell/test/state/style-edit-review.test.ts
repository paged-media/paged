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

// "Edit style…" as a review (state/style-edit-review.ts): drafted, never
// written until Update; one batch on Update; the view captured when it
// opens comes back on Cancel and on Update; a superseded answer is dropped.

import { describe, expect, test } from "bun:test";

import type { StyleImpactReport } from "@paged-media/client";

import type { ShellObjectOp } from "../../src/catalog/object-model-types";
import {
  openStyleEditReview,
  type StyleReviewHost,
} from "../../src/state/style-edit-review";
import type { StyleImpactClient } from "../../src/state/style-impact";

const STYLE = "style:paragraph/ParagraphStyle/Feature title";

const report = (over: Partial<StyleImpactReport> = {}) =>
  ({
    style: {
      collection: "paragraph",
      id: "ParagraphStyle/Feature title",
      name: "Feature title",
    },
    found: true,
    error: null,
    basedOnIt: [],
    uses: 12,
    overridingUses: 1,
    overridingBasis: "path",
    stories: 8,
    pages: [0, 1, 2, 3, 4, 5, 6, 7],
    unplaced: 0,
    changedPages: [0, 1, 2, 3, 4, 6, 7, 8],
    pageCountDelta: 0,
    applied: true,
    refused: null,
    ticket: null,
    docId: "doc-1",
    revision: 3,
    ...over,
  }) as StyleImpactReport;

function fakeClient() {
  const asked: { query: unknown; resolve(r: StyleImpactReport): void }[] = [];
  const client = {
    documentRevision: { docId: "doc-1", revision: 3 },
    isCurrent: () => true,
    styleImpact: (query: unknown) =>
      new Promise<StyleImpactReport>((resolve) =>
        asked.push({ query, resolve }),
      ),
  } as unknown as StyleImpactClient;
  return { client, asked };
}

interface View {
  page: number;
  zoom: number;
}

function fakeHost(
  result = { applied: true } as {
    applied: boolean;
    reason?: string;
  },
) {
  const log: string[] = [];
  const batches: { ops: readonly ShellObjectOp[]; label: string }[] = [];
  let view: View = { page: 5, zoom: 1.5 };
  const host: StyleReviewHost<View> = {
    capture: () => ({ ...view }),
    restore(v) {
      log.push(`restore ${v.page} ${v.zoom}`);
      view = { ...v };
    },
    showPage(i) {
      log.push(`show ${i}`);
      view = { page: i, zoom: 1 };
    },
    async apply(ops, label) {
      batches.push({ ops, label });
      return result;
    },
  };
  return { host, log, batches, view: () => view };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the Edit style review", () => {
  test("opens on a drafted change, counts uses and overriding uses, and Cancel writes nothing and returns to the origin", async () => {
    const { client, asked } = fakeClient();
    const h = fakeHost();
    const review = openStyleEditReview(client, h.host, {
      style: STYLE,
      change: { path: "characterLeading", value: 116 },
    });
    const opened = review.get();
    expect(opened.status === "open" && opened.impact.status).toBe("checking");
    expect(asked[0]!.query).toEqual({
      style: STYLE,
      change: { path: "characterLeading", value: 116 },
    });
    asked[0]!.resolve(report());
    await settle();
    const ready = review.get();
    if (ready.status !== "open" || ready.impact.status !== "ready")
      throw new Error(`not ready: ${JSON.stringify(ready)}`);
    expect(ready.impact.impact.uses).toBe(12);
    expect(ready.impact.impact.overridingUses).toBe(1);
    expect(ready.impact.impact.changedPages).toContain(8);
    await review.reviewPage(8);
    expect(review.get()).toMatchObject({ reviewing: 8 });
    expect(h.view()).toEqual({ page: 8, zoom: 1 });
    await review.cancel();
    expect(review.get()).toEqual({ status: "closed", outcome: "cancelled" });
    expect(h.batches).toEqual([]);
    expect(h.view()).toEqual({ page: 5, zoom: 1.5 });
    expect(h.log).toEqual(["show 8", "restore 5 1.5"]);
  });

  test("a second change of a property replaces it in the draft, and the first answer is dropped", async () => {
    const { client, asked } = fakeClient();
    const h = fakeHost();
    const review = openStyleEditReview(client, h.host, {
      style: STYLE,
      change: { path: "characterLeading", value: 114 },
    });
    void review.change("characterLeading", 116);
    void review.change("characterFontSize", 98);
    asked[0]!.resolve(report({ changedPages: [0] }));
    await settle();
    const now = review.get();
    if (now.status !== "open") throw new Error("closed");
    expect(now.draft).toEqual([
      { path: "characterLeading", value: 116 },
      { path: "characterFontSize", value: 98 },
    ]);
    expect(now.impactPath).toBe("characterFontSize");
    expect(now.impact.status).toBe("checking");
  });

  test("Update style writes the whole draft as one batch, then returns to the origin", async () => {
    const { client } = fakeClient();
    const h = fakeHost();
    const review = openStyleEditReview(client, h.host, {
      style: STYLE,
      change: { path: "characterLeading", value: 116 },
    });
    void review.change("characterTracking", -10);
    await review.reviewPage(8);
    expect(await review.update("Update style")).toBe(true);
    expect(h.batches).toEqual([
      {
        label: "Update style",
        ops: [
          { op: "set", address: STYLE, path: "characterLeading", value: 116 },
          { op: "set", address: STYLE, path: "characterTracking", value: -10 },
        ],
      },
    ]);
    expect(review.get()).toEqual({ status: "closed", outcome: "updated" });
    expect(h.view()).toEqual({ page: 5, zoom: 1.5 });
  });

  test("a refused update keeps the review open with the engine's reason", async () => {
    const { client } = fakeClient();
    const h = fakeHost({ applied: false, reason: "the style is locked" });
    const review = openStyleEditReview(client, h.host, {
      style: STYLE,
      change: { path: "characterLeading", value: 116 },
    });
    expect(await review.update("Update style")).toBe(false);
    expect(review.get()).toMatchObject({
      status: "open",
      refused: "the style is locked",
    });
    expect(h.log).toEqual([]);
  });
});
