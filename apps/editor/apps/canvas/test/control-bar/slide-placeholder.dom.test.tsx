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

// The slide placeholder on the deck's bar, in the editor (Direct Layout
// 09.68; slide ADR 727): a deck paged.slide imports, its bar contributed
// through the editor's bundle loader and drawn by the shell's ControlBar,
// and the host's own Replace image command (`paged.picture.replace`, the
// picker answered here) behind the placeholder group's Replace. A
// replacement is the slide's own: the other slide made from the same
// layout keeps its picture, and the layout and its master are unchanged.

import { existsSync, readFileSync } from "node:fs";

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import type { ElementId } from "@paged-media/client";
import type { PagedEditor } from "@paged-media/shell";
import { ControlBar } from "@paged-media/shell/control-bar-ui";
import { IMPORT_PPTX_COMMAND, slideBundle } from "@paged-media/slide";
import { covers } from "@paged-media/test-kit";
import { act } from "@testing-library/react";

import { buildPictureCommands } from "../../src/commands/target-commands/picture";
import { relinkFromPicker } from "../../src/document/relink";
import { unmountAll } from "../panels/harness";
import {
  editZip,
  headlessDocument,
  mountModulePanel,
  repoPath,
  wasmFromDisk,
  type ModulePanelHarness,
} from "../panels/support/module-panel";
import { greyPng } from "../panels/support/png";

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
const PLACEHOLDER_PANEL = "media.paged.slide.panel.placeholder";
const GROUP = "media.paged.slide.bar.placeholder";

let restore: () => void = () => {};
beforeAll(() => {
  restore = wasmFromDisk();
});
afterAll(() => restore());
afterEach(unmountAll);

type H = ModulePanelHarness<undefined>;

/** A filled picture slot of the Picture with Caption layout (`p:ph
 *  type="pic" idx="1"`), as PowerPoint writes one: a `p:pic` with the
 *  slot's `p:ph` and no box of its own. */
const pictureSlot = (name: string) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="6" name="${name}"/><p:cNvPicPr><a:picLocks noGrp="1" noChangeAspect="1"/></p:cNvPicPr><p:nvPr><p:ph type="pic" idx="1"/></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr/></p:pic>`;

const LAYOUT_REL =
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout9.xml"/>';
const imageRel = (file: string) =>
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${file}"/>`;

/** placeholders.pptx with two slides made from one layout (Picture with
 *  Caption, the fixture's slideLayout9), each with its picture slot
 *  filled: slide 4 shows "Paper fold", slide 8 "Harbour". Slide 4 is made
 *  as slide 8 is, its own picture and title. */
function twoPictureSlides(): Uint8Array {
  const pptx = new Uint8Array(readFileSync(PLACEHOLDERS));
  // Slide 8's XML, read from the package, is slide 4's too.
  let slide8 = "";
  editZip(pptx, {
    edit: {
      "ppt/slides/slide8.xml": (xml) => {
        slide8 = xml;
        return xml;
      },
    },
  });
  const filled = (xml: string, name: string, title: string) =>
    xml
      .replace(
        /<p:sp><p:nvSpPr><p:cNvPr id="6"[\s\S]*?<\/p:sp>/,
        pictureSlot(name),
      )
      .replace("Layout 8 placeholder 1", title);
  return editZip(pptx, {
    edit: {
      "ppt/slides/slide4.xml": () =>
        filled(slide8, "Paper fold", "Folding study").replace(
          'val="451988828"',
          'val="451988829"',
        ),
      "ppt/slides/_rels/slide4.xml.rels": (xml) =>
        xml.replace(
          /<Relationship Id="rId1"[^>]*\/>/,
          LAYOUT_REL + imageRel("paper-fold.png"),
        ),
      "ppt/slides/slide8.xml": (xml) => filled(xml, "Harbour", "Harbour"),
      "ppt/slides/_rels/slide8.xml.rels": (xml) =>
        xml.replace(
          "</Relationships>",
          `${imageRel("harbour.png")}</Relationships>`,
        ),
      "[Content_Types].xml": (xml) =>
        xml.replace(
          "<Default ",
          '<Default Extension="png" ContentType="image/png"/><Default ',
        ),
    },
    add: {
      "ppt/media/paper-fold.png": greyPng(40, 30),
      "ppt/media/harbour.png": greyPng(30, 40),
    },
  });
}

/** The fixture imported by paged.slide: the `.paged` document. */
const deck = () =>
  headlessDocument(slideBundle, async (_h, host) => {
    await host.objects.invoke(IMPORT_PPTX_COMMAND, {
      bytes: twoPictureSlides(),
      name: "Fieldwork.pptx",
    });
  });

/** The core item filling the `type` placeholder of slide `n`. */
async function slot(h: H, n: number, type: string) {
  const objects = h.bundleHost.objects;
  const value = async (address: string, path: string) => {
    const v = await objects.get(address, path);
    return v.kind === "value" ? v.value : null;
  };
  for (const ph of await objects.query(`${P}/placeholder`)) {
    if ((await value(ph, "type")) !== type) continue;
    const item = await value(ph, "target");
    if (typeof item !== "string") continue;
    const [slide] = await objects.query(`${item} > ${P}/slide`);
    if (slide && (await value(slide, "index")) === n)
      return { placeholder: ph, item, slide };
  }
  throw new Error(`no ${type} placeholder on slide ${n}`);
}

