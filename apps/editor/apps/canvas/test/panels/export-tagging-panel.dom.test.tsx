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

// Export tagging (paged.export-tagging): the styles' export tags read from
// the engine (the `exportTags` lookup) and the one mapping an export
// writes, a paragraph style's PDF tag, set through `setStyleExportTag`.
// The tagged PDF's role map is read back from the bytes. The character
// styles' tags are shown without controls: no export writes them, and
// there is no EPUB or HTML export to check them in (the panel stays in
// development builds only; development-panels.dom.test.ts holds that).

import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";
import type { Mutation } from "@paged-media/client";

import { ExportTaggingPanel } from "../../src/panels/output/export-tagging-panel";
import {
  apply,
  richScene,
  type RichScene,
  type SceneBuilder,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const inter = new Uint8Array(
  readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
);

/** The rich scene with the "Heading" paragraph style on the first
 *  paragraph and an EPUB mapping on the "Bold" character style. The text
 *  has a face, so it lays out and the tagged PDF has its paragraphs. */
const taggingScene: SceneBuilder<RichScene> = async (ctx) => {
  const scene = await richScene(ctx);
  await ctx.client.registerFont("Inter", inter);
  await apply(ctx.client, {
    op: "set",
    args: {
      address: `storyRange:${scene.storyId}@0..${scene.text.length}`,
      path: "characterFontFamily",
      value: { type: "text", value: "Inter" },
    },
  } as Mutation);
  await apply(ctx.client, {
    op: "applyStyle",
    args: {
      storyId: scene.storyId,
      start: 0,
      end: 1,
      style: scene.paragraphStyle,
      scope: "paragraph",
    },
  } as Mutation);
  await apply(ctx.client, {
    op: "setStyleExportTag",
    args: {
      styleId: scene.characterStyle,
      exportType: "EPUB",
      tag: "strong",
      class: "lead",
    },
  } as Mutation);
  return scene;
};

const mount = () =>
  mountPanel(ExportTaggingPanel, {
    id: "paged.export-tagging",
    scene: taggingScene,
  });

const q = <E extends Element = HTMLElement>(
  h: PanelHarness<unknown>,
  sel: string,
) => h.root.querySelector<E>(sel);

async function waitFor(
  h: PanelHarness<unknown>,
  ok: () => boolean | Promise<boolean>,
): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await ok()) return;
    await h.settle();
    await h.act(() => new Promise((r) => setTimeout(r, 10)));
  }
  throw new Error("the panel never got there");
}

const ready = (h: PanelHarness<unknown>) =>
  waitFor(h, () => q(h, '[data-export-tagging-panel="ready"]') !== null);

const styleRow = (h: PanelHarness<unknown>, id: string) =>
  q<HTMLButtonElement>(h, `[data-export-tagging-style="${id}"]`);

/** The tagged PDF's role map, as `name → role`. */
function roleMap(bytes: Uint8Array): Record<string, string> {
  const text = new TextDecoder("latin1").decode(bytes);
  const map = /\/RoleMap\s*<<([^>]*)>>/.exec(text);
  const out: Record<string, string> = {};
  for (const m of (map?.[1] ?? "").matchAll(/\/(\S+)\s*\/(\S+)/g))
    out[m[1]!] = m[2]!;
  return out;
}

describe("Export tagging", () => {
  test("a paragraph style's PDF tag is set in one undo step and the tagged PDF role-maps its paragraphs to it", async () => {
    covers("panel:paged.export-tagging");
    const h = await mount();
    await ready(h);
    const heading = (h.scene as RichScene).paragraphStyle;
    await h.click(styleRow(h, heading)!);
    const select = q<HTMLSelectElement>(h, "[data-export-tagging-pdf]")!;
    expect(select.value).toBe("");
    expect(q(h, "[data-export-tagging-pdf-note]")!.textContent).toBe(
      "Tagged PDF writes it as P.",
    );
    const steps = (await h.client.undoLog()).undoLen;
    const from = h.mark();
    await h.act(() => {
      fireEvent.change(select, { target: { value: "H1" } });
    });
    expect(h.mutations(from)).toEqual([
      {
        op: "setStyleExportTag",
        args: { styleId: heading, exportType: "PDF", tag: "H1" },
      },
    ] as never);
    await waitFor(
      h,
      () =>
        q(h, "[data-export-tagging-pdf-note]")!.textContent ===
        "Tagged PDF writes it as H1.",
    );
    expect((await h.client.undoLog()).undoLen).toBe(steps + 1);
    const pdf = await h.client.exportPdf({ tagged: true } as never);
    expect(roleMap(pdf.bytes)["Heading"]).toBe("H1");
    // Back to the default: the mapping goes, and the PDF writes P.
    await h.act(() => {
      fireEvent.change(q<HTMLSelectElement>(h, "[data-export-tagging-pdf]")!, {
        target: { value: "" },
      });
    });
    await waitFor(
      h,
      () =>
        q(h, "[data-export-tagging-pdf-note]")!.textContent ===
        "Tagged PDF writes it as P.",
    );
    const after = await h.client.exportPdf({ tagged: true } as never);
    expect(roleMap(after.bytes)["Heading"]).toBe("P");
  });

  test("a character style's tags are shown as kept, without controls, and say that no export writes them", async () => {
    covers("panel:paged.export-tagging");
    const h = await mount();
    await ready(h);
    await h.click(q(h, '[data-scope="character"]')!);
    await ready(h);
    const bold = (h.scene as RichScene).characterStyle;
    await h.click(styleRow(h, bold)!);
    expect(q(h, "[data-export-tagging-html]")!.textContent).toBe(
      "strong · class lead",
    );
    expect(q(h, "[data-export-tagging-pdf-read]")!.textContent).toBe("None");
    expect(q(h, "[data-export-tagging-html-note]")!.textContent).toBe(
      "Kept with the document. No export in this build writes a character style's tags.",
    );
    expect(
      h.root.querySelectorAll(
        "[data-export-tagging-selected] select, [data-export-tagging-selected] input",
      ),
    ).toHaveLength(0);
    // The panel says it is a development surface, and why.
    expect(q(h, "[data-export-tagging-gated]")!.textContent).toContain(
      "no export in this build writes them",
    );
  });

  test("both mappings are kept when the publication is saved and opened again", async () => {
    covers("panel:paged.export-tagging");
    const h = await mount();
    await ready(h);
    const { paragraphStyle, characterStyle } = h.scene as RichScene;
    await h.mutate({
      op: "setStyleExportTag",
      args: { styleId: paragraphStyle, exportType: "PDF", tag: "H2" },
    } as Mutation);
    const saved = await h.client.exportPaged();
    await h.client.loadDocument(saved);
    const tags = await h.client.lookup({ kind: "exportTags" });
    const kept =
      tags.kind === "exportTags"
        ? tags.answer
            .filter((t) => t.tag !== null)
            .map((t) => [t.style, t.exportType, t.tag, t.class])
        : null;
    expect(kept).toEqual(
      expect.arrayContaining([
        [`style:paragraph/${paragraphStyle}`, "PDF", "H2", null],
        [`style:character/${characterStyle}`, "EPUB", "strong", "lead"],
      ]),
    );
  });

  test("the scope segments say which one is on (aria-pressed)", async () => {
    covers("panel:paged.export-tagging");
    const h = await mount();
    await ready(h);
    expect(q(h, '[data-scope="paragraph"]')!.getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(q(h, '[data-scope="character"]')!.getAttribute("aria-pressed")).toBe(
      "false",
    );
  });
});
