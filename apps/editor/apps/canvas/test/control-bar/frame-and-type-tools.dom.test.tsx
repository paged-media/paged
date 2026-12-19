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

// The frame and shape tools' bar and the Type tool's bar (Direct Layout
// 09.29, 10.03 and 09.28, editor ADR 1255) over the real engine: the
// host's controls (`src/control-bar/contexts/frame-tools.tsx`,
// `type-tool.tsx`) on the shell's `ControlBar`. What the tools then draw is
// packages/tools/test/dl-frame-tools.test.ts and
// test/tools/dl-frames-and-type.dom.test.tsx.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import { useRegistries } from "@paged-media/shell";
import { ControlBar } from "@paged-media/shell/control-bar-ui";
import { covers } from "@paged-media/test-kit";
import { BUILT_IN_TOOLS, FRAMES_AND_SHAPES_TOOL_IDS } from "@paged-media/tools";
import { useEffect } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(unmountAll);

const inter = new Uint8Array(
  readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
);

const TOOLS: readonly string[] = [
  ...FRAMES_AND_SHAPES_TOOL_IDS,
  "paged.tool.type",
];

function Bar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  return <ControlBar width={2400} />;
}

async function mount(tool: string) {
  localStorage.clear();
  const h = (await mountPanel(Bar, {
    id: "paged.test.frameAndTypeBars",
    registries: (r) => {
      for (const t of BUILT_IN_TOOLS)
        if (TOOLS.includes(t.id)) r.tools.register(t);
    },
  })) as PanelHarness;
  await h.act(() => h.paged.tool.setBaseTool(tool));
  await h.settle();
  return h;
}

const bar = (h: PanelHarness) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const field = <T extends HTMLElement = HTMLElement>(
  h: PanelHarness,
  id: string,
) => bar(h).querySelector<T>(`[data-control-field="${id}"]`);
const entries = (h: PanelHarness) =>
  [...bar(h).querySelectorAll<HTMLElement>("[data-bar-entry]")].map((e) =>
    e.getAttribute("data-bar-entry"),
  );
const nextDrag = (h: PanelHarness) =>
  field(h, "next-drag")?.textContent?.trim() ?? null;

async function textDefaults(h: PanelHarness) {
  return (await h.client.documentMeta()).textDefaults ?? {};
}

