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

// The document map's headings (paged.document-map, Structure lens; Direct
// Layout 22.14, which retired the Outline panel into it): each heading by
// its level, title and folio; a search keeps a repeated title's section;
// a click goes by the heading's anchor, so a page inserted before it moves
// the destination with it; an empty document says how headings are made.

import { afterEach, describe, expect, test } from "bun:test";
import { covers, storedZip } from "@paged-media/test-kit";
import type { PageSummary } from "@paged-media/client";

import { DocumentMapPanel } from "../../src/panels/pages/document-map-panel";
import { setDocumentMapLens } from "../../src/panels/pages/document-map-lens";
import { fitCamera, layoutPages } from "../../src/ui/layout";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { cameraLandsOn, withViewport } from "./support/structure";

afterEach(unmountAll);

const NS =
  'xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** A document of one page per entry, each with a text frame whose story
 *  is that page's headings ([level, title]). */
function headingsIdml(
  pages: ReadonlyArray<ReadonlyArray<readonly [number, string]>>,
): Uint8Array {
  const bounds = "0 0 792 612";
  const frame = (i: number) =>
    `<TextFrame Self="tf${i}" ParentStory="st${i}" ContentType="TextType" ItemTransform="1 0 0 1 0 0">` +
    `<Properties><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray>` +
    [
      [72, 72],
      [540, 72],
      [540, 720],
      [72, 720],
    ]
      .map(
        ([x, y]) =>
          `<PathPointType Anchor="${x} ${y}" LeftDirection="${x} ${y}" RightDirection="${x} ${y}"/>`,
      )
      .join("") +
    `</PathPointArray></GeometryPathType></PathGeometry></Properties></TextFrame>`;
  const para = (level: number, text: string, br: boolean) =>
    `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/Heading ${level}">` +
    `<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/$ID/[No character style]">` +
    `<Content>${text}</Content>${br ? "<Br/>" : ""}</CharacterStyleRange></ParagraphStyleRange>`;
  const files = pages.flatMap((headings, i) => [
    {
      name: `Spreads/Spread_p${i}.xml`,
      data:
        XML +
        `<idPkg:Spread ${NS}>\n<Spread Self="p${i}-spread" PageCount="1" ItemTransform="1 0 0 1 0 0">\n` +
        `<Page Self="p${i}" GeometricBounds="${bounds}" ItemTransform="1 0 0 1 0 0" AppliedMaster="um"/>\n` +
        frame(i) +
        `\n</Spread>\n</idPkg:Spread>`,
    },
    {
      name: `Stories/Story_st${i}.xml`,
      data:
        XML +
        `<idPkg:Story ${NS}><Story Self="st${i}">` +
        headings
          .map(([level, text], j) => para(level, text, j < headings.length - 1))
          .join("") +
        `</Story></idPkg:Story>`,
    },
  ]);
  const designmap =
    XML +
    `<Document ${NS} Self="d" StoryList="${pages.map((_, i) => `st${i}`).join(" ")}" Name="headings.indd">\n` +
    `<idPkg:Styles src="Resources/Styles.xml"/>\n` +
    `<idPkg:MasterSpread src="MasterSpreads/MasterSpread_um.xml"/>\n` +
    pages
      .map((_, i) => `<idPkg:Spread src="Spreads/Spread_p${i}.xml"/>\n`)
      .join("") +
    pages
      .map((_, i) => `<idPkg:Story src="Stories/Story_st${i}.xml"/>\n`)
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
    ...files,
  ]);
}

/** The brief's outline, one page each, scaled down. */
const OUTLINE = [
  [
    [1, "Material studies"],
    [2, "The shape of paper"],
  ],
  [[2, "In the studio"]],
  [[1, "Printmaking"]],
  [[2, "Ink and pressure"]],
  [[2, "In the studio"]],
] as const;

type H = PanelHarness<unknown>;

async function mount(document: Uint8Array | "blank" = headingsIdml(OUTLINE)) {
  const h = await mountPanel(DocumentMapPanel, {
    id: "paged.document-map",
    document,
  });
  await h.act(() => setDocumentMapLens(h.scope, "structure"));
  return h as H;
}

const headingRows = (h: H) =>
  [
    ...h.root.querySelectorAll<HTMLButtonElement>(
      '[data-lens-body="structure"] [data-lens-row^="heading:"]',
    ),
  ].map((b) => ({
    id: b.getAttribute("data-lens-row")!.slice("heading:".length),
    text: b.textContent,
    level: b.getAttribute("data-heading-level"),
    name: b.getAttribute("aria-label"),
    current: b.getAttribute("aria-current"),
  }));
const row = (h: H, id: string) =>
  h.root.querySelector<HTMLButtonElement>(`[data-lens-row="heading:${id}"]`)!;

async function until(h: H, ok: () => boolean, what: string) {
  for (let i = 0; i < 100; i++) {
    await h.settle();
    if (ok()) return;
    await h.act(() => new Promise((r) => setTimeout(r, 20)));
  }
  throw new Error(`never: ${what}`);
}

/** The folio the engine gives the page at 0-based `index`. */
async function folioOf(h: H, index: number): Promise<string> {
  const pages = (await h.client.collection("pages")) as PageSummary[];
  const p = pages.find((x) => x.index === index + 1);
  return p?.name ? p.name : String(index + 1);
}

