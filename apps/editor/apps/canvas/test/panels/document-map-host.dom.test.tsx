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

// The document map as one host (paged.document-map; Direct Layout 15.04):
// its views are Pages, Structure, Stories, Layers and Issues (and Data with
// a binding), over one search. An overset story sits in Structure under
// its heading; revealing it opens the Stories view on its detail, and Back
// returns to Structure with its search, branches, heading and scroll. The
// Layers view is the Layers panel's one tree, the search its filter; a
// search offers the other views.

import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CanvasClient } from "@paged-media/client";
import { covers, storedZip } from "@paged-media/test-kit";

import { DocumentMapPanel } from "../../src/panels/pages/document-map-panel";
import {
  documentMapLens,
  setDocumentMapLens,
} from "../../src/panels/pages/document-map-lens";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { withViewport } from "./support/structure";

afterEach(unmountAll);

const NS =
  'xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const FONT = "Inter";

/** A page: its headings ([level, title]) in a frame at the top and, if
 *  given, a body story in a small frame below them. */
interface PageSpec {
  headings: ReadonlyArray<readonly [number, string]>;
  body?: string;
}

function frame(id: string, story: string, top: number, bottom: number) {
  const corners = [
    [72, top],
    [540, top],
    [540, bottom],
    [72, bottom],
  ];
  return (
    `<TextFrame Self="${id}" ParentStory="${story}" ContentType="TextType" ItemTransform="1 0 0 1 0 0">` +
    `<Properties><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray>` +
    corners
      .map(
        ([x, y]) =>
          `<PathPointType Anchor="${x} ${y}" LeftDirection="${x} ${y}" RightDirection="${x} ${y}"/>`,
      )
      .join("") +
    `</PathPointArray></GeometryPathType></PathGeometry></Properties></TextFrame>`
  );
}

function para(style: string, text: string, br: boolean) {
  return (
    `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/${style}">` +
    `<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/$ID/[No character style]" AppliedFont="${FONT}">` +
    `<Content>${text}</Content>${br ? "<Br/>" : ""}</CharacterStyleRange></ParagraphStyleRange>`
  );
}

function mapIdml(pages: readonly PageSpec[]): Uint8Array {
  const bounds = "0 0 792 612";
  const stories: Array<{ id: string; xml: string }> = [];
  const spreads = pages.map((p, i) => {
    stories.push({
      id: `st${i}`,
      xml: p.headings
        .map(([level, text], j) =>
          para(`Heading ${level}`, text, j < p.headings.length - 1),
        )
        .join(""),
    });
    let frames = frame(`tf${i}`, `st${i}`, 72, 300);
    if (p.body !== undefined) {
      stories.push({
        id: `body${i}`,
        xml: para("$ID/[No paragraph style]", p.body, false),
      });
      frames += frame(`bf${i}`, `body${i}`, 320, 360);
    }
    return {
      name: `Spreads/Spread_p${i}.xml`,
      data:
        XML +
        `<idPkg:Spread ${NS}>\n<Spread Self="p${i}-spread" PageCount="1" ItemTransform="1 0 0 1 0 0">\n` +
        `<Page Self="p${i}" GeometricBounds="${bounds}" ItemTransform="1 0 0 1 0 0" AppliedMaster="um"/>\n` +
        frames +
        `\n</Spread>\n</idPkg:Spread>`,
    };
  });
  const designmap =
    XML +
    `<Document ${NS} Self="d" StoryList="${stories.map((s) => s.id).join(" ")}" Name="map.indd">\n` +
    `<idPkg:Styles src="Resources/Styles.xml"/>\n` +
    `<idPkg:MasterSpread src="MasterSpreads/MasterSpread_um.xml"/>\n` +
    spreads.map((s) => `<idPkg:Spread src="${s.name}"/>\n`).join("") +
    stories
      .map((s) => `<idPkg:Story src="Stories/Story_${s.id}.xml"/>\n`)
      .join("") +
    `</Document>`;
  return storedZip([
    { name: "mimetype", data: "application/vnd.adobe.indesign-idml-package" },
    { name: "designmap.xml", data: designmap },
    {
      name: "META-INF/container.xml",
      data:
        XML +
        `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">` +
        `<rootfiles><rootfile full-path="designmap.xml" media-type="text/xml"/></rootfiles></container>`,
    },
    {
      name: "Resources/Styles.xml",
      data:
        XML +
        `<idPkg:Styles ${NS}><RootCharacterStyleGroup Self="rcs">` +
        `<CharacterStyle Self="CharacterStyle/$ID/[No character style]" Name="$ID/[No character style]"/>` +
        `</RootCharacterStyleGroup><RootParagraphStyleGroup Self="rps">` +
        `<ParagraphStyle Self="ParagraphStyle/$ID/[No paragraph style]" Name="$ID/[No paragraph style]"/>` +
        `<ParagraphStyle Self="ParagraphStyle/Heading 1" Name="Heading 1"/>` +
        `<ParagraphStyle Self="ParagraphStyle/Heading 2" Name="Heading 2"/>` +
        `</RootParagraphStyleGroup></idPkg:Styles>`,
    },
    {
      name: "MasterSpreads/MasterSpread_um.xml",
      data:
        XML +
        `<idPkg:MasterSpread ${NS}><MasterSpread Self="um" Name="A">` +
        `<Page Self="ump" Name="A" GeometricBounds="${bounds}" ItemTransform="1 0 0 1 0 0"/>` +
        `</MasterSpread></idPkg:MasterSpread>`,
    },
    ...spreads,
    ...stories.map((s) => ({
      name: `Stories/Story_${s.id}.xml`,
      data:
        XML +
        `<idPkg:Story ${NS}><Story Self="${s.id}">${s.xml}</Story></idPkg:Story>`,
    })),
  ]);
}

