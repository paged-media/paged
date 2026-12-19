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

// The document map's lenses, their pure parts (editor ADR "Page lenses and
// semantic zoom"): which lenses show, the one search, the headings in
// document order, the link problems by host frame, the issues grouped by
// page and the placed records.

import { describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";
import type {
  ElementId,
  LinkSummary,
  PreflightFinding,
} from "@paged-media/client";

import type { PublicationIssue } from "@paged-media/shell";

import {
  masterDifferences,
  oversetByPage,
} from "../../src/panels/pages/map-rows";
import type { PageMap } from "../../src/panels/pages/module/page-map";
import {
  headingTree,
  issuesByPage,
  lensesFor,
  linkProblemHosts,
  matches,
  pageLabel,
  recordsOf,
  storiesUnderHeadings,
} from "../../src/panels/pages/page-lenses";
import { headingsOf } from "../../src/panels/pages/page-headings";

const rect = (id: string) => ({ kind: "rectangle", id }) as ElementId;

describe("the page lenses", () => {
  test("Data shows only with a data binding", () => {
    covers("panel:paged.document-map");
    expect(lensesFor(false)).toEqual([
      "pages",
      "structure",
      "stories",
      "layers",
      "issues",
    ]);
    expect(lensesFor(true)).toEqual([
      "pages",
      "structure",
      "stories",
      "layers",
      "issues",
      "data",
    ]);
  });

  test("the search matches any of an entry's words, ignoring case; empty matches all", () => {
    expect(matches("", "anything")).toBe(true);
    expect(matches("  ", null)).toBe(true);
    expect(matches("intro", "Chapter 1", "Introduction")).toBe(true);
    expect(matches("IV", "iv")).toBe(true);
    expect(matches("x", "Chapter 1", null, undefined)).toBe(false);
    expect(pageLabel(3, { name: "iv" })).toBe("iv");
    expect(pageLabel(3, { name: "" })).toBe("4");
    expect(pageLabel(3, undefined)).toBe("4");
  });

  test("headings: the numbered ones with a page, in page order", () => {
    const numbering = {
      "h:s1:2": { text: "Second", level: 2, pageId: "p2", pageNumber: 2 },
      "h:s1:0": { text: "First", level: 1, pageId: "p1", pageNumber: 1 },
      "fig:1": { text: "Figure", level: 0, pageId: "p1", pageNumber: 1 },
      "h:s9:0": { text: "Nowhere", level: 1, pageId: null, pageNumber: 0 },
    };
    expect(headingsOf(numbering, ["p1", "p2"])).toEqual([
      { id: "h:s1:0", text: "First", level: 1, pageIndex: 0 },
      { id: "h:s1:2", text: "Second", level: 2, pageIndex: 1 },
    ]);
  });

  test("link problems: missing and low-resolution images by their host frames", () => {
    const links = [
      { status: "missing", hostKind: "Rectangle", hostSelfId: "u1" },
      { status: "ok", hostKind: "Oval", hostSelfId: "u2", effectivePpi: 96 },
      {
        status: "ok",
        hostKind: "Polygon",
        hostSelfId: "u3",
        effectivePpi: 300,
      },
      { status: "missing", hostKind: "Group", hostSelfId: "u4" },
    ] as unknown as LinkSummary[];
    expect(linkProblemHosts(links)).toEqual({
      missing: [rect("u1")],
      lowRes: [{ kind: "oval", id: "u2" } as ElementId],
    });
  });

  test("issues group by page, in page order; what has no page is left out", () => {
    const located = [
      {
        kind: "overset" as const,
        id: { kind: "textFrame", id: "t1" } as ElementId,
        pageId: "p3",
      },
      { kind: "missingLinks" as const, id: rect("u1"), pageId: "p1" },
      { kind: "lowRes" as const, id: rect("u2"), pageId: null },
    ];
    const preflight = [
      { code: "x", severity: "error", message: "m", pageIndex: 2 },
      { code: "y", severity: "warning", message: "n", pageIndex: 7 },
    ] as unknown as PreflightFinding[];
    const pages = issuesByPage(["p1", "p2", "p3"], located, preflight);
    expect(pages.map((p) => p.pageIndex)).toEqual([0, 2]);
    expect(pages[0]!.missingLinks).toEqual([rect("u1")]);
    expect(pages[1]!.overset).toEqual([{ kind: "textFrame", id: "t1" }]);
    expect(pages[1]!.preflight).toHaveLength(1);
  });

  test("records: each placed record with the page items it landed in", () => {
    expect(
      recordsOf([
        { address: "textFrame:u3", record: 1 },
        { address: "rectangle:u4", record: 0 },
        { address: "textFrame:u5", record: 1 },
        { address: "story:s1/0-4", record: 2 },
        { address: "textFrame:u6" },
      ]),
    ).toEqual([
      { record: 0, items: [rect("u4")] },
      {
        record: 1,
        items: [
          { kind: "textFrame", id: "u3" },
          { kind: "textFrame", id: "u5" },
        ],
      },
    ]);
  });
});

// Direct Layout 15.04: the headings as a tree of their top level, the
// overset stories under their heading, and what a page row adds.
describe("the document map's rows", () => {
  const h = (id: string, level: number, pageIndex = 0) => ({
    id,
    level,
    pageIndex,
  });
  const HEADINGS = [
    h("intro", 2, 0),
    h("features", 1, 1),
    h("paper", 2, 2),
    h("studio", 2, 4),
    h("objects", 1, 6),
  ];
  const ids = (rows: ReturnType<typeof headingTree<(typeof HEADINGS)[0]>>) =>
    rows.map((r) => [r.heading.id, r.branch, r.top, r.issues]);

  test("an overset story falls under the last heading on or before its page", () => {
    const under = storiesUnderHeadings(HEADINGS, [
      { storyId: "s-early", pageIndex: 0 },
      { storyId: "s-paper", pageIndex: 3 },
      { storyId: "s-none", pageIndex: null },
    ]);
    expect(under.get("intro")).toEqual(["s-early"]);
    expect(under.get("paper")).toEqual(["s-paper"]);
    expect(under.get(null)).toEqual(["s-none"]);
  });

  test("the top level opens and closes what is under it; a search keeps a closed branch closed", () => {
    covers("panel:paged.document-map");
    const issues = new Map([["paper", ["body"]]]);
    expect(ids(headingTree(HEADINGS, issues, new Set(), null, null))).toEqual([
      ["intro", false, null, []],
      ["features", true, "features", []],
      ["paper", false, "features", ["body"]],
      ["studio", false, "features", []],
      ["objects", false, "objects", []],
    ]);
    // Closed: the branch row stays, nothing under it shows.
    const closed = new Set(["features"]);
    expect(ids(headingTree(HEADINGS, issues, closed, null, null))).toEqual([
      ["intro", false, null, []],
      ["features", true, "features", []],
      ["objects", false, "objects", []],
    ]);
    // A search shows a branch over what matches under it, and only that.
    const hit = (x: { id: string }) => x.id === "studio";
    const none = () => false;
    expect(ids(headingTree(HEADINGS, issues, new Set(), hit, none))).toEqual([
      ["features", true, "features", []],
      ["studio", false, "features", []],
    ]);
    // A story that matches keeps its heading (and its branch) in view.
    const story = (_: unknown, s: string) => s === "body";
    expect(ids(headingTree(HEADINGS, issues, new Set(), none, story))).toEqual([
      ["features", true, "features", []],
      ["paper", false, "features", ["body"]],
    ]);
    expect(ids(headingTree(HEADINGS, issues, closed, hit, none))).toEqual([
      ["features", true, "features", []],
    ]);
  });

  const page = (position: number, masterId: string | null) =>
    ({ id: `p${position}`, position, masterId }) as PageMap["pages"][number];
  const master = (id: string, prefix: string, name: string) =>
    [id, { id, prefix, name, label: `${prefix}-${name}` }] as const;

  test("a row names a master only where it differs from the one most pages show", () => {
    const map = {
      pages: [page(1, null), page(2, "uA"), page(3, "uA"), page(4, "uB")],
      master: new Map([
        master("uA", "A", "Standard"),
        master("uB", "B", "Feature"),
      ]),
    } as unknown as PageMap;
    expect([...masterDifferences(map)]).toEqual([
      [0, ""],
      [3, "B"],
    ]);
  });

  test("an overset story is on the page its text runs out on; one with no page is counted apart", () => {
    const frame = (id: string) => ({ kind: "textFrame", id }) as ElementId;
    const issue = (
      kind: PublicationIssue["kind"],
      pageIndex?: number,
      element?: ElementId,
    ) =>
      ({
        id: `${kind}${pageIndex}`,
        kind,
        pageIndex,
        element,
      }) as PublicationIssue;
    const { byPage, unplaced } = oversetByPage([
      issue("overset", 8, frame("f9")),
      issue("overset", 8, frame("g9")),
      issue("overset", undefined, frame("pasteboard")),
      issue("missing-font"),
    ]);
    expect([...byPage]).toEqual([[8, [frame("f9"), frame("g9")]]]);
    expect(unplaced).toBe(1);
  });
});
