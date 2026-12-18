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

// Publication setup's Document and Margins and columns sections
// (formerly the Document Setup and Margins and Columns panels):
// schema-driven forms over the `doc` address and the page addresses. Each
// control stages its value; Apply writes what is staged as one batch, one
// undo step. Each control: the exact `set` the batch sends, the model
// reading it back, the field showing it.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { documentUnitStore } from "@paged-media/shell";

import {
  DocumentSetupPanel,
  MarginsColumns,
} from "../../src/panels/pages/document-setup-panel";
import { richScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { conditionsIdml } from "./support/options";

afterEach(unmountAll);

const set = (address: string, path: string, value: unknown) => ({
  op: "set",
  args: { address, path, value },
});

type Sent = { op: string; args: { ops?: Sent[] } };

/** The sets the mutations since `from` carry, a batch opened up. */
function sets(h: PanelHarness<unknown>, from: number): unknown[] {
  return (h.mutations(from) as unknown as Sent[]).flatMap((m) =>
    m.op === "batch" ? (m.args.ops ?? []) : [m],
  );
}

/** The value a field shows: a switch's state, its input's text or its
 *  select's value. */
function shown(h: PanelHarness<unknown>, path: string): string | null {
  const f = h.field(path);
  const sw = f.querySelector('[role="switch"]');
  if (sw) return sw.getAttribute("aria-checked");
  const input = f.querySelector("input");
  if (input) return input.value;
  const select = f.querySelector("select");
  return select ? select.value : null;
}

const button = (h: PanelHarness<unknown>, action: string) =>
  h.root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;

/** Document: Review changes, then Apply changes. */
async function applyDocument(h: PanelHarness<unknown>) {
  await h.click(button(h, "review-staged"));
  await h.click(button(h, "apply-staged"));
  await h.settle();
}

/** Margins and columns: Apply to the target. */
async function applyMargins(h: PanelHarness<unknown>) {
  await h.click(button(h, "apply-staged"));
  await h.settle();
}

const DOC_FIELDS = [
  "facingPages",
  "documentBleedTop",
  "documentBleedBottom",
  "documentBleedInsideOrLeft",
  "documentBleedOutsideOrRight",
  "documentSlugTop",
  "documentSlugBottom",
  "documentSlugInsideOrLeft",
  "documentSlugRightOrOutside",
  "defaultFillColor",
  "defaultStrokeColor",
  "defaultStrokeWeight",
  "activeConditionSet",
];

/** Colour management is the Color section's (Direct Layout 18.05). */
const COLOR_FIELDS = [
  "cmykProfile",
  "rgbPolicy",
  "renderingIntent",
  "blackPointCompensation",
  "useStandardLabForSpots",
  "proofProfile",
  "proofIntent",
  "proofSimulatePaperWhite",
];

describe("Document: states", () => {
  const mount = (document?: "none" | "blank") =>
    mountPanel(DocumentSetupPanel, { id: "paged.publication-setup", document });

  test("a blank document: every section and field, zero bleed and slug; colour management is one link away, units are the editor's", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount("blank");
    for (const path of DOC_FIELDS) expect(h.hasField(path)).toBe(true);
    for (const path of COLOR_FIELDS) expect(h.hasField(path)).toBe(false);
    expect(
      [...h.root.querySelectorAll("[data-options-section]")].map((s) =>
        s.getAttribute("data-options-section"),
      ),
    ).toEqual(["Layout", "Bleed", "Slug", "Defaults", "Conditions"]);
    // Rows the doc schema adds that no section lays out: under More.
    expect(h.view.getByRole("button", { name: "More" })).toBeTruthy();
    for (const path of DOC_FIELDS.slice(1, 9)) {
      expect(shown(h, path)).toBe("0 pt");
    }
    // A blank document is single-sided (engine ADR 1307).
    expect(shown(h, "facingPages")).toBe("false");
    expect(
      h.root.querySelector("[data-color-settings-profile]"),
    ).not.toBeNull();
    expect(
      h.root.querySelector("[data-your-preferences] [data-units-select]"),
    ).not.toBeNull();
    // Nothing staged: nothing to cancel or review.
    expect(button(h, "review-staged").disabled).toBe(true);
    expect(button(h, "cancel-staged").disabled).toBe(true);
  });

  test("no document: the fields read nothing and write nothing", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount("none");
    const from = h.mark();
    for (const path of ["documentBleedTop", "defaultStrokeWeight"]) {
      expect(h.field(path).getAttribute("data-binding-state")).not.toBe(
        "value",
      );
      const input = h.field(path).querySelector("input")!;
      await h.user.type(input, "5{Enter}");
    }
    await h.settle();
    expect(h.mutations(from)).toEqual([]);
  });
});

