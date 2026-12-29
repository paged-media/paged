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

// paged.slide's schema panels in the editor (Direct Layout 28.03–28.06,
// the schema renderer v2): the Slide, Transition, Placeholder and Deck
// panels over a deck paged.slide imports itself, through the editor's
// bundle loader, object registry and schema renderer. Each study's
// acceptance in full, on the wire and read back from the model.

import { existsSync, readFileSync } from "node:fs";

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import { covers } from "@paged-media/test-kit";

import type { BundleHost } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import {
  DUPLICATE_SLIDE_COMMAND,
  IMPORT_PPTX_COMMAND,
  MOVE_SLIDE_TO_COMMAND,
  slideBundle,
} from "@paged-media/slide";

import { unmountAll } from "./harness";
import {
  editZip,
  headlessDocument,
  mountModulePanel,
  replaceZipPart,
  repoPath,
  wasmFromDisk,
  type ModulePanelHarness,
} from "./support/module-panel";

const SLIDE_WASM = repoPath(
  "modules/slide/packages/slide-bundle/bin/slide_js_bg.wasm",
);
const PLACEHOLDERS = repoPath(
  "modules/slide/slide-conformance/fixtures/placeholders.pptx",
);
// The editor tests build the module wasm; locally a checkout without it
// skips.
const built = existsSync(SLIDE_WASM) || process.env.CI === "true";

const P = "plugin:media.paged.slide";
const PANEL = {
  slide: "media.paged.slide.panel.slide",
  transition: "media.paged.slide.panel.transition",
  placeholder: "media.paged.slide.panel.placeholder",
  deck: "media.paged.slide.panel.deck",
} as const;

let restore: () => void = () => {};
beforeAll(() => {
  restore = wasmFromDisk();
});
afterAll(() => restore());
afterEach(unmountAll);

/** placeholders.pptx imported by paged.slide, then `edit`. */
const deck = (
  edit: (h: HeadlessHost, host: BundleHost) => Promise<void> = async () => {},
  pptx: Uint8Array = new Uint8Array(readFileSync(PLACEHOLDERS)),
) =>
  headlessDocument(slideBundle, async (h, host) => {
    await host.objects.invoke(IMPORT_PPTX_COMMAND, {
      bytes: pptx,
      name: "Fieldwork.pptx",
    });
    await edit(h, host);
  });

/** A 1 × 1 PNG. */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

/** placeholders.pptx with slide 8's picture placeholder (`p:ph type="pic"
 *  idx="1"`, the Picture with Caption layout) holding a picture named
 *  "Paper fold", as PowerPoint writes one: a `p:pic` with the same `p:ph`
 *  and no box of its own. */
function withPaperFold(): Uint8Array {
  const pic =
    '<p:pic><p:nvPicPr><p:cNvPr id="6" name="Paper fold"/><p:cNvPicPr><a:picLocks noGrp="1" noChangeAspect="1"/></p:cNvPicPr><p:nvPr><p:ph type="pic" idx="1"/></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr/></p:pic>';
  return editZip(new Uint8Array(readFileSync(PLACEHOLDERS)), {
    edit: {
      "ppt/slides/slide8.xml": (xml) =>
        xml.replace(/<p:sp><p:nvSpPr><p:cNvPr id="6"[\s\S]*?<\/p:sp>/, pic),
      "ppt/slides/_rels/slide8.xml.rels": (xml) =>
        xml.replace(
          "</Relationships>",
          '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/paper-fold.png"/></Relationships>',
        ),
      "[Content_Types].xml": (xml) =>
        xml.replace(
          "<Default ",
          '<Default Extension="png" ContentType="image/png"/><Default ',
        ),
    },
    add: { "ppt/media/paper-fold.png": PNG },
  });
}

type H = ModulePanelHarness<undefined>;

/** The core item of the first placeholder of `type` on slide `n`. */
async function placeholderItem(h: H, n: number, type: string) {
  const objects = h.bundleHost.objects;
  for (const ph of await objects.query(`${P}/placeholder`)) {
    const t = await objects.get(ph, "type");
    if (t.kind !== "value" || t.value !== type) continue;
    const [slide] = await objects.query(
      `${(await objects.get(ph, "target")).kind === "value" ? ((await objects.get(ph, "target")) as { value: string }).value : ""} > ${P}/slide`,
    );
    const index = slide ? await objects.get(slide, "index") : null;
    if (index?.kind === "value" && index.value === n) {
      const target = (await objects.get(ph, "target")) as { value: string };
      return { placeholder: ph, item: target.value };
    }
  }
  throw new Error(`no ${type} placeholder on slide ${n}`);
}

/** Select a core item by its address (`rectangle:u5`). */
async function selectItem(h: H, address: string) {
  const [kind, id] = address.split(":") as [string, string];
  await h.select([{ kind, id } as never]);
  await h.settle();
}

