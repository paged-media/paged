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

// Layout variants (editor ADR 1235): shared changes reach a variant only
// by an explicit "apply to variants", and only where the variant did not
// change the same thing itself — its own changes are overrides, kept.

import { describe, expect, test } from "bun:test";

import type { StateFacts } from "../../../src/compare/diff";
import {
  localDecisions,
  pickShared,
  planSharedChanges,
  stillAsReviewed,
  styleOps,
  type SharedFacts,
} from "../../../src/variants/shared-changes";

type Entry = { path: string; value: { type: "number"; value: number } };

function facts(
  styles: Record<string, Record<string, number>>,
  links: Record<string, string> = {},
): SharedFacts {
  const out: SharedFacts = { styles: new Map(), links: new Map() };
  for (const [id, props] of Object.entries(styles)) {
    const raw: Entry[] = Object.entries(props).map(([path, value]) => ({
      path,
      value: { type: "number", value },
    }));
    out.styles.set(id, {
      collection: "paragraph",
      name: id.replace("ParagraphStyle/", ""),
      entries: new Map(raw.map((e) => [e.path, JSON.stringify(e.value)])),
      raw: raw as never,
    });
  }
  for (const [frame, uri] of Object.entries(links))
    out.links.set(frame, { uri, element: { kind: "rectangle", id: frame } });
  return out;
}

describe("apply to variants", () => {
  test("main's changes since the variant was made, where the variant kept the base's", () => {
    const base = facts(
      {
        "ParagraphStyle/Heading": {
          characterFontSize: 24,
          characterLeading: 28,
        },
        "ParagraphStyle/Body": { characterFontSize: 10 },
        "ParagraphStyle/Caption": { characterFontSize: 8 },
      },
      {
        hero: "file:///hero-1.jpg",
        logo: "file:///logo.png",
        side: "file:///a.jpg",
      },
    );
    const main = facts(
      {
        // Main changed Heading's size; Body's too; Caption not at all.
        "ParagraphStyle/Heading": {
          characterFontSize: 28,
          characterLeading: 28,
        },
        "ParagraphStyle/Body": { characterFontSize: 11 },
        "ParagraphStyle/Caption": { characterFontSize: 8 },
      },
      {
        hero: "file:///hero-2.jpg",
        logo: "file:///logo.png",
        side: "file:///b.jpg",
      },
    );
    const variant = facts(
      {
        // The variant changed Heading's leading (not its size) and Body's
        // size itself: Body is its own.
        "ParagraphStyle/Heading": {
          characterFontSize: 24,
          characterLeading: 30,
        },
        "ParagraphStyle/Body": { characterFontSize: 9 },
        "ParagraphStyle/Caption": { characterFontSize: 8 },
      },
      // The variant replaced its side picture itself.
      {
        hero: "file:///hero-1.jpg",
        logo: "file:///logo.png",
        side: "file:///c.jpg",
      },
    );
    const plan = planSharedChanges(base, main, variant);
    expect(plan.styles).toEqual([
      {
        styleId: "ParagraphStyle/Heading",
        name: "Heading",
        collection: "paragraph",
        entries: [
          { path: "characterFontSize", value: { type: "number", value: 28 } },
        ],
        was: { characterFontSize: { type: "number", value: 24 } },
      },
    ] as never);
    expect(plan.pictures).toEqual([
      {
        frame: "hero",
        element: { kind: "rectangle", id: "hero" },
        from: "file:///hero-1.jpg",
        to: "file:///hero-2.jpg",
      },
    ]);
    expect(styleOps(plan)).toEqual([
      {
        op: "setStyleProperty",
        args: {
          collection: "paragraph",
          styleId: "ParagraphStyle/Heading",
          path: "characterFontSize",
          value: { type: "number", value: 28 },
        },
      },
    ]);
    // A variant that already has main's state has nothing to apply.
    const caught = planSharedChanges(base, main, main);
    expect(caught.styles).toEqual([]);
    expect(caught.pictures).toEqual([]);
  });

  test("the chosen ones alone, and only while the variant is as it was reviewed", () => {
    const base = facts(
      { "ParagraphStyle/A": { size: 1 }, "ParagraphStyle/B": { size: 1 } },
      { hero: "file:///1.jpg" },
    );
    const main = facts(
      { "ParagraphStyle/A": { size: 2 }, "ParagraphStyle/B": { size: 2 } },
      { hero: "file:///2.jpg" },
    );
    const plan = planSharedChanges(base, main, base);
    const one = pickShared(plan, new Set(["ParagraphStyle/A"]));
    expect(one.styles.map((s) => s.name)).toEqual(["A"]);
    expect(one.pictures).toEqual([]);
    const edited = facts(
      { "ParagraphStyle/A": { size: 1 }, "ParagraphStyle/B": { size: 9 } },
      { hero: "file:///1.jpg" },
    );
    expect(stillAsReviewed(plan, base)).toBe(true);
    expect(stillAsReviewed(plan, edited)).toBe(false);
    expect(stillAsReviewed(one, edited)).toBe(true);
  });

  test("what the variant decided itself: its crop, its picture, its style properties, its frames and words", () => {
    const styles = (size: number, leading: number) =>
      facts({ "ParagraphStyle/Title": { size, leading } });
    const state = (
      boxes: Record<string, string>,
      links: Record<string, string>,
      crops: Record<string, string>,
      text = "One",
    ): StateFacts => ({
      items: new Map(
        Object.entries(boxes).map(([id, box]) => [
          id,
          { kind: "rectangle", page: "p1", box },
        ]),
      ),
      links: new Map(Object.entries(links)),
      crops: new Map(Object.entries(crops)),
      stories: new Map([["s1", { text, format: "" }]]),
      styles: new Map(),
    });
    const base = {
      shared: styles(24, 28),
      state: state(
        { hero: "0,0,10,10", side: "0,0,10,10", box: "0,0,10,10" },
        { hero: "file:///1.jpg", side: "file:///a.jpg" },
        { hero: "1,0,0,1,0,0", side: "1,0,0,1,0,0" },
      ),
    };
    // Main took the title to 28; the variant has that, and a leading of
    // its own.
    const main = { ...base, shared: styles(28, 28) };
    const variant = {
      shared: styles(28, 30),
      state: state(
        { hero: "0,0,10,10", side: "0,0,10,10", box: "5,0,10,10" },
        { hero: "file:///1.jpg", side: "file:///c.jpg" },
        { hero: "2,0,0,2,-5,0", side: "1,0,0,1,0,0" },
        "Two",
      ),
    };
    expect(localDecisions(base, main, variant)).toEqual([
      { kind: "crop", frame: "hero", picture: "file:///1.jpg" },
      { kind: "picture", frame: "side", picture: "file:///c.jpg" },
      {
        kind: "style",
        styleId: "ParagraphStyle/Title",
        collection: "paragraph",
        name: "Title",
        paths: ["leading"],
      },
      { kind: "frames", count: 1 },
      { kind: "text", count: 1 },
    ]);
    expect(localDecisions(base, main, base)).toEqual([]);
  });
});