describe("Document: every control stages, Apply writes the document", () => {
  const mount = () =>
    mountPanel(DocumentSetupPanel, {
      id: "paged.publication-setup",
      scene: richScene,
    });

  for (const path of [
    "documentBleedTop",
    "documentBleedOutsideOrRight",
    "documentSlugTop",
    "documentSlugBottom",
    "defaultStrokeWeight",
  ]) {
    test(`${path}: typing 9 stages it; Apply sets it on the document`, async () => {
      covers("command:paged.file.publicationSetup");
      const h = await mount();
      const before = await h.get("doc", path);
      const from = h.mark();
      await h.typeInto(path, "9");
      expect(h.mutations(from)).toEqual([]);
      expect(await h.get("doc", path)).toEqual(before);
      expect(shown(h, path)).toBe("9 pt");
      await applyDocument(h);
      expect(sets(h, from)).toEqual([
        set("doc", path, { type: "length", value: 9 }),
      ]);
      expect(await h.get("doc", path)).toEqual({ type: "length", value: 9 });
      expect(shown(h, path)).toBe("9 pt");
    });
  }

  test("Defaults: picking Red as the default fill", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    const from = h.mark();
    await h.choose("defaultFillColor", h.scene.red);
    await applyDocument(h);
    // The doc's default colours are text paths (the swatch id), read and
    // written as text.
    expect(sets(h, from)).toEqual([
      set("doc", "defaultFillColor", { type: "text", value: h.scene.red }),
    ]);
    expect(await h.get("doc", "defaultFillColor")).toEqual({
      type: "text",
      value: h.scene.red,
    });
    expect(shown(h, "defaultFillColor")).toBe(h.scene.red);
  });

  test("Facing pages: the switch stages it; Apply lays the pages out again", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    const from = h.mark();
    await h.click(h.field("facingPages").querySelector('[role="switch"]')!);
    expect(h.mutations(from)).toEqual([]);
    expect(shown(h, "facingPages")).toBe("true");
    await applyDocument(h);
    expect(sets(h, from)).toEqual([
      set("doc", "facingPages", { type: "bool", value: true }),
    ]);
    expect(await h.get("doc", "facingPages")).toEqual({
      type: "bool",
      value: true,
    });
  });

  test("Conditions: the active condition set, picked from the document's sets", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mountPanel(DocumentSetupPanel, {
      id: "paged.publication-setup",
      document: conditionsIdml(),
    });
    const options = [
      ...h.field("activeConditionSet").querySelectorAll("option"),
    ].map((o) => o.value);
    expect(options).toContain("ConditionSet/Review");
    const from = h.mark();
    await h.choose("activeConditionSet", "ConditionSet/Review");
    await applyDocument(h);
    expect(sets(h, from)).toEqual([
      set("doc", "activeConditionSet", {
        type: "text",
        value: "ConditionSet/Review",
      }),
    ]);
    expect(await h.get("doc", "activeConditionSet")).toEqual({
      type: "text",
      value: "ConditionSet/Review",
    });
  });

  test("Cancel drops what is staged: the document never changed", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    const from = h.mark();
    await h.typeInto("documentBleedTop", "9");
    await h.typeInto("documentSlugTop", "12");
    expect(
      h.root
        .querySelector("[data-document-setup-panel]")!
        .getAttribute("data-staged"),
    ).toBe("2");
    await h.click(button(h, "cancel-staged"));
    await h.settle();
    expect(h.mutations(from)).toEqual([]);
    expect(shown(h, "documentBleedTop")).toBe("0 pt");
    expect(shown(h, "documentSlugTop")).toBe("0 pt");
  });

  test("two edits applied together are one undo step", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    await h.typeInto("documentBleedTop", "9");
    await h.typeInto("documentSlugTop", "12");
    await applyDocument(h);
    expect(await h.get("doc", "documentSlugTop")).toEqual({
      type: "length",
      value: 12,
    });
    await h.act(() => h.client.undo());
    await h.settle();
    for (const path of ["documentBleedTop", "documentSlugTop"]) {
      expect(await h.get("doc", path)).toEqual({ type: "length", value: 0 });
      expect(shown(h, path)).toBe("0 pt");
    }
  });
});

