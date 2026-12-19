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

// Fonts (paged.fonts; the brief's 17.07): the faces the text asks for as
// the engine resolves them. A substituted face is listed first, under
// Needs attention, with its substitute and run count and the one remedy
// the host has (Load face…, a document font); every other face under
// Resolved faces. Used / Substituted filter in the panel only. A face's
// pages and first use (engine ADR 1394) take the user to it; Replace… sets
// every use in a face that resolves, in one undo step. Declared lists the
// file's font list (the `declaredFonts` lookup, engine ADR 1500).

import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildFixtureIdml, covers, textFrame } from "@paged-media/test-kit";
import type { FontSummary } from "@paged-media/client";

import { pageDoorsOf } from "../../src/plugins/plugin-pages";
import { FontsPanel } from "../../src/panels/type/fonts-panel";
import type { SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { rows, structureIdml, STRUCTURE } from "./support/structure";

afterEach(unmountAll);

const INTER = join(import.meta.dir, "../../public/fonts/Inter.ttf");
const INTER_ITALIC = join(
  import.meta.dir,
  "../../public/fonts/Inter-Italic.ttf",
);

const mount = (document: "none" | "blank" | Uint8Array = structureIdml()) =>
  mountPanel(FontsPanel, { id: "paged.fonts", document });

const tab = (root: Element, name: string) =>
  root.querySelector<HTMLButtonElement>(`[data-font-filter="${name}"]`)!;

const interBytes = () => new Uint8Array(readFileSync(INTER));

async function registerInter(h: PanelHarness<unknown>): Promise<void> {
  await h.act(() => h.client.registerFont("Inter", interBytes()));
}

/** The faces under Needs attention, by name. */
const needing = (root: Element) =>
  [...root.querySelectorAll<HTMLElement>("[data-font-face-missing]")].map((r) =>
    r.getAttribute("data-font-face-missing"),
  );

/** What the engine says of `family`'s first face. */
async function faceOf(h: PanelHarness<unknown>, family: string) {
  const fonts = (await h.client.collection("fonts")) as FontSummary[];
  return fonts.find((f) => f.family === family)?.faces?.[0] ?? null;
}

const runs = (n: number) => `${n} ${n === 1 ? "run" : "runs"}`;

describe("Fonts panel: states", () => {
  test("no document: the empty state, Used active", async () => {
    covers("panel:paged.fonts");
    const h = await mount("none");
    expect(h.root.querySelector("[data-empty-fonts]")?.textContent).toBe(
      "No fonts in use. The faces the text asks for are listed here.",
    );
    expect(tab(h.root, "used").getAttribute("data-active")).toBe("true");
    expect(h.root.querySelector("[data-font-find]")).toBeNull();
  });

  test("Declared, for a document with no font list: says so", async () => {
    covers("panel:paged.fonts");
    const h = await mount("blank");
    await h.click(tab(h.root, "declared"));
    for (let i = 0; i < 40; i++) {
      if (h.root.querySelector('[data-fonts-declared="none"]')) break;
      await h.settle();
    }
    expect(
      h.root.querySelector('[data-fonts-declared="none"]')?.textContent,
    ).toContain("This document declares no fonts.");
    expect(tab(h.root, "declared").getAttribute("data-active")).toBe("true");
  });

  test("a missing family: under Needs attention, Unavailable, with its substitute and runs", async () => {
    covers("panel:paged.fonts");
    const h = await mount();
    expect(needing(h.root)).toEqual([STRUCTURE.font]);
    const row = h.root.querySelector<HTMLElement>(
      `[data-font-face-missing="${STRUCTURE.font}"]`,
    )!;
    expect(row.textContent).toContain("Unavailable");
    const face = await faceOf(h, STRUCTURE.font);
    expect(face?.substituted).toBe(true);
    expect(row.textContent).toContain(runs(face!.runs));
    expect(row.querySelector("[data-font-substitute]")?.textContent).toBe(
      face!.resolvedFamily
        ? `Temporary substitute · ${[face!.resolvedFamily, face!.resolvedStyle].filter(Boolean).join(" ")}`
        : "No substitute face: the text is not set.",
    );
    expect(
      tab(h.root, "substituted").querySelector("[data-missing-count]")
        ?.textContent,
    ).toBe("1");
    expect(rows(h.root)).toEqual([]);
  });

  test("a resolved family: under Resolved faces, no Needs attention, no count", async () => {
    covers("panel:paged.fonts");
    const h = await mountPanel(FontsPanel, {
      id: "paged.fonts",
      document: structureIdml({ font: "Inter" }),
    });
    await registerInter(h);
    const face = await faceOf(h, "Inter");
    // Its runs and the pages they are on (one page here).
    expect(face!.pages).toEqual([STRUCTURE.page1]);
    expect(rows(h.root).map((r) => [r.primary, r.secondary])).toEqual([
      ["Inter", `${runs(face!.runs)} on 1 page`],
    ]);
    expect(needing(h.root)).toEqual([]);
    expect(h.root.querySelector("[data-missing-count]")).toBeNull();
  });
});

describe("Fonts panel: filters and find", () => {
  test("Substituted shows only the faces that need attention, and says so when there are none", async () => {
    covers("panel:paged.fonts");
    const h = await mountPanel(FontsPanel, {
      id: "paged.fonts",
      document: structureIdml({ font: "Inter" }),
    });
    await h.click(tab(h.root, "substituted"));
    expect(tab(h.root, "substituted").getAttribute("data-active")).toBe("true");
    expect(needing(h.root)).toEqual(["Inter"]);
    await registerInter(h);
    expect(
      h.root.querySelector("[data-fonts-missing-empty]")?.textContent,
    ).toBe("No substituted faces: every face the text asks for resolved.");
    expect(rows(h.root)).toEqual([]);
  });

  test("Find a family or face narrows the list; nothing found says so", async () => {
    covers("panel:paged.fonts");
    const h = await mount();
    const find = h.root.querySelector<HTMLInputElement>("[data-font-find]")!;
    expect(find.placeholder).toBe("Find a family or face");
    await h.user.type(find, "missing");
    expect(needing(h.root)).toEqual([STRUCTURE.font]);
    await h.user.clear(find);
    await h.user.type(find, "Garamond");
    expect(
      h.root.querySelector("[data-font-no-match] [data-no-results-message]")
        ?.textContent,
    ).toBe("No family or face matches “Garamond”.");
  });

  test("the filters work in the panel only: nothing is sent to the engine", async () => {
    covers("panel:paged.fonts");
    const h = await mount();
    const from = h.mark();
    for (const name of ["substituted", "used"]) {
      await h.click(tab(h.root, name));
    }
    expect(h.mutations(from)).toEqual([]);
  });
});

describe("Fonts panel: remedies", () => {
  test("Load face… gives the document the missing face; it resolves and the text is not touched", async () => {
    covers("panel:paged.fonts");
    const h = await mountPanel(FontsPanel, {
      id: "paged.fonts",
      document: structureIdml({ font: "Inter" }),
    });
    expect(needing(h.root)).toEqual(["Inter"]);
    const from = h.mark();
    await h.click(
      h.root.querySelector('[data-cockpit-action="font-load-face:Inter"]')!,
    );
    const input = h.root.querySelector<HTMLInputElement>("[data-font-file]")!;
    await h.user.upload(
      input,
      new File([interBytes()], "Inter.ttf", { type: "font/ttf" }),
    );
    await h.settle();
    expect(needing(h.root)).toEqual([]);
    expect(rows(h.root).map((r) => r.primary)).toEqual(["Inter"]);
    expect(h.root.querySelector("[data-font-load-outcome]")?.textContent).toBe(
      "Inter loaded.",
    );
    expect(h.mutations(from)).toEqual([]);
    expect((await faceOf(h, "Inter"))?.substituted).toBe(false);
  });

  test("Recheck reads the faces again", async () => {
    covers("panel:paged.fonts");
    const h = await mount();
    const client = h.client as unknown as {
      collection(name: string): Promise<unknown[]>;
    };
    const real = client.collection.bind(h.client);
    let reads = 0;
    client.collection = (name: string) => {
      if (name === "fonts") reads++;
      return real(name);
    };
    await h.click(
      h.root.querySelector('[data-cockpit-action="fonts-recheck"]')!,
    );
    expect(reads).toBe(1);
    expect(needing(h.root)).toEqual([STRUCTURE.font]);
  });
});

describe("Fonts panel: a read that fails", () => {
  test("is no empty list: it says what could not be read, and Retry reads again", async () => {
    covers("panel:paged.fonts");
    const h = await mount();
    expect(needing(h.root)).toEqual([STRUCTURE.font]);
    // The next read of the fonts fails (the engine not answering).
    const client = h.client as unknown as {
      collection(name: string): Promise<unknown[]>;
    };
    const real = client.collection.bind(h.client);
    let failing = true;
    client.collection = (name: string) =>
      failing && name === "fonts"
        ? Promise.reject(new Error("the engine is not answering"))
        : real(name);
    // A registered font makes the panel read again.
    await registerInter(h);
    expect(
      h.root
        .querySelector("[data-fonts-panel]")
        ?.getAttribute("data-fonts-panel"),
    ).toBe("failed");
    expect(h.root.querySelector("[data-empty-fonts]")).toBeNull();
    expect(
      h.root.querySelector("[data-panel-load-failed]")?.textContent,
    ).toContain("The document's fonts could not be read.");
    expect(
      h.root.querySelector("[data-panel-load-failed]")?.textContent,
    ).toContain("the engine is not answering");
    failing = false;
    await h.click(h.root.querySelector("[data-panel-retry]")!);
    expect(
      h.root
        .querySelector("[data-fonts-panel]")
        ?.getAttribute("data-fonts-panel"),
    ).toBe("ready");
    expect(needing(h.root)).toEqual([STRUCTURE.font]);
  });
});

describe("Fonts panel: findings", () => {
  // useCollection re-read on mutation / undo / redo / script / load, not
  // on fontRegistered: a family the user just supplied still read
  // "missing" until something else edited the document.
  test("PN-106: registering a missing family's font updates the list at once", async () => {
    covers("panel:paged.fonts");
    const h = await mountPanel(FontsPanel, {
      id: "paged.fonts",
      document: structureIdml({ font: "Inter" }),
    });
    expect(needing(h.root)).toEqual(["Inter"]);
    await registerInter(h);
    expect(needing(h.root)).toEqual([]);
    expect(rows(h.root).map((r) => r.primary)).toEqual(["Inter"]);
  });
});

// Issue 04: fourteen pages; the feature on page 6 and the note on page 14
// set passages in Newsreader Italic, which this machine does not have; the
// rest is set in Inter, the editor's default face, which also stands in for
// the missing one.
const ISSUE_PAGES = Array.from({ length: 14 }, (_, i) => `p${i + 1}`);
const regular = (text: string) => ({
  text,
  characterAttrs: `AppliedFont="Inter" FontStyle="Regular" PointSize="12"`,
});
const italic = (text: string) => ({
  text,
  characterAttrs: `AppliedFont="Newsreader" FontStyle="Italic" PointSize="12"`,
});
/** The issue's font list as InDesign saved it: Inter, Newsreader Italic
 *  (not available then either) and Minion Pro, which no text uses. */
const ISSUE_FONTS =
  `<FontFamily Self="ff1" Name="Inter"><Font Self="ff1a" FontFamily="Inter" Name="Inter Regular" PostScriptName="Inter-Regular" Status="Installed" FontStyleName="Regular" FontType="TrueType"/></FontFamily>` +
  `<FontFamily Self="ff2" Name="Newsreader"><Font Self="ff2a" FontFamily="Newsreader" Name="Newsreader Italic" PostScriptName="Newsreader-Italic" Status="NotAvailable" FontStyleName="Italic" FontType="OpenTypeCFF"/></FontFamily>` +
  `<FontFamily Self="ff3" Name="Minion Pro"><Font Self="ff3a" FontFamily="Minion Pro" Name="Minion Pro Regular" PostScriptName="MinionPro-Regular" Status="Installed" FontStyleName="Regular" FontType="OpenTypeCFF"/></FontFamily>`;

const issueIdml = () =>
  buildFixtureIdml({
    name: "Issue 04",
    fonts: ISSUE_FONTS,
    pages: ISSUE_PAGES.map((id) => ({
      id,
      items:
        id === "p6"
          ? [textFrame("tfFeature", [72, 72, 400, 540], "uFeature")]
          : id === "p14"
            ? [textFrame("tfNote", [72, 72, 400, 540], "uNote")]
            : [],
    })),
    stories: [
      {
        id: "uFeature",
        paragraphs: [
          regular("The shape of paper"),
          italic("A crease remembers the hand that made it."),
          regular("Fold the sheet once."),
          italic("Then fold it again."),
        ],
      },
      {
        id: "uNote",
        paragraphs: [regular("Notes"), italic("Paper keeps its folds.")],
      },
    ],
  });

/** The issue, opened as the editor opens a file: with its default face
 *  (Inter), which sets the text whose face is missing. */
const issueScene: SceneBuilder<undefined> = async ({ client }) => {
  await client.loadDocument(issueIdml(), interBytes());
  return undefined;
};

/** Each story's runs as stored: their font and style. */
async function runFonts(h: PanelHarness<unknown>) {
  const out: Array<[string, string | undefined, string | undefined]> = [];
  for (const storyId of ["uFeature", "uNote"]) {
    const reply = await h.client.send({
      kind: "requestStoryContent",
      payload: { storyId },
    });
    if (reply.kind !== "storyContentResult" || !reply.payload.content)
      throw new Error("no story");
    for (const p of reply.payload.content.paragraphs)
      for (const r of p.runs) out.push([r.text, r.font, r.fontStyle]);
  }
  return out;
}

async function until(
  h: PanelHarness<unknown>,
  ok: () => boolean,
  what: string,
): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (ok()) return;
    await h.settle();
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`waited for ${what}`);
}