/** The brief's map, scaled down: Contents, then Features with the shape
 *  of paper and its overflowing story, then Objects. */
const ISSUE: readonly PageSpec[] = [
  { headings: [[1, "Contents"]] },
  {
    headings: [
      [1, "Features"],
      [2, "Works 01"],
    ],
  },
  { headings: [[2, "The shape of paper"]], body: "A single sheet of paper" },
  { headings: [[2, "In the studio"]] },
  {
    headings: [
      [1, "Objects"],
      [2, "Shape studies"],
    ],
  },
  { headings: [[2, "Folded forms"]] },
];
/** The overflowing story (on the page of “The shape of paper”). */
const OVERSET = "body2";

type H = PanelHarness<unknown>;

async function until(h: H, ok: () => boolean, what: string) {
  for (let i = 0; i < 150; i++) {
    await h.settle();
    if (ok()) return;
    await h.act(() => new Promise((r) => setTimeout(r, 20)));
  }
  throw new Error(`never: ${what}`);
}

/** The issue mounted on Structure, Inter registered so text lays out,
 *  and the body story on page 3 run past its small frame. */
async function mountIssue(): Promise<H> {
  const h = (await mountPanel(DocumentMapPanel, {
    id: "paged.document-map",
    document: mapIdml(ISSUE),
  })) as H;
  const inter = new Uint8Array(
    readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
  );
  await h.act(() => h.client.registerFont(FONT, inter));
  await h.mutate({
    op: "insertText",
    args: {
      storyId: OVERSET,
      offset: "A single sheet of paper".length,
      text: " folds".repeat(300),
    },
  } as never);
  await h.act(() => setDocumentMapLens(h.scope, "structure"));
  return h;
}

const panel = (h: H) => h.root.querySelector<HTMLElement>("[data-lens-panel]")!;
const search = (h: H) =>
  h.root.querySelector<HTMLInputElement>("[data-document-map-search]")!;
const lensRow = (h: H, key: string) =>
  h.root.querySelector<HTMLButtonElement>(
    `[data-lens-row="${CSS.escape(key)}"]`,
  );
const headingRow = (h: H, title: string) =>
  [
    ...h.root.querySelectorAll<HTMLButtonElement>(
      '[data-lens-row^="heading:"]',
    ),
  ].find((b) => b.textContent?.startsWith(title)) ?? null;
const branch = (h: H, title: string) =>
  headingRow(h, title)
    ?.closest("[data-lens-heading-group]")
    ?.querySelector<HTMLButtonElement>("[data-lens-branch]") ?? null;