describe("Frame tools' bar (Direct Layout 09.29, 10.03)", () => {
  test("Shape switches between the three frame tools and keeps Ratio; Fitting shows on the Rectangle Frame tool's bar alone; the next drag is named for frames and shapes", async () => {
    covers(
      "tool:paged.tool.rectangleFrame",
      "tool:paged.tool.ellipseFrame",
      "tool:paged.tool.polygonFrame",
      "setting:paged.tool.frame.ratio",
      "setting:paged.tool.frame.fitting",
    );
    const h = await mount("paged.tool.rectangleFrame");
    expect(entries(h)).toContain("paged.layout.frameTool");
    expect(field(h, "frame-content")!.textContent).toBe("Empty");
    expect(nextDrag(h)).toBe("Empty rectangular frame");
    expect(
      field(h, "frame-shape-rectangleFrame")!.getAttribute("aria-pressed"),
    ).toBe("true");

    // Ratio and Fitting into the frame tools' one set.
    await h.choose(field<HTMLSelectElement>(h, "frame-ratio")!, "4:3");
    await h.choose(
      field<HTMLSelectElement>(h, "frame-fitting")!,
      "FillProportionally",
    );
    const settings = h.paged.toolSettings;
    expect(settings.getValue("paged.tool.frame", "ratio")).toBe("4:3");
    expect(settings.getValue("paged.tool.frame", "fitting")).toBe(
      "FillProportionally",
    );
    expect(
      field<HTMLSelectElement>(h, "frame-fitting")!.selectedOptions[0]!
        .textContent,
    ).toBe("Fill and crop");

    // Shape: the Ellipse Frame tool in hand, the ratio kept, no Fitting
    // (an oval cannot hold the rule).
    await h.click(field(h, "frame-shape-ellipseFrame")!);
    expect(h.paged.tool.effectiveTool).toBe("paged.tool.ellipseFrame");
    expect(
      field(h, "frame-shape-ellipseFrame")!.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(field<HTMLSelectElement>(h, "frame-ratio")!.value).toBe("4:3");
    expect(field(h, "frame-fitting")).toBeNull();
    expect(nextDrag(h)).toBe("Empty elliptical frame");

    // The Polygon Frame tool reads the polygon's set: six sides.
    await h.click(field(h, "frame-shape-polygonFrame")!);
    expect(h.paged.tool.effectiveTool).toBe("paged.tool.polygonFrame");
    await h.act(() => settings.set("paged.tool.polygon", "sides", 6));
    await h.settle();
    expect(nextDrag(h)).toBe("Empty 6-sided frame");

    // The painted polygon: the same set, a painted shape, no frame cluster.
    await h.act(() => h.paged.tool.setBaseTool("paged.tool.polygon"));
    await h.settle();
    expect(entries(h)).not.toContain("paged.layout.frameTool");
    expect(nextDrag(h)).toBe("Painted 6-sided polygon");
  });
});

describe("Type tool's bar (Direct Layout 09.28)", () => {
  test("DL-09.28 — the Type tool's bar sets what new text frames are set in: Style, Font and Size write the text defaults, one undo step each; a new text frame takes them; Reset and undo return them", async () => {
    covers("tool:paged.tool.type");
    const h = await mount("paged.tool.type");
    // A face the document uses, so the Font list (the document's fonts,
    // as the selection's Font control lists them) has a family to offer.
    await h.act(async () => {
      await h.client.registerFont("Inter", inter);
    });
    const used = await h.mutate({
      op: "insertTextFrame",
      args: { pageId: h.handle!.pageIds[0]!, bounds: [300, 72, 340, 288] },
    } as Mutation);
    expect(used.kind).toBe("mutationApplied");
    const usedStory = (
      (await h.client.collection("stories")) as Array<{ selfId: string }>
    ).at(-1)!.selfId;
    await h.mutate({
      op: "insertText",
      args: { storyId: usedStory, offset: 0, text: "Aa" },
    } as Mutation);
    await h.mutate({
      op: "set",
      args: {
        address: `storyRange:${usedStory}@0..2`,
        path: "characterFontFamily",
        value: { type: "text", value: "Inter" },
      },
    } as Mutation);
    await h.mutate({
      op: "createParagraphStyle",
      args: { selfId: "ParagraphStyle/Body", name: "Body" },
    } as Mutation);
    await h.settle();
    expect(field(h, "type-click")!.textContent).toBe("Place caret");
    expect(field(h, "type-drag")!.textContent).toBe("New frame");
    // No Leading or Columns: the text defaults hold neither.
    expect(bar(h).textContent).not.toContain("Leading");
    expect(bar(h).textContent).not.toContain("Columns");
    expect(await textDefaults(h)).toEqual({});

    // Style: a paragraph style of the document.
    const styleId = "ParagraphStyle/Body";
    const style = field<HTMLSelectElement>(h, "type-default-style")!;
    expect([...style.options].map((o) => o.textContent)).toContain("Body");
    await h.choose(style, styleId);
    expect(style.value).toBe(styleId);
    expect(await textDefaults(h)).toEqual({ paragraphStyle: styleId });

    // Size: 14 pt, the style kept.
    const size = bar(h).querySelector<HTMLInputElement>(
      '[data-control-field="type-default-size"] input, input[data-control-field="type-default-size"]',
    )!;
    await h.typeInto(size, "14");
    expect(await textDefaults(h)).toEqual({
      paragraphStyle: styleId,
      pointSize: 14,
    });

    // Font: a family the document knows, the rest kept.
    const font = field<HTMLSelectElement>(h, "type-default-font")!;
    expect([...font.options].map((o) => o.value)).toContain("Inter");
    await h.choose(font, "Inter");
    expect(await textDefaults(h)).toEqual({
      paragraphStyle: styleId,
      pointSize: 14,
      fontFamily: "Inter",
    });
    expect(font.value).toBe("Inter");
    // Undo takes back the font alone: each change is one step.
    await h.act(async () => {
      await h.client.undo();
    });
    await h.settle();
    expect(await textDefaults(h)).toEqual({
      paragraphStyle: styleId,
      pointSize: 14,
    });

    // A new text frame, whatever draws it, is set in them.
    const made = await h.mutate({
      op: "insertTextFrame",
      args: { pageId: h.handle!.pageIds[0]!, bounds: [72, 72, 144, 288] },
    } as Mutation);
    expect(made.kind).toBe("mutationApplied");
    const stories = (await h.client.collection("stories")) as Array<{
      selfId: string;
    }>;
    const storyId = stories[stories.length - 1]!.selfId;
    const content = (await h.client.send({
      kind: "requestStoryContent",
      payload: { storyId },
    } as never)) as {
      payload: {
        content: {
          paragraphs: Array<{
            paragraphStyle?: string;
            runs: Array<{ pointSize?: number }>;
          }>;
        };
      };
    };
    const paragraph = content.payload.content.paragraphs[0]!;
    expect(paragraph.runs[0]!.pointSize).toBe(14);
    expect(paragraph.paragraphStyle).toBe(styleId);
    await h.act(async () => {
      await h.client.undo();
    });
    await h.settle();

    // Reset: the defaults cleared in one step; undo brings them back.
    await h.click(field(h, "type-defaults-reset")!);
    expect(await textDefaults(h)).toEqual({});
    await h.act(async () => {
      await h.client.undo();
    });
    await h.settle();
    expect(await textDefaults(h)).toEqual({
      paragraphStyle: styleId,
      pointSize: 14,
    });
    // And the size alone, undone.
    await h.act(async () => {
      await h.client.undo();
    });
    await h.settle();
    expect(await textDefaults(h)).toEqual({ paragraphStyle: styleId });
    expect(
      bar(h).querySelector<HTMLInputElement>(
        '[data-control-field="type-default-size"] input, input[data-control-field="type-default-size"]',
      )!.value,
    ).not.toContain("14");
  });

  test("with text selected, the selection's text has the bar: the Type tool's groups step aside", async () => {
    const h = await mount("paged.tool.type");
    expect(field(h, "type-default-style")).not.toBeNull();
    const made = await h.mutate({
      op: "insertTextFrame",
      args: { pageId: h.handle!.pageIds[0]!, bounds: [72, 72, 144, 288] },
    } as Mutation);
    expect(made.kind).toBe("mutationApplied");
    const stories = (await h.client.collection("stories")) as Array<{
      selfId: string;
    }>;
    const storyId = stories[stories.length - 1]!.selfId;
    await h.act(() =>
      h.paged.contentSelection.setContentSelection({
        storyId,
        start: 0,
        end: 0,
        affinity: false,
      } as never),
    );
    await h.settle();
    expect(field(h, "type-default-style")).toBeNull();
    expect(field(h, "type-default-size")).toBeNull();
    expect(field(h, "type-click")).toBeNull();
    expect(entries(h)).not.toContain("paged.layout.typeTool");
    expect(entries(h)).not.toContain("paged.layout.typeDefaults");
  });
});