describe("Margins and columns", () => {
  const mount = () =>
    mountPanel(MarginsColumns, {
      id: "paged.publication-setup",
      scene: richScene,
    });
  const page = (id: string) => `page:${id}`;
  const picker = (h: PanelHarness<unknown>) =>
    h.root.querySelector<HTMLSelectElement>("[data-page-select]")!;

  test("no document: no page to edit, so no fields", async () => {
    covers("command:paged.layout.marginsColumns");
    const h = await mountPanel(MarginsColumns, {
      id: "paged.publication-setup",
      document: "none",
    });
    expect(
      h.root
        .querySelector("[data-margins-columns-panel]")!
        .getAttribute("data-page-targets"),
    ).toBe("0");
    expect(h.hasField("pageMarginTop")).toBe(false);
  });

  test("one page: the picker offers it alone, no range and no All pages", async () => {
    covers("command:paged.layout.marginsColumns");
    const h = await mountPanel(MarginsColumns, {
      id: "paged.publication-setup",
      document: "blank",
    });
    expect([...picker(h).options].map((o) => o.textContent)).toEqual([
      "Page 1",
    ]);
    expect(h.hasField("pageMarginTop")).toBe(true);
  });

  test("two pages: Page 1, Page 2, a range and All pages; page size and master are their own tasks'", async () => {
    covers("command:paged.layout.marginsColumns");
    const h = await mount();
    expect([...picker(h).options].map((o) => o.textContent)).toEqual([
      "Page 1",
      "Page 2",
      "Range of pages",
      "All pages",
    ]);
    expect(picker(h).value).toBe(h.scene.pageId);
    expect(h.hasField("pageBounds")).toBe(false);
    expect(h.hasField("appliedMaster")).toBe(false);
    // A single-sided document's margins are left and right.
    expect(h.field("pageMarginLeft").textContent).toContain("Left");
    expect(h.field("pageMarginRight").textContent).toContain("Right");
  });

  for (const [path, text, value] of [
    ["pageMarginTop", "18", 18],
    ["pageMarginBottom", "20", 20],
    ["pageMarginLeft", "24", 24],
    ["pageMarginRight", "30", 30],
    ["pageColumnGutter", "6", 6],
  ] as const) {
    test(`${path}: typing ${text} stages it; Apply sets it on the page`, async () => {
      covers("command:paged.layout.marginsColumns");
      const h = await mount();
      const from = h.mark();
      await h.typeInto(path, text);
      expect(h.mutations(from)).toEqual([]);
      await applyMargins(h);
      expect(sets(h, from)).toEqual([
        set(page(h.scene.pageId), path, { type: "length", value }),
      ]);
      expect(await h.get(page(h.scene.pageId), path)).toEqual({
        type: "length",
        value,
      });
      expect(shown(h, path)).toBe(`${value} pt`);
    });
  }

  test("pageColumnCount: typing 3 gives the page three columns", async () => {
    covers("command:paged.layout.marginsColumns");
    const h = await mount();
    const from = h.mark();
    await h.typeInto("pageColumnCount", "3");
    await applyMargins(h);
    const sent = sets(h, from) as Array<{
      args: { address: string; path: string; value: { value: number } };
    }>;
    expect(sent).toHaveLength(1);
    expect(sent[0]!.args.address).toBe(page(h.scene.pageId));
    expect(sent[0]!.args.path).toBe("pageColumnCount");
    expect(sent[0]!.args.value.value).toBe(3);
    expect(shown(h, "pageColumnCount")).toBe("3");
  });

  test("Page 2 picked: Apply writes the second page only", async () => {
    covers("command:paged.layout.marginsColumns");
    const h = await mount();
    await h.choose(picker(h), h.scene.page2Id);
    const from = h.mark();
    await h.typeInto("pageMarginTop", "50");
    expect(button(h, "apply-staged").textContent).toBe("Apply to page 2");
    await applyMargins(h);
    expect(sets(h, from)).toEqual([
      set(page(h.scene.page2Id), "pageMarginTop", {
        type: "length",
        value: 50,
      }),
    ]);
    expect(await h.get(page(h.scene.page2Id), "pageMarginTop")).toEqual({
      type: "length",
      value: 50,
    });
  });

  test("All pages: one edit is one batch over every page, one undo restores both", async () => {
    covers("command:paged.layout.marginsColumns");
    const h = await mount();
    const before = await h.get(page(h.scene.pageId), "pageMarginTop");
    await h.choose(picker(h), "__all__");
    expect(
      h.root
        .querySelector("[data-margins-columns-panel]")!
        .getAttribute("data-page-targets"),
    ).toBe("2");
    expect(h.root.querySelector("[data-margins-affected]")!.textContent).toBe(
      "Applies to 2 pages",
    );
    const from = h.mark();
    await h.typeInto("pageMarginTop", "40");
    // The target holds while a value is staged.
    expect(picker(h).disabled).toBe(true);
    expect(button(h, "apply-staged").textContent).toBe("Apply to 2 pages");
    await applyMargins(h);
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          ops: [
            set(page(h.scene.pageId), "pageMarginTop", {
              type: "length",
              value: 40,
            }),
            set(page(h.scene.page2Id), "pageMarginTop", {
              type: "length",
              value: 40,
            }),
          ],
        },
      },
    ] as never);
    expect(picker(h).disabled).toBe(false);
    await h.act(() => h.client.undo());
    for (const id of [h.scene.pageId, h.scene.page2Id]) {
      expect(await h.get(page(id), "pageMarginTop")).toEqual(before);
    }
  });

  // An unset margin: the page address read null and the panel showed its
  // schema default (36 pt), while the document's pages collection, which
  // the page list and the document map read, said 0 pt for the same page.
  // Fixed: the page reads the margins it is laid out with (0 pt, 1 column).
  test("PN-203: the section's margin and the pages collection agree for the same page", async () => {
    covers("command:paged.layout.marginsColumns");
    const h = await mount();
    const pages = (await h.client.collection("pages")) as Array<{
      selfId: string;
      marginTopPt: number;
      columnCount: number;
    }>;
    const first = pages.find((p) => p.selfId === h.scene.pageId)!;
    expect(shown(h, "pageMarginTop")).toBe(`${first.marginTopPt} pt`);
    expect(await h.get(page(h.scene.pageId), "pageColumnCount")).toEqual({
      type: "length",
      value: first.columnCount,
    });
  });

  // UX audit F-39 (fixed, ADR 245): a typed unit was not converted, "10mm"
  // was written as 10 pt.
  test("PN-204 (UX F-39): a margin typed as 10mm is set as 28.35 pt", async () => {
    covers("command:paged.layout.marginsColumns");
    const h = await mount();
    const from = h.mark();
    await h.typeInto("pageMarginTop", "10mm");
    await applyMargins(h);
    const sent = sets(h, from) as Array<{ args: { value: { value: number } } }>;
    expect(sent).toHaveLength(1);
    expect(sent[0]!.args.value.value).toBeCloseTo(28.35, 1);
  });
});