/** The editor's ElementId of an item address (`graphicFrame:u5`). */
const elementOf = (address: string): ElementId => {
  const [kind, id] = address.split(":") as [string, string];
  return { kind, id } as never;
};

const bar = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;

/** The deck's links, by the frame that holds each picture. */
async function links(h: H): Promise<Record<string, string>> {
  const rows = (await h.client.collection("links")) as Array<{
    hostSelfId: string;
    uri: string;
  }>;
  return Object.fromEntries(rows.map((r) => [r.hostSelfId, r.uri]));
}

/** The masters and layouts as the engine holds them. */
const masters = async (h: H) =>
  JSON.stringify(await h.client.collection("masterPages"));

const undoLen = async (h: H) => (await h.client.undoLog(0)).undoLen;

describe.skipIf(!built)("the slide placeholder on the deck's bar", () => {
  test("DL-09.68 — replace the picture in slide 4 and compare another slide using the same layout: its image and the master definition are unchanged", async () => {
    covers("command:paged.picture.replace");
    const h = (await mountModulePanel(slideBundle, PLACEHOLDER_PANEL, {
      document: await deck(),
      pages: true,
      beside: () => <ControlBar width={2400} />,
      // The host's picture commands, the real ones: Replace image picks a
      // file and relinks the selected frame's picture (engine ADR 1308).
      before: (registries) => {
        for (const c of buildPictureCommands({
          report: () => {},
          clear: () => {},
          role: () => "author" as never,
          addressOf: (id) => `${id.kind}:${String(id.id)}`,
          replacePicture: async (paged, frame) => {
            await relinkFromPicker(paged as PagedEditor, frame);
          },
        }))
          registries.commands.register(c);
      },
    })) as H;
    const four = await slot(h, 4, "pic");
    const eight = await slot(h, 8, "pic");
    // One layout, two slides, two pictures.
    const layoutOf = async (slide: string) => {
      const v = await h.bundleHost.objects.get(slide, "layout");
      return v.kind === "value" ? v.value : null;
    };
    expect(await layoutOf(four.slide)).toBe(await layoutOf(eight.slide));
    const frameId = (item: string) => item.split(":")[1]!;
    const before = await links(h);
    expect(before[frameId(four.item)]).toBeDefined();
    expect(before[frameId(eight.item)]).toBeDefined();
    expect(before[frameId(four.item)]).not.toBe(before[frameId(eight.item)]);
    const masterBefore = await masters(h);

    // Slide 4's picture selected: the bar names the slot and its layout,
    // and offers Replace on this slide, Fit, Focus and View master.
    await h.select([elementOf(four.item)]);
    await h.settle();
    expect(bar(h).getAttribute("data-bar-contexts")!.split(" ")).toContain(
      "paged.layout.picture",
    );
    const role = bar(h).querySelector<HTMLElement>(
      '[data-deck-bar="placeholder"]',
    )!;
    expect(role.dataset.placeholderRole).toBe("Picture");
    expect(role.textContent).toMatch(/^Picture · From the layout /);
    for (const id of ["replace", "fit", "focus", "master"])
      expect(
        bar(h).querySelector(
          `[data-control-id="${GROUP}.${id}"], [data-bar-field="${GROUP}.${id}"]`,
        ),
      ).not.toBeNull();

    // Replace on this slide: the host's command, its picker answered.
    const steps = await undoLen(h);
    const replace = bar(h).querySelector<HTMLButtonElement>(
      `[data-control-id="${GROUP}.replace"]`,
    )!;
    expect(replace.textContent).toBe("Replace on this slide");
    await h.click(replace);
    await h.settle();
    const input = document.querySelector<HTMLInputElement>(
      "input[data-paged-file-chooser]",
    )!;
    expect(input).not.toBeNull();
    const file = new File([greyPng(50, 20).slice()], "fold-retake.png", {
      type: "image/png",
    });
    Object.defineProperty(input, "files", {
      value: [file],
      configurable: true,
    });
    await act(async () => {
      input.dispatchEvent(new Event("change"));
    });
    await h.settle();

    // Slide 4's slot shows the new picture; nothing else moved.
    const after = await links(h);
    expect(after[frameId(four.item)]).toBe("file:///fold-retake.png");
    const others = (l: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(l).filter(([k]) => k !== frameId(four.item)),
      );
    expect(others(after)).toEqual(others(before));
    expect(after[frameId(eight.item)]).toBe(before[frameId(eight.item)]);
    // The slot is still the layout's placeholder; the layout and its
    // master are as they were.
    expect(
      await h.bundleHost.objects.query(`${four.item} > ${P}/placeholder`),
    ).toEqual([four.placeholder]);
    expect(await layoutOf(four.slide)).toBe(await layoutOf(eight.slide));
    expect(await masters(h)).toBe(masterBefore);
    // One step to undo.
    expect(await undoLen(h)).toBe(steps + 1);
    await h.act(() => h.client.undo());
    await h.settle();
    expect(await links(h)).toEqual(before);
    expect(await masters(h)).toBe(masterBefore);
  });
});