const section = (h: H, id: string) =>
  h.root.querySelector<HTMLElement>(`[data-schema-section="${id}"]`);

/** The slide the selected item sits on. */
async function slideOf(h: H, item: string): Promise<string> {
  const [slide] = await h.bundleHost.objects.query(`${item} > ${P}/slide`);
  if (!slide) throw new Error(`${item} sits on no slide`);
  return slide;
}

const valueAt = async (h: H, address: string, path: string) => {
  const v = await h.bundleHost.objects.get(address, path);
  return v.kind === "value" ? v.value : v;
};

const fieldOf = (h: H, path: string) =>
  h.root.querySelector<HTMLElement>(`[data-plugin-property-field="${path}"]`)!;

describe.skipIf(!built)("paged.slide's panels in the editor", () => {
  test("without its target a panel says only what to do: all four outside a deck, the slide's three in a deck with nothing selected", async () => {
    const said = (h: H) =>
      (h.root.querySelector("[data-schema-panel]")?.textContent ?? "").trim();
    // Outside a deck: one sentence, and no heading, note or command row
    // ("Enter a position from 1 to …" with no deck to count) beside it.
    for (const id of Object.values(PANEL)) {
      const h = await mountModulePanel(slideBundle, id, {});
      await h.settle();
      expect(said(h), `${id} outside a deck`).toBe(
        id === PANEL.deck
          ? "Open a presentation to see its size, slides and fonts here."
          : "Open a presentation to see its slides here.",
      );
      unmountAll();
    }
    // In a deck with nothing selected the deck's summary is there; the
    // slide, its transition and a placeholder wait for a selection.
    const document = await deck();
    for (const id of [PANEL.slide, PANEL.transition, PANEL.placeholder]) {
      const h = await mountModulePanel(slideBundle, id, { document });
      await h.settle();
      expect(said(h), `${id} with nothing selected`).toBe(
        id === PANEL.placeholder
          ? "Select a placeholder on a slide to edit it here."
          : "Select something on a slide to see its settings here.",
      );
      unmountAll();
    }
    const h = await mountModulePanel(slideBundle, PANEL.deck, { document });
    await h.settle();
    expect(
      h.root.querySelector("[data-schema-header-scope]")?.textContent,
    ).toBe("Entire presentation");
    expect(said(h)).toContain("Fieldwork");
  });

  test("DL-28.04 — a 0.755 s duration and automatic advance off survive a reopen: the duration is unchanged and the delay reads Never, not 0 s", async () => {
    const h = await mountModulePanel(slideBundle, PANEL.transition, {
      document: await deck(),
    });
    const { item } = await placeholderItem(h, 1, "title");
    await selectItem(h, item);
    const slide = await slideOf(h, item);

    // Effect and Advance apart; the direction as arrows.
    expect(section(h, "Effect")).not.toBeNull();
    expect(section(h, "Advance")).not.toBeNull();
    expect(
      section(h, "Effect")!.contains(fieldOf(h, "transitionDuration")),
    ).toBe(true);
    expect(section(h, "Advance")!.contains(fieldOf(h, "advanceAfter"))).toBe(
      true,
    );
    expect(
      [
        ...fieldOf(h, "transitionDirection").querySelectorAll(
          "[data-option-value]",
        ),
      ].map((b) => b.textContent),
    ).toEqual(["←", "→", "↑", "↓"]);

    // The duration in seconds, to the millisecond.
    const duration = () =>
      fieldOf(h, "transitionDuration").querySelector<HTMLInputElement>(
        "[data-schema-number]",
      )!;
    await h.typeInto(duration(), "0.755");
    expect(await valueAt(h, slide, "transitionDuration")).toBe(755);
    expect(duration().value).toBe("0.755 s");

    // Automatic advance: on at 0 s (which is a delay), then off (Never).
    const advance = () => fieldOf(h, "advanceAfter");
    const toggle = () =>
      advance().querySelector<HTMLElement>("[role='switch']")!;
    const delay = () =>
      advance().querySelector<HTMLInputElement>("[data-schema-number]")!;
    expect(await valueAt(h, slide, "advanceAfter")).toBe(null);
    expect(delay().value).toBe("Never");
    await h.click(toggle());
    expect(await valueAt(h, slide, "advanceAfter")).toBe(0);
    expect(delay().value).toBe("0 s");
    expect(advance().querySelector("[data-never]")).toBeNull();
    await h.click(toggle());
    expect(await valueAt(h, slide, "advanceAfter")).toBe(null);

    // Reopen: the duration is unchanged, the delay still reads Never.
    await h.reopen();
    expect(await valueAt(h, slide, "transitionDuration")).toBe(755);
    expect(duration().value).toBe("0.755 s");
    expect(await valueAt(h, slide, "advanceAfter")).toBe(null);
    expect(delay().value).toBe("Never");
    expect(advance().querySelector("[data-never]")).not.toBeNull();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });

  test("DL-28.03 — 13 in a 12-slide deck is refused with the range and slide 4 stays; 6 moves it to position 6", async () => {
    covers("command:media.paged.slide.command.moveSlideTo");
    // placeholders.pptx has 10 slides; two copies make 12.
    const bytes = await deck(async (_h, host) => {
      for (const n of [1, 2]) {
        const [slide] = await host.objects.query(`${P}/slide`, { limit: n });
        await host.objects.invoke(DUPLICATE_SLIDE_COMMAND, {
          slide: slide!,
        });
      }
    });
    const h = await mountModulePanel(slideBundle, PANEL.slide, {
      document: bytes,
    });
    expect((await h.bundleHost.objects.query(`${P}/slide`)).length).toBe(12);
    const { item } = await placeholderItem(h, 4, "title");
    await selectItem(h, item);
    const slide = await slideOf(h, item);
    expect(await valueAt(h, slide, "index")).toBe(4);

    // The position is read-only, said in words.
    const position = section(h, "Position")!;
    expect(position.textContent).toContain("Slide 4 of 12");
    const index = fieldOf(h, "index");
    expect(index.querySelector("input")).toBeNull();
    expect(index.querySelector("[data-readout]")?.textContent).toBe("4");

    const move = position.querySelector<HTMLElement>(
      `[data-schema-command="${MOVE_SLIDE_TO_COMMAND}"]`,
    )!;
    const input = () =>
      move.querySelector<HTMLInputElement>("[data-schema-command-input]")!;
    const run = () =>
      move.querySelector<HTMLButtonElement>("[data-schema-command-run]")!;
    const range = () =>
      move.querySelector<HTMLElement>("[data-schema-command-range]")!;
    expect(input().value).toBe("4");

    // 13: refused, the range said, nothing runs, slide 4 stays.
    const from = h.mark();
    await h.typeInto(input(), "13");
    expect(range().getAttribute("role")).toBe("alert");
    expect(range().textContent).toBe(
      "Enter a position from 1 to 12; the slide stays where it is.",
    );
    expect(run().disabled).toBe(true);
    await h.click(run());
    expect(h.invoked(MOVE_SLIDE_TO_COMMAND)).toEqual([]);
    expect(h.mutations(from)).toEqual([]);
    expect(await valueAt(h, slide, "index")).toBe(4);

    // 6: the move runs, one undo step, and the slide is at 6.
    await h.typeInto(input(), "6");
    expect(range().getAttribute("role")).toBeNull();
    expect(run().disabled).toBe(false);
    await h.click(run());
    await h.settle();
    expect(h.invoked(MOVE_SLIDE_TO_COMMAND).map((i) => i.payload)).toEqual([
      { slide, position: 6 },
    ]);
    expect(await valueAt(h, slide, "index")).toBe(6);
    await h.settle();
    expect(section(h, "Position")!.textContent).toContain("Slide 6 of 12");
    expect(
      fieldOf(h, "index").querySelector("[data-readout]")?.textContent,
    ).toBe("6");
  });

  test("DL-28.06 — a 900 × 600 pt deck reads 3:2 and its exact size; selecting a shape leaves the deck summary as it was", async () => {
    // placeholders.pptx at 900 × 600 pt (12700 EMU a point).
    const pptx = replaceZipPart(
      new Uint8Array(readFileSync(PLACEHOLDERS)),
      "ppt/presentation.xml",
      (xml) =>
        xml.replace(
          /<p:sldSz [^>]*\/>/,
          '<p:sldSz cx="11430000" cy="7620000"/>',
        ),
    );
    const h = await mountModulePanel(slideBundle, PANEL.deck, {
      document: await deck(undefined, pptx),
    });
    await h.settle();
    const top = h.root.querySelector<HTMLElement>("[data-schema-header]")!;
    expect(top.querySelector("[data-schema-header-title]")?.textContent).toBe(
      "Fieldwork",
    );
    expect(top.querySelector("[data-schema-header-detail]")?.textContent).toBe(
      "900 × 600 pt",
    );
    expect(top.querySelector("[data-schema-header-scope]")?.textContent).toBe(
      "Entire presentation",
    );
    const readout = (label: string) =>
      [...h.root.querySelectorAll<HTMLElement>("[data-readout]")].find((r) =>
        r
          .closest(".pg-field, [data-property-field]")
          ?.textContent?.startsWith(label),
      )?.textContent;
    expect(readout("Size")).toBe("900 × 600 pt");
    expect(readout("Aspect ratio")).toBe("3:2");
    expect(
      fieldOf(h, "slideWidth").querySelector("[data-readout]")?.textContent,
    ).toBe("900 pt");
    expect(
      fieldOf(h, "slideHeight").querySelector("[data-readout]")?.textContent,
    ).toBe("600 pt");
    // A read-only overview: no control edits the deck here.
    expect(
      h.root.querySelector(
        "[data-schema-panel] input, [data-schema-panel] select",
      ),
    ).toBeNull();
    const summary = h.root.querySelector("[data-schema-panel]")!.textContent;

    // A shape selected: the deck's summary is the same.
    const { item } = await placeholderItem(h, 2, "title");
    await selectItem(h, item);
    await h.settle();
    expect(h.root.querySelector("[data-schema-panel]")!.textContent).toBe(
      summary,
    );
  });

  test("DL-28.05 — from the title, selecting the picture drops the text editor and Crop targets Paper fold; back on the title its text is unchanged", async () => {
    const h = await mountModulePanel(slideBundle, PANEL.placeholder, {
      document: await deck(undefined, withPaperFold()),
    });
    // Crop is the host's command on the selected picture: what it was
    // run on is what was selected when it ran.
    const cropped: unknown[][] = [];
    h.registries.commands.register({
      id: "paged.picture.crop",
      title: "Crop",
      handler: () => {
        cropped.push([...h.paged.selection.elementSelection]);
      },
    });
    const title = await placeholderItem(h, 8, "title");
    const picture = await placeholderItem(h, 8, "pic");
    const titleText = await valueAt(h, title.placeholder, "content");
    expect(titleText).toBe("Layout 8 placeholder 1");
    expect(await valueAt(h, picture.placeholder, "index")).toBe(1);
    const command = (id: string) =>
      h.root.querySelector<HTMLElement>(`[data-schema-command="${id}"]`);
    const words = () =>
      h.root.querySelector("[data-schema-panel]")!.textContent;
    const editor = () =>
      h.root.querySelector<HTMLElement>(
        '[data-plugin-property-field="content"]',
      );

    // The title: its role and layout first, the text editor, no picture
    // commands.
    await selectItem(h, title.item);
    expect(words()).toContain("Title");
    expect(words()).toMatch(/From the layout /);
    const field = editor()!.querySelector<
      HTMLTextAreaElement | HTMLInputElement
    >("textarea, input")!;
    expect(field.value).toBe(titleText as string);
    expect(command("paged.picture.crop")).toBeNull();
    expect(command("paged.picture.replace")).toBeNull();
    // The type and index sit in Details, closed.
    const details = section(h, "Details")!;
    expect(
      details
        .querySelector("[data-section-toggle]")
        ?.getAttribute("aria-expanded"),
    ).toBe("false");
    expect(details.contains(fieldOf(h, "index"))).toBe(true);
    expect(details.contains(fieldOf(h, "type"))).toBe(true);

    // The picture: the text editor goes at once; the panel names the
    // picture, and Crop and Replace image are offered.
    const from = h.mark();
    await selectItem(h, picture.item);
    expect(editor()).toBeNull();
    expect(words()).toContain("Picture");
    expect(words()).toContain("Paper fold");
    expect(words()).toMatch(/From the layout /);
    expect(command("paged.picture.replace")).not.toBeNull();
    await h.click(
      command("paged.picture.crop")!.querySelector<HTMLButtonElement>(
        "[data-schema-command-run]",
      )!,
    );
    await h.settle();
    expect(cropped).toHaveLength(1);
    const [target] = cropped[0] as { kind: string; id: string }[];
    expect(`${target!.kind}:${target!.id}`).toBe(picture.item);
    expect(await valueAt(h, picture.item, "name")).toBe("Paper fold");

    // Back on the title: its text as it was, and nothing was written.
    await selectItem(h, title.item);
    expect(
      editor()!.querySelector<HTMLTextAreaElement | HTMLInputElement>(
        "textarea, input",
      )!.value,
    ).toBe(titleText as string);
    expect(await valueAt(h, title.placeholder, "content")).toBe(titleText);
    expect(h.mutations(from)).toEqual([]);
  });

  test("an empty picture placeholder is kept: the panel names it the layout's picture and offers no text editor", async () => {
    const h = await mountModulePanel(slideBundle, PANEL.placeholder, {
      document: await deck(),
    });
    const slot = await placeholderItem(h, 8, "pic");
    expect(await valueAt(h, slot.placeholder, "index")).toBe(1);
    await selectItem(h, slot.item);
    const words = h.root.querySelector("[data-schema-panel]")!.textContent;
    expect(words).toContain("Picture");
    expect(words).toMatch(/From the layout /);
    expect(
      h.root.querySelector('[data-plugin-property-field="content"]'),
    ).toBeNull();
    expect(
      h.root.querySelector('[data-schema-command="paged.picture.replace"]'),
    ).not.toBeNull();
  });
});