// Editor ADR 245: one document unit for every geometry length.
describe("document units", () => {
  afterEach(() => {
    localStorage.clear();
  });
  const margins = () =>
    mountPanel(MarginsColumns, {
      id: "paged.publication-setup",
      scene: richScene,
    });

  test("the Units row (your preference, not the publication's) picks the unit the margins read in", async () => {
    covers("command:paged.file.publicationSetup");
    covers("setting:paged.units");
    const setup = await mountPanel(DocumentSetupPanel, {
      id: "paged.publication-setup",
      scene: richScene,
    });
    const units = setup.root.querySelector<HTMLSelectElement>(
      "[data-units-select]",
    )!;
    expect(units.value).toBe("pt");
    await setup.choose(units, "mm");
    expect(documentUnitStore(setup.scope).get()).toBe("mm");
    expect(localStorage.getItem("paged.units")).toBe("mm");
    expect(setup.mutations()).toEqual([]);
    const h = await margins();
    await h.typeInto("pageMarginTop", "36pt");
    expect(shown(h, "pageMarginTop")).toBe("12.7 mm");
  });

  test("in a millimetre document a bare number is millimetres", async () => {
    covers("command:paged.layout.marginsColumns");
    // The page's stored choice; the editor reads it as it mounts.
    localStorage.setItem("paged.units", "mm");
    const h = await margins();
    const from = h.mark();
    await h.typeInto("pageMarginTop", "10");
    await applyMargins(h);
    const sent = sets(h, from) as Array<{ args: { value: { value: number } } }>;
    expect(sent).toHaveLength(1);
    expect(sent[0]!.args.value.value).toBeCloseTo(28.35, 1);
  });
});