describe("Fonts panel: where a missing face is used", () => {
  test("DL-17.07 — Import a file with Newsreader Italic missing: follow the font warning to page 6, load the face and recheck; both affected pages resolve without changing the saved font name", async () => {
    covers("panel:paged.fonts");
    const h = await mountPanel(FontsPanel, {
      id: "paged.fonts",
      document: issueIdml(),
      scene: issueScene,
    });
    const before = await runFonts(h);
    // The warning: Newsreader Italic, unavailable, on pages 6 and 14.
    expect(needing(h.root)).toEqual(["Newsreader Italic"]);
    const row = h.root.querySelector<HTMLElement>(
      '[data-font-face-missing="Newsreader Italic"]',
    )!;
    expect(row.getAttribute("data-font-face-pages")).toBe("p6 p14");
    expect(
      row
        .querySelector("[data-font-affected-pages]")
        ?.getAttribute("data-font-affected-pages"),
    ).toBe("p6 and p14");
    expect(row.textContent).toContain("Unavailable");
    expect(row.textContent).toContain("3 runs on 2 pages");
    // Its stand-in, and the faces that resolve.
    expect(row.querySelector("[data-font-substitute]")?.textContent).toBe(
      "Temporary substitute · Inter Regular",
    );
    expect(rows(h.root).map((r) => r.primary)).toEqual(["Inter Regular"]);

    // Locate first use: the camera goes to the first italic passage, on
    // page 6, and selects it.
    const revealed: Array<{ storyId: string; start: number; end: number }> = [];
    pageDoorsOf(h.scope).setTextReveal(async (range, select) => {
      expect(select).toBe(true);
      revealed.push(range);
      return true;
    });
    const from = h.mark();
    await h.click(
      h.root.querySelector(
        '[data-cockpit-action="font-locate:Newsreader Italic"]',
      )!,
    );
    await until(h, () => revealed.length === 1, "the first use shown");
    const first = revealed[0]!;
    expect(first.storyId).toBe("uFeature");
    const caret = await h.client.caretGeometry({
      storyId: first.storyId,
      start: first.start,
      end: first.start,
    });
    expect(String(caret?.pageId)).toBe("p6");
    // The selected character is the italic passage's first.
    const selected = await h.client.selectionGeometry(first);
    expect(selected.length).toBeGreaterThan(0);
    expect(h.root.querySelector("[data-font-load-outcome]")?.textContent).toBe(
      "Showing the first use of Newsreader Italic.",
    );

    // Load the face (the bundled italic stands in for Newsreader's file)
    // and recheck.
    await h.click(
      h.root.querySelector(
        '[data-cockpit-action="font-load-face:Newsreader Italic"]',
      )!,
    );
    await h.user.upload(
      h.root.querySelector<HTMLInputElement>("[data-font-file]")!,
      new File(
        [new Uint8Array(readFileSync(INTER_ITALIC))],
        "Inter-Italic.ttf",
        {
          type: "font/ttf",
        },
      ),
    );
    await h.settle();
    await h.click(
      h.root.querySelector('[data-cockpit-action="fonts-recheck"]')!,
    );
    // Both pages resolve: nothing needs attention, the face is listed as
    // resolved, still on pages 6 and 14.
    expect(needing(h.root)).toEqual([]);
    expect(rows(h.root).map((r) => [r.primary, r.secondary])).toEqual([
      ["Inter Regular", "3 runs on 2 pages"],
      ["Newsreader Italic", "3 runs on 2 pages"],
    ]);
    const fonts = (await h.client.collection("fonts")) as FontSummary[];
    const face = fonts
      .find((f) => f.family === "Newsreader")!
      .faces!.find((f) => f.requestedStyle === "Italic")!;
    expect(face.substituted).toBe(false);
    expect(face.pages).toEqual(["p6", "p14"]);
    // The text still asks for Newsreader Italic: nothing was written.
    expect(h.mutations(from)).toEqual([]);
    expect(await runFonts(h)).toEqual(before);
    expect(
      before.filter(
        ([, font, style]) => font === "Newsreader" && style === "Italic",
      ),
    ).toHaveLength(3);

    // Declared: the file's font list, Minion Pro too, which no text uses,
    // each with its PostScript name and the status InDesign saved.
    await h.click(tab(h.root, "declared"));
    await until(
      h,
      () =>
        h.root
          .querySelector("[data-fonts-declared]")
          ?.getAttribute("data-fonts-declared") === "ready",
      "the declared fonts",
    );
    const declared = [
      ...h.root.querySelectorAll<HTMLElement>("[data-font-declared]"),
    ].map((r) => [
      r.getAttribute("data-font-declared"),
      r.querySelector("[data-font-declared-ps]")?.textContent,
      r.querySelector("[data-font-declared-status]")?.textContent,
    ]);
    expect(declared).toEqual([
      [
        "Inter Regular",
        "Inter-Regular",
        "When saved: Installed · Available in this editor",
      ],
      [
        "Newsreader Italic",
        "Newsreader-Italic",
        "When saved: Not available · Available in this editor",
      ],
      [
        "Minion Pro Regular",
        "MinionPro-Regular",
        "When saved: Installed · Not available in this editor",
      ],
    ]);
  });

  test("an affected page goes to that page", async () => {
    covers("panel:paged.fonts");
    const h = await mountPanel(FontsPanel, {
      id: "paged.fonts",
      document: issueIdml(),
      scene: issueScene,
    });
    const went: string[] = [];
    pageDoorsOf(h.scope).setPageGoTo((id) => {
      went.push(id);
      return true;
    });
    await h.click(h.root.querySelector('[data-font-page="p14"]')!);
    expect(went).toEqual(["p14"]);
  });

  test("Replace… offers only faces that resolve, names the pages it sets anew, and replaces every use in one undo step", async () => {
    covers("panel:paged.fonts");
    const h = await mountPanel(FontsPanel, {
      id: "paged.fonts",
      document: issueIdml(),
      scene: issueScene,
    });
    const before = await runFonts(h);
    await h.click(
      h.root.querySelector(
        '[data-cockpit-action="font-replace:Newsreader Italic"]',
      )!,
    );
    const form = () =>
      h.root.querySelector<HTMLElement>(
        '[data-font-replace="Newsreader Italic"]',
      )!;
    // Only Inter Regular resolves.
    expect(
      [
        ...form().querySelectorAll<HTMLOptionElement>(
          "[data-font-replace-with] option",
        ),
      ].map((o) => o.textContent),
    ).toEqual(["Inter Regular"]);
    // The dry run: nothing written yet.
    const from = h.mark();
    await until(
      h,
      () =>
        form()
          .querySelector("[data-font-replace-preview]")
          ?.getAttribute("data-font-replace-preview") === "ready",
      "the dry run",
    );
    expect(h.mutations(from)).toEqual([]);
    const pagesAnew = form()
      .querySelector("[data-font-replace-preview]")!
      .getAttribute("data-font-replace-pages");
    expect(pagesAnew).not.toBeNull();
    await h.click(
      form().querySelector('[data-cockpit-action="font-replace-apply"]')!,
    );
    expect(h.mutations(from)).toEqual([
      {
        op: "replaceFont",
        args: {
          family: "Newsreader",
          style: "Italic",
          withFamily: "Inter",
          withStyle: "Regular",
        },
      },
    ] as never);
    await until(h, () => needing(h.root).length === 0, "the face replaced");
    expect(
      (await runFonts(h)).filter(([, font]) => font === "Newsreader"),
    ).toEqual([]);
    // One Undo puts every use back.
    await h.act(() => h.client.undo());
    expect(await runFonts(h)).toEqual(before);
    await until(
      h,
      () => needing(h.root).join() === "Newsreader Italic",
      "the face back",
    );
  });
});