describe("Document map: headings (Direct Layout 22.14)", () => {
  test("each heading with its level, title and folio, in reading order", async () => {
    covers("panel:paged.document-map");
    const h = await mount();
    await until(h, () => headingRows(h).length === 6, "the headings");
    const rows = headingRows(h);
    expect(rows.map((r) => [r.level, r.text])).toEqual([
      ["1", `Material studiesp. ${await folioOf(h, 0)}`],
      ["2", `The shape of paperp. ${await folioOf(h, 0)}`],
      ["2", `In the studiop. ${await folioOf(h, 1)}`],
      ["1", `Printmakingp. ${await folioOf(h, 2)}`],
      ["2", `Ink and pressurep. ${await folioOf(h, 3)}`],
      ["2", `In the studiop. ${await folioOf(h, 4)}`],
    ]);
    expect(rows[5]!.name).toBe(
      `Level 2 heading In the studio, in Printmaking, page ${await folioOf(h, 4)}`,
    );
    // No raw anchor in what a reader sees.
    for (const r of rows) expect(r.text).not.toContain("h:");
  });

  test("a search keeps a repeated title's section", async () => {
    covers("panel:paged.document-map");
    const h = await mount();
    await until(h, () => headingRows(h).length === 6, "the headings");
    await h.typeInto(
      h.root.querySelector<HTMLInputElement>("[data-document-map-search]")!,
      "studio",
    );
    // Each “In the studio” under its own section's row, and named with it.
    const found = headingRows(h);
    expect(found.map((r) => [r.level, r.text?.replace(/p\. .*$/, "")])).toEqual(
      [
        ["1", "Material studies"],
        ["2", "In the studio"],
        ["1", "Printmaking"],
        ["2", "In the studio"],
      ],
    );
    expect(found[1]!.name).toMatch(
      /^Level 2 heading In the studio, in Material studies,/,
    );
    expect(found[3]!.name).toMatch(
      /^Level 2 heading In the studio, in Printmaking,/,
    );
  });

  test("a top-level heading opens and closes what is under it, in a search too", async () => {
    covers("panel:paged.document-map");
    const h = await mount();
    await until(h, () => headingRows(h).length === 6, "the headings");
    const material = headingRows(h)[0]!;
    const branch = () =>
      h.root.querySelector<HTMLButtonElement>(
        `[data-lens-branch="${material.id}"]`,
      )!;
    expect(branch().getAttribute("aria-expanded")).toBe("true");
    await h.click(branch());
    expect(branch().getAttribute("aria-expanded")).toBe("false");
    expect(headingRows(h).map((r) => r.text?.replace(/p\. .*$/, ""))).toEqual([
      "Material studies",
      "Printmaking",
      "Ink and pressure",
      "In the studio",
    ]);
    // What the reader closed stays closed in a search; its row stays as
    // the place the match is under.
    await h.typeInto(
      h.root.querySelector<HTMLInputElement>("[data-document-map-search]")!,
      "studio",
    );
    expect(headingRows(h).map((r) => r.text?.replace(/p\. .*$/, ""))).toEqual([
      "Material studies",
      "Printmaking",
      "In the studio",
    ]);
  });

  test("no headings: the lens says how a paragraph becomes one", async () => {
    covers("panel:paged.document-map");
    const h = await mount("blank");
    await h.settle();
    expect(
      h.root.querySelector("[data-lens-no-headings]")?.textContent,
    ).toContain("paragraph style says Heading or Title");
  });

  test("DL-22.14 — the second “In the studio”: visited, a page inserted before Printmaking, and going to it again lands in its section on its new page", async () => {
    covers("panel:paged.document-map");
    const h = await mount();
    await withViewport(h, [800, 600]);
    await until(h, () => headingRows(h).length === 6, "the headings");
    const second = headingRows(h)[5]!;
    const printmaking = headingRows(h)[3]!;
    const was = await folioOf(h, 4);

    // Visit it: the camera on its page, the caret at its paragraph, the
    // row marked as where the reader is.
    const from = h.mark();
    await h.click(row(h, second.id));
    await cameraLandsOn(
      h,
      fitCamera(800, 600, layoutPages(h.handle!.pageSizesPt)[4]!),
    );
    await until(
      h,
      () => h.paged.contentSelection.contentSelection?.storyId === "st4",
      "the caret in the heading",
    );
    expect(h.paged.contentSelection.contentSelection).toMatchObject({
      storyId: "st4",
      start: 0,
      end: 0,
    });
    expect(row(h, second.id).getAttribute("aria-current")).toBe("location");
    expect(h.mutations(from)).toEqual([]);

    // A page before Printmaking.
    await h.mutate({
      op: "insertPage",
      args: { afterPageId: h.handle!.pageIds[1], masterId: null },
    } as never);
    await until(
      h,
      () => h.paged.document.handle?.pageIds.length === 6,
      "the page list followed",
    );
    const moved = await folioOf(h, 5);
    expect(moved).not.toBe(was);
    await until(
      h,
      () => (row(h, second.id)?.textContent ?? "").endsWith(`p. ${moved}`),
      "the heading's new folio",
    );
    // Still under Printmaking, which moved with it.
    expect(row(h, second.id).getAttribute("aria-label")).toBe(
      `Level 2 heading In the studio, in Printmaking, page ${moved}`,
    );
    expect(row(h, printmaking.id).textContent).toBe(
      `Printmakingp. ${await folioOf(h, 3)}`,
    );

    // Going to it again lands on its page now: the sixth.
    await h.click(row(h, second.id));
    await cameraLandsOn(
      h,
      fitCamera(
        800,
        600,
        layoutPages(h.paged.document.handle!.pageSizesPt)[5]!,
      ),
    );
    expect(h.paged.contentSelection.contentSelection).toMatchObject({
      storyId: "st4",
      start: 0,
    });
  });
});
