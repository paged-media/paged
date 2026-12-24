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

// File ▸ Import artwork ▸ PDF or AI as vectors, RENDERED (happy-dom) on the
// headless host over the real engine, with the real PDFium and mapper wasm
// (Direct Layout 29.01): the panel groups the source page, the placement and
// the text handling above a preview of the page as it will land, shows the
// final size before Place, and places the chosen page on the chosen page at
// the chosen scale in one undo step.

import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type {
  BundleHost,
  ElementId,
  PanelContribution,
  PluginManifest,
  SceneTreeNode,
} from "@paged-media/plugin-api";
import {
  createBundleHost,
  createHeadlessHost,
  type HeadlessHost,
  type ShellBackend,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";

import { pdfBundle } from "../../src/activate";
import { _resetPdfMapperCache } from "../../src/engine-loader";
import { IMPORT_VECTORS_PANEL } from "../../src/vectors/import-panel";
import { PT_PER_MM, sizedPdf } from "../fixtures/sized-pdf";

const ENGINE_ANCHOR = fileURLToPath(new URL("..", import.meta.url));
const A4: [number, number] = [210 * PT_PER_MM, 297 * PT_PER_MM];
/** "Crease guide": four pages, the second 200 × 280 mm. */
const CREASE_GUIDE = sizedPdf([A4, [200 * PT_PER_MM, 280 * PT_PER_MM], A4, A4]);

let h: HeadlessHost;
let host: BundleHost;
let dispose: () => void;
const nextPick: Array<{ name: string; bytes: Uint8Array; mimeType: string }> =
  [];

beforeEach(async () => {
  _resetPdfMapperCache();
  h = await createHeadlessHost({
    resolveFrom: ENGINE_ANCHOR,
    console: silent,
  });
  const shell = {
    openPanel: () => {},
    closePanel: () => {},
    pickFile: async () => nextPick.splice(0),
  } as unknown as ShellBackend;
  const handle = createBundleHost(
    () => h.host.editor,
    pdfBundle.manifest as PluginManifest,
    { console: silent, shell },
  );
  host = handle.host;
  const bundle = pdfBundle.activate(host);
  dispose = () => {
    bundle.dispose();
    handle.dispose();
  };
  // A seven-page A4 publication.
  await h.newBlank(A4[0], A4[1]);
  for (let i = 0; i < 6; i++) {
    const pages = await pageIds();
    const out = await h.host.document.mutate({
      op: "insertPage",
      args: { afterPageId: pages[pages.length - 1]!, masterId: null },
    } as never);
    if (!out.applied) throw new Error("no page inserted");
  }
}, 60_000);

afterEach(() => {
  cleanup();
  dispose();
  h.dispose();
});

async function pageIds(): Promise<string[]> {
  const rows = await h.host.document.collection<{ selfId: string }>("pages");
  return rows.map((r) => r.selfId);
}

function panel(): PanelContribution {
  const p = h.panelsContributed().find((c) => c.id === IMPORT_VECTORS_PANEL);
  if (!p) throw new Error("no import panel");
  return p;
}

function mount() {
  const Component = panel().component;
  return render(
    <Component paged={undefined as never} api={undefined as never} />,
  );
}

/** Run `fn` inside `act`, then let the engine's replies and React settle. */
async function drive(fn: () => unknown): Promise<void> {
  await act(async () => {
    await fn();
  });
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });
}

