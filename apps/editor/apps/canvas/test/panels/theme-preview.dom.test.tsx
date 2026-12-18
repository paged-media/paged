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

// The Theme panel's preview (Direct Layout 19.11), over the real engine: a
// document whose theme was made from six process RGB swatches (relinked, so
// each follows its slot) and a spot swatch Fold red. A preset is previewed
// on a copy of the document (the palette, current against proposed, and the
// viewed page drawn with it), cancelled, previewed again and applied: the
// six linked tints change only on Apply, in one undo step, while Fold red
// and the editor's own appearance stay as they are.

import { afterEach, describe, expect, test } from "bun:test";
import { useLayoutEffect } from "react";
import { covers } from "@paged-media/test-kit";
import {
  getThemePreference,
  setThemePreference,
  useDocument,
} from "@paged-media/shell";

import { ThemePanel, type ThemeRow } from "../../src/panels/color/theme-panel";
import { apply } from "./fixtures";
import type { SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

/** The six linked tints, by the slot each follows. */
const TINTS: ReadonlyArray<readonly [string, [number, number, number]]> = [
  ["accent1", [130, 15, 17]],
  ["accent2", [187, 32, 31]],
  ["accent3", [228, 52, 32]],
  ["accent4", [250, 114, 80]],
  ["accent5", [68, 64, 62]],
  ["accent6", [143, 134, 131]],
];

interface Fieldwork {
  tints: string[];
  foldRed: string;
}

const fieldwork: SceneBuilder<Fieldwork> = async ({ client }) => {
  for (const [slot, value] of TINTS)
    await apply(client, {
      op: "createSwatch",
      args: { spec: { name: `Fieldwork ${slot}`, space: "RGB", value } },
    } as never);
  await apply(client, {
    op: "createSwatch",
    args: {
      spec: {
        name: "Fold red",
        space: "CMYK",
        value: [0, 90, 80, 5],
        model: "Spot",
        alternateSpace: "CMYK",
        alternateValue: [0, 90, 80, 5],
      },
    },
  } as never);
  const rows = (await client.collection("swatches")) as Array<{
    selfId: string;
    name: string;
  }>;
  const id = (name: string) => rows.find((r) => r.name === name)!.selfId;
  const tints = TINTS.map(([slot]) => id(`Fieldwork ${slot}`));
  await apply(client, {
    op: "createThemeFromSwatches",
    args: {
      name: "Fieldwork",
      slots: TINTS.map(([slot], i) => ({ slot, swatch: tints[i] })),
      relink: true,
    },
  } as never);
  return { tints, foldRed: id("Fold red") };
};

/** The Theme panel in a document opened from "Fieldwork journal.idml". */
function NamedThemePanel() {
  const { setSourceName } = useDocument();
  useLayoutEffect(() => {
    setSourceName("Fieldwork journal");
  }, [setSourceName]);
  return <ThemePanel />;
}

type H = PanelHarness<Fieldwork>;

const mount = () =>
  mountPanel(NamedThemePanel, {
    id: "paged.publication-setup",
    scene: fieldwork,
  });

const q = (h: H, selector: string) => h.root.querySelector(selector);
const colours = (h: H) =>
  Promise.all(h.scene.tints.map((id) => h.get(`swatch:${id}`, "color")));
const rgbOf = (value: unknown) =>
  (value as { value: { value: number[] } }).value.value;
const themeName = async (h: H) =>
  ((await h.client.collection("theme")) as ThemeRow[])[0]?.name;

/** The editor's appearance: its stored preference and what the page root
 *  carries (attributes and classes). */
const appearance = (h: H) => ({
  preference: getThemePreference(h.scope),
  root: [...document.documentElement.attributes].map((a) => [a.name, a.value]),
  classes: document.documentElement.className,
});

/** Choose the preset, press Preview and wait for the page picture. */
async function preview(h: H, presetId: string) {
  await h.choose(q(h, '[data-action="preset"]') as HTMLElement, presetId);
  await h.click(q(h, '[data-action="preview-preset"]')!);
  for (let i = 0; i < 50; i++) {
    const state = q(h, "[data-theme-picture]")?.getAttribute(
      "data-theme-picture",
    );
    if (state && state !== "drawing") return state;
    await h.act(() => new Promise((r) => setTimeout(r, 20)));
  }
  return q(h, "[data-theme-picture]")?.getAttribute("data-theme-picture");
}

describe("Theme: preview, cancel and apply", () => {
  test("DL-19.11 — Preview a second theme, cancel, then apply it: the six linked tints update only after applying, while Fold red and the editor theme stay fixed", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    setThemePreference(h.scope, "dark");
    const editor = appearance(h);
    const before = await colours(h);
    expect(before.map(rgbOf)).toEqual(TINTS.map(([, v]) => v));
    const foldRed = await h.get(`swatch:${h.scene.foldRed}`, "color");
    const from = h.mark();

    // Preview a second theme: the palette and the page, nothing written.
    expect(await preview(h, "office-2013")).toBe("ready");
    expect(q(h, "[data-theme-preview]")).not.toBeNull();
    expect(
      q(h, '[data-theme-compare-slot="accent1"] [data-hex]')?.getAttribute(
        "data-hex",
      ),
    ).toBe("#820f11");
    expect(
      q(
        h,
        '[data-theme-compare-slot="accent1"] [data-hex]:last-of-type',
      )?.getAttribute("data-hex"),
    ).toBe("#4472c4");
    expect(q(h, `[data-theme-fixed="${h.scene.foldRed}"]`)?.textContent).toBe(
      "Fold red stays fixed · Spot inks cannot follow a theme slot.",
    );
    expect(h.mutations(from)).toEqual([]);
    expect(await colours(h)).toEqual(before);
    expect(await themeName(h)).toBe("Fieldwork");

    // Cancel: the preview goes, the document is as it was.
    await h.click(q(h, '[data-action="cancel-theme"]')!);
    expect(q(h, "[data-theme-preview]")).toBeNull();
    expect(h.mutations(from)).toEqual([]);
    expect(await colours(h)).toEqual(before);

    // Preview again and apply: one setTheme, the six tints follow.
    expect(await preview(h, "office-2013")).toBe("ready");
    await h.click(q(h, '[data-action="apply-theme"]')!);
    expect(h.mutations(from).map((m) => m.op)).toEqual(["setTheme"]);
    expect(q(h, "[data-theme-preview]")).toBeNull();
    expect(await themeName(h)).toBe("Office 2013-2022");
    const after = (await colours(h)).map(rgbOf);
    expect(after).toEqual([
      [68, 114, 196],
      [237, 125, 49],
      [165, 165, 165],
      [255, 192, 0],
      [91, 155, 213],
      [112, 173, 71],
    ]);
    after.forEach((rgb, i) => expect(rgb).not.toEqual(TINTS[i]![1]));
    expect(await h.get(`swatch:${h.scene.foldRed}`, "color")).toEqual(foldRed);
    expect(appearance(h)).toEqual(editor);
    expect(getThemePreference(h.scope)).toBe("dark");

    // One undo step takes the theme and its six tints back.
    await h.client.undo();
    await h.settle();
    expect(await colours(h)).toEqual(before);
    expect(await themeName(h)).toBe("Fieldwork");
  });

  test("the title names the publication, not the editor", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    expect(q(h, "[data-theme-title]")?.textContent).toBe(
      "Document theme · Fieldwork journal",
    );
  });

  test("a slot expands to its current and proposed colour; its linked tints are said to be unreported", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    await preview(h, "office-2013");
    const row = q(h, '[data-theme-compare-slot="accent2"] button')!;
    expect(row.getAttribute("aria-expanded")).toBe("false");
    await h.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    const detail = q(h, '[data-theme-slot-detail="accent2"]')!;
    expect(detail.textContent).toContain("Current #bb201f · Proposed #ed7d31");
    expect(
      detail.querySelector('[data-theme-gated="slot-tints"]'),
    ).not.toBeNull();
    // The six linked tints are not guessed: the count says why it is absent.
    expect(q(h, '[data-theme-gated="linked-tints"]')?.textContent).toContain(
      "the engine does not report which swatches follow",
    );
    expect(
      [...h.root.querySelectorAll("[data-theme-compare-slot]")].length,
    ).toBe(12);
  });

  test("the styles that follow the headings font are named and counted", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    await h.mutate({
      op: "createParagraphStyle",
      args: { name: "Headline" },
    } as never);
    const styles = (await h.client.collection("paragraphStyles")) as Array<{
      selfId: string;
      name: string;
    }>;
    const headline = styles.find((s) => s.name === "Headline")!.selfId;
    await h.mutate({
      op: "setStyleThemeFont",
      args: { collection: "paragraph", styleId: headline, which: "major" },
    } as never);
    await preview(h, "office-2013");
    expect(q(h, '[data-theme-font-change="major"]')?.textContent).toContain(
      "Follow the headings font: Headline",
    );
    const affects = q(h, "[data-theme-affects]")!;
    const theme = ((await h.client.collection("theme")) as ThemeRow[])[0]!;
    const presets = (await h.client.collection("themePresets")) as Array<{
      id: string;
      theme: ThemeRow;
    }>;
    const proposed = presets.find((p) => p.id === "office-2013")!.theme;
    const changes = (theme.major.latin ?? "") !== (proposed.major.latin ?? "");
    expect(affects.getAttribute("data-theme-affects")).toBe(
      changes ? "1" : "0",
    );
  });

  test("a picture the dry run cannot draw leaves the palette and says why", async () => {
    covers("command:paged.file.publicationSetup");
    const h = await mount();
    const client = h.client as unknown as {
      preview(q: unknown): Promise<unknown>;
    };
    client.preview = () => Promise.reject(new Error("no copy could be made"));
    expect(await preview(h, "office-2013")).toBe("failed");
    expect(q(h, "[data-theme-compare]")).not.toBeNull();
    expect(q(h, '[data-theme-picture="failed"]')?.textContent).toContain(
      "could not be drawn with this theme",
    );
    expect(
      q(h, '[data-theme-picture="failed"]')?.textContent?.toLowerCase(),
    ).toContain("no copy could be made");
  });
});