/** The rows of the headings tree as read: headings and the stories under
 *  them. */
const treeRows = (h: H) =>
  [
    ...h.root.querySelectorAll<HTMLButtonElement>(
      "[data-lens-heading-group] [data-lens-row]",
    ),
  ].map((b) => b.textContent ?? "");
/** The same, a heading without its folio. */
const visibleTitles = (h: H) =>
  treeRows(h).map((t) => t.replace(/p\. \S+$/, "").trim());

describe("Document map: one host for its views (Direct Layout 15.04)", () => {
  test("the views: Pages, Structure, Stories, Layers and Issues; Layers is the one tree with the search as its filter, and a search offers the other views", async () => {
    covers("panel:paged.document-map");
    const h = await mountIssue();
    expect(
      [...h.root.querySelectorAll("[data-page-lens]")].map((b) =>
        b.getAttribute("data-page-lens"),
      ),
    ).toEqual(["pages", "structure", "stories", "layers", "issues"]);

    await h.typeInto(search(h), "shape");
    const offered = () =>
      [...h.root.querySelectorAll("[data-map-other-view]")].map((b) =>
        b.getAttribute("data-map-other-view"),
      );
    expect(offered()).toEqual(["pages", "stories", "layers", "issues"]);
    await h.click(
      h.root.querySelector<HTMLButtonElement>(
        '[data-map-other-view="layers"]',
      )!,
    );
    expect(documentMapLens(h.scope)).toBe("layers");
    // The Layers panel's own view, hosted: the map's search is its filter
    // (no second field), and its tree names objects, never ids.
    const hosted = h.root.querySelector("[data-layers-hosted]");
    expect(hosted).not.toBeNull();
    expect(h.root.querySelector("[data-layers-filter]")).toBeNull();
    expect(search(h).value).toBe("shape");
    expect(offered()).toEqual(["pages", "structure", "stories", "issues"]);

    // Stories: the Stories view, the search its own.
    await h.click(
      h.root.querySelector<HTMLButtonElement>('[data-page-lens="stories"]')!,
    );
    expect(h.root.querySelector("[data-stories-panel]")).not.toBeNull();
    expect(h.root.querySelector("[data-stories-search]")).toBeNull();
  });

  test("an overset story sits under its heading with its overset words and last frame", async () => {
    covers("panel:paged.document-map");
    const h = await mountIssue();
    await until(
      h,
      () =>
        /words? overset · Last frame p\. 3$/.test(
          lensRow(h, `story:${OVERSET}`)?.textContent ?? "",
        ),
      "the overset story under its heading",
    );
    const titles = visibleTitles(h);
    const at = titles.indexOf("The shape of paper");
    expect(at).toBeGreaterThan(0);
    expect(treeRows(h)[at + 1]).toMatch(
      /^A single sheet of paper.*\d+ words overset · Last frame p\. 3$/,
    );
  });

  test("DL-15.04 — Structure filtered by “shape”, the overflowing story revealed and Back: the query, the open Features branch, the heading and the scroll come back", async () => {
    covers("panel:paged.document-map");
    const h = await mountIssue();
    await withViewport(h, [800, 600]);
    await until(
      h,
      () =>
        lensRow(h, `story:${OVERSET}`) !== null &&
        headingRow(h, "Objects") !== null,
      "the headings and the overset story",
    );

    // The reader's Structure: Objects closed, Features open, the shape of
    // paper gone to, the list filtered by “shape” and scrolled.
    await h.click(branch(h, "Objects")!);
    await h.click(headingRow(h, "The shape of paper")!);
    await h.typeInto(search(h), "shape");
    await until(
      h,
      () => lensRow(h, `story:${OVERSET}`) !== null,
      "the overset story in the search",
    );
    expect(visibleTitles(h)).toEqual([
      "Features",
      "The shape of paper",
      expect.stringMatching(/^A single sheet of paper/) as unknown as string,
      "Objects",
    ]);
    expect(branch(h, "Features")!.getAttribute("aria-expanded")).toBe("true");
    expect(branch(h, "Objects")!.getAttribute("aria-expanded")).toBe("false");
    await h.act(() => {
      panel(h).scrollTop = 96;
    });
    const from = h.mark();

    // Reveal: its last frame selected, the Stories view on its detail.
    await h.click(lensRow(h, `story:${OVERSET}`)!);
    await until(
      h,
      () => h.root.querySelector(`[data-story-detail="${OVERSET}"]`) !== null,
      "the story's detail",
    );
    expect(documentMapLens(h.scope)).toBe("stories");
    await until(
      h,
      () =>
        h.paged.selection.elementSelection.some(
          (e) => (e as { id?: string }).id === `bf2`,
        ),
      "its last frame selected",
    );
    const back = h.root.querySelector<HTMLButtonElement>("[data-story-back]")!;
    expect(back.textContent).toBe("‹ Structure");
    expect(back.title).toBe("Back to Structure");

    // Back: Structure as it was.
    await h.click(back);
    expect(documentMapLens(h.scope)).toBe("structure");
    expect(search(h).value).toBe("shape");
    expect(branch(h, "Features")!.getAttribute("aria-expanded")).toBe("true");
    expect(branch(h, "Objects")!.getAttribute("aria-expanded")).toBe("false");
    expect(
      headingRow(h, "The shape of paper")!.getAttribute("aria-current"),
    ).toBe("location");
    expect(panel(h).scrollTop).toBe(96);
    // The focus on the story's row again.
    expect(document.activeElement?.getAttribute("data-lens-row") ?? null).toBe(
      `story:${OVERSET}`,
    );
    expect(visibleTitles(h)).toEqual([
      "Features",
      "The shape of paper",
      expect.stringMatching(/^A single sheet of paper/) as unknown as string,
      "Objects",
    ]);
    // Navigation only: nothing was written.
    expect(h.mutations(from)).toEqual([]);
  });

  test("a view chosen by hand drops the way back: the story's Back returns to the list of stories", async () => {
    covers("panel:paged.document-map");
    const h = await mountIssue();
    // The row with its facts: it is drawn again when they come in, and a
    // click on the row that was there before can be lost.
    await until(
      h,
      () =>
        /words? overset · Last frame p\. 3$/.test(
          lensRow(h, `story:${OVERSET}`)?.textContent ?? "",
        ),
      "the overset story with its facts",
    );
    await h.click(lensRow(h, `story:${OVERSET}`)!);
    await until(
      h,
      () => h.root.querySelector("[data-story-back]") !== null,
      "the story's detail",
    );
    await h.click(
      h.root.querySelector<HTMLButtonElement>('[data-page-lens="pages"]')!,
    );
    await h.click(
      h.root.querySelector<HTMLButtonElement>('[data-page-lens="stories"]')!,
    );
    expect(h.root.querySelector("[data-story-detail]")).toBeNull();
    expect(h.root.querySelector("[data-stories-panel]")).not.toBeNull();
  });

  // The stories' facts (overset words, last frame) read every story's
  // text and flow, and come in after the rows: a click before they have
  // still selects the story's last frame, asked of its frame chain.
  test("an overset story revealed before its facts are read still has its last frame selected", async () => {
    covers("panel:paged.document-map");
    const proto = CanvasClient.prototype as unknown as {
      elementGeometry: (...args: unknown[]) => Promise<unknown>;
    };
    const geometry = proto.elementGeometry;
    // The facts' geometry read never answers: the facts never come in.
    proto.elementGeometry = () => new Promise(() => {});
    try {
      const h = await mountIssue();
      await until(
        h,
        () => lensRow(h, `story:${OVERSET}`) !== null,
        "the overset story",
      );
      expect(lensRow(h, `story:${OVERSET}`)!.textContent).not.toContain(
        "Last frame",
      );
      await h.click(lensRow(h, `story:${OVERSET}`)!);
      await until(
        h,
        () =>
          h.paged.selection.elementSelection.some(
            (e) => (e as { id?: string }).id === "bf2",
          ),
        "its last frame selected",
      );
      expect(documentMapLens(h.scope)).toBe("stories");
    } finally {
      proto.elementGeometry = geometry;
    }
  });
});