function nodes(tree: readonly SceneTreeNode[]): SceneTreeNode[] {
  const out: SceneTreeNode[] = [];
  const walk = (n: SceneTreeNode) => {
    out.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  for (const n of tree) walk(n);
  return out;
}

const q = <T extends Element = HTMLElement>(root: HTMLElement, sel: string) =>
  root.querySelector<T>(sel);

/** The plain numeric field the headless host stands in with, by name. */
const numeric = (root: HTMLElement, group: string, label: string) =>
  q<HTMLInputElement>(
    root,
    `[data-pdf-vectors-${group}] input[aria-label="${label}"]`,
  )!;

async function chooseCreaseGuide(root: HTMLElement) {
  nextPick.push({
    name: "Crease guide.pdf",
    bytes: CREASE_GUIDE,
    mimeType: "application/pdf",
  });
  await drive(() => fireEvent.click(q(root, "[data-pdf-vectors-choose]")!));
  await waitFor(() =>
    expect(q(root, "[data-pdf-vectors-page]")).not.toBeNull(),
  );
}

describe("Import PDF or AI as vectors", () => {
  it("DL-29.01 — a blank scale inhibits placement without touching the publication; source page 2 placed at 50 % on page 7 is 100 × 140 mm and one undo takes it away", async () => {
    const view = mount();
    const root = view.container;
    await chooseCreaseGuide(root);
    // Source page, Placement and Text handling are groups above the preview.
    const groups = [...root.querySelectorAll("[data-pdf-vectors-group]")].map(
      (g) => g.getAttribute("data-pdf-vectors-group"),
    );
    expect(groups).toEqual(["as", "source", "placement", "text"]);
    const source = q<HTMLSelectElement>(root, "[data-pdf-vectors-page]")!;
    expect([...source.options].map((o) => o.text)).toEqual([
      "1 of 4",
      "2 of 4",
      "3 of 4",
      "4 of 4",
    ]);
    await drive(() => fireEvent.change(source, { target: { value: "2" } }));
    // The source page's own size: 200 × 280 mm.
    expect(
      Number(numeric(root, "source-size", "Width").value) / PT_PER_MM,
    ).toBeCloseTo(200, 1);
    expect(
      Number(numeric(root, "source-size", "Height").value) / PT_PER_MM,
    ).toBeCloseTo(280, 1);

    const pages = await pageIds();
    const target = q<HTMLSelectElement>(root, "[data-pdf-vectors-target]")!;
    expect(target.options.length).toBe(7);
    expect(target.options[6]!.text).toBe("Page 7");
    await drive(() =>
      fireEvent.change(target, { target: { value: pages[6] } }),
    );
    // A blank scale: Place waits for one, says why, and the publication
    // stays as it is.
    const untouched = nodes(await h.host.document.tree()).length;
    const blank = numeric(root, "scale", "Scale");
    await drive(() => {
      fireEvent.change(blank, { target: { value: "" } });
      fireEvent.keyDown(blank, { key: "Enter" });
    });
    await waitFor(() =>
      expect(
        q<HTMLButtonElement>(root, "[data-pdf-vectors-place]")!.disabled,
      ).toBe(true),
    );
    expect(root.textContent).toContain("Enter a scale to place the page.");
    await drive(() =>
      fireEvent.click(q<HTMLButtonElement>(root, "[data-pdf-vectors-place]")!),
    );
    expect(nodes(await h.host.document.tree()).length).toBe(untouched);

    const scale = numeric(root, "scale", "Scale");
    await drive(() => {
      fireEvent.change(scale, { target: { value: "50" } });
      fireEvent.keyDown(scale, { key: "Enter" });
    });
    // The final size before Place, and the preview of the page as it lands.
    await waitFor(() =>
      expect(
        Number(numeric(root, "final-size", "Width").value) / PT_PER_MM,
      ).toBeCloseTo(100, 1),
    );
    expect(
      Number(numeric(root, "final-size", "Height").value) / PT_PER_MM,
    ).toBeCloseTo(140, 1);
    const preview = await waitFor(() => {
      const img = q<HTMLImageElement>(root, "[data-pdf-vectors-preview] img");
      expect(img).not.toBeNull();
      return img!;
    });
    expect(preview.alt).toBe("Source page 2 at 50 % on page 7");
    expect(preview.src.startsWith("data:image/png;base64,")).toBe(true);
    expect(parseFloat(preview.style.width)).toBeCloseTo((100 / 210) * 100, 3);

    // Place: the page lands on page 7 as one item, 100 × 140 mm.
    const before = nodes(await h.host.document.tree());
    const place = q<HTMLButtonElement>(root, "[data-pdf-vectors-place]")!;
    expect(place.disabled).toBe(false);
    expect(place.textContent).toBe("Place vectors");
    await drive(() => fireEvent.click(place));
    await waitFor(() =>
      expect(q(root, "[data-pdf-vectors-report]")).not.toBeNull(),
    );
    const after = nodes(await h.host.document.tree());
    const seen = new Set(before.map((n) => n.id?.id).filter(Boolean));
    const pageSeven = after.find((n) => n.kind === "Page" && n.label === "7");
    const added = (pageSeven?.children ?? []).filter(
      (n) => n.id && !seen.has(n.id.id),
    );
    expect(added.length).toBe(1);
    const [geometry] = await h.host.document.elementGeometry([
      added[0]!.id as ElementId,
    ]);
    const [top, left, bottom, right] = geometry!.bounds!;
    expect((right - left) / PT_PER_MM).toBeCloseTo(100, 0);
    expect((bottom - top) / PT_PER_MM).toBeCloseTo(140, 0);
    // The losses this conversion counts are the ones it lists; the format's
    // notes are apart.
    const lossItems = root.querySelectorAll("[data-pdf-vectors-loss]");
    const header = q(root, "[data-pdf-vectors-losses-count]");
    expect(header?.textContent ?? "Conversion losses · 0").toBe(
      `Conversion losses · ${lossItems.length}`,
    );
    expect(q(root, '[data-pdf-vectors-note="colours"]')?.textContent).toContain(
      "RGB",
    );
    expect(q(root, '[data-pdf-vectors-loss="colours"]')).toBeNull();

    // One undo takes the whole placement away.
    await drive(() => h.host.document.undo());
    const back = nodes(await h.host.document.tree());
    expect(back.length).toBe(before.length);
  });

  it("explains outlining and the Illustrator reading next to the choice", async () => {
    const view = mount();
    const root = view.container;
    await chooseCreaseGuide(root);
    expect(q(root, "[data-pdf-vectors-outline-note]")!.textContent).toBe(
      "Outlining turns letters into paths. You lose text editing and search.",
    );
    expect(q(root, "[data-pdf-vectors-ai]")).toBeNull();
    const text = q<HTMLSelectElement>(root, "[data-pdf-vectors-text]")!;
    expect([...text.options].map((o) => o.text)).toEqual([
      "Editable text frames",
      "Outlines",
    ]);
  });

  it("a scale outside 1–10000 % is refused: the final size and the publication stay", async () => {
    const view = mount();
    const root = view.container;
    await chooseCreaseGuide(root);
    const width = () => numeric(root, "final-size", "Width").value;
    const shown = width();
    expect(Number(shown)).toBeGreaterThan(0);
    const before = nodes(await h.host.document.tree()).length;
    const scale = numeric(root, "scale", "Scale");
    await drive(() => {
      fireEvent.change(scale, { target: { value: "0" } });
      fireEvent.keyDown(scale, { key: "Enter" });
    });
    expect(width()).toBe(shown);
    expect(nodes(await h.host.document.tree()).length).toBe(before);
  });

  it("arriving as the file or as pixels asks for no text handling and no page box; pixels ask for a resolution", async () => {
    const view = mount();
    const root = view.container;
    await chooseCreaseGuide(root);
    const as = q<HTMLSelectElement>(root, "[data-pdf-vectors-as]")!;
    expect([...as.options].map((o) => o.text)).toEqual([
      "Editable artwork",
      "The file, unchanged",
      "Pixels",
    ]);
    const has = (name: string) =>
      q(root, `[data-pdf-vectors-${name}]`) !== null;
    const arrive = (value: string) =>
      drive(() => fireEvent.change(as, { target: { value } }));
    expect([has("box"), has("text"), has("ppi")]).toEqual([true, true, false]);
    await arrive("file");
    expect([has("box"), has("text"), has("ppi")]).toEqual([
      false,
      false,
      false,
    ]);
    expect(q(root, "[data-pdf-vectors-place]")!.textContent).toBe("Place page");
    await arrive("pixels");
    expect(has("ppi")).toBe(true);
    await arrive("artwork");
    expect(has("ppi")).toBe(false);
    expect(q(root, "[data-pdf-vectors-place]")!.textContent).toBe(
      "Place vectors",
    );
  });
});
