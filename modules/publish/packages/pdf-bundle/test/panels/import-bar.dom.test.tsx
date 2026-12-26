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

// The vector placement's control bar (Direct Layout 09.70, publish ADR 658, amendment 2026-12-18),
// RENDERED (happy-dom) on the headless host over the real engine, with the
// real PDFium and mapper wasm: once a file is open in Import artwork ▸ PDF
// or AI as vectors, the bar carries the placement in the host's layout
// contexts, edits the panel's own values, places in one undo step, and is
// gone when the flow closes.

import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type {
  BundleHost,
  ControlContribution,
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
import { IMPORT_BAR_CONTEXTS } from "../../src/vectors/import-bar";
import { IMPORT_VECTORS_PANEL } from "../../src/vectors/import-panel";
import { PT_PER_MM, sizedPdf } from "../fixtures/sized-pdf";

const ENGINE_ANCHOR = fileURLToPath(new URL("..", import.meta.url));
const A4: [number, number] = [210 * PT_PER_MM, 297 * PT_PER_MM];
/** "Crease guide": four pages, the second 200 × 280 mm. */
const CREASE_GUIDE = sizedPdf([A4, [200 * PT_PER_MM, 280 * PT_PER_MM], A4, A4]);
const NS = "media.paged.pdf.bar";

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

function mountPanel() {
  const Component = panel().component;
  return render(
    <Component paged={undefined as never} api={undefined as never} />,
  );
}

/** The bar's controls as the host holds them now. */
const barControls = (): ControlContribution[] =>
  h.controlsContributed().filter((c) => c.id.startsWith(`${NS}.`));

/** The bar's control `id`, rendered as the host draws a custom control. */
function control(id: string) {
  const c = barControls().find((x) => x.id === `${NS}.${id}`);
  if (!c?.render) throw new Error(`no control ${id}`);
  const Render = c.render;
  return render(
    <Render context="paged.layout.document" placement="bar" compact={false} />,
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

/** Open the crease guide in the panel: the flow opens. */
async function openCreaseGuide(root: HTMLElement) {
  nextPick.push({
    name: "Crease guide.pdf",
    bytes: CREASE_GUIDE,
    mimeType: "application/pdf",
  });
  await drive(() => fireEvent.click(q(root, "[data-pdf-vectors-choose]")!));
  await waitFor(() => expect(barControls().length).toBeGreaterThan(0));
}

describe("the vector placement's control bar (09.70)", () => {
  it("is on the bar only while a file is open and not yet placed, in the host's layout contexts", async () => {
    const view = mountPanel();
    expect(barControls()).toEqual([]);
    await openCreaseGuide(view.container);
    expect(barControls().map((c) => c.id)).toEqual([
      `${NS}.source.page`,
      `${NS}.source.as`,
      `${NS}.placement.target`,
      `${NS}.placement.scale`,
      `${NS}.placement.size`,
      `${NS}.text.mode`,
      `${NS}.notes.summary`,
      `${NS}.actions.place`,
      `${NS}.actions.cancel`,
    ]);
    for (const c of barControls())
      expect(c.contexts).toEqual([...IMPORT_BAR_CONTEXTS]);
    expect(
      h
        .controlGroupsContributed()
        .filter((g) => g.id.startsWith(`${NS}.`))
        .map((g) => g.id),
    ).toEqual([
      `${NS}.source`,
      `${NS}.placement`,
      `${NS}.text`,
      `${NS}.notes`,
      `${NS}.actions`,
    ]);

    // Cancel on the bar: the flow closes, the bar's controls go, the panel
    // is back at its start and the publication is untouched.
    const before = nodes(await h.host.document.tree()).length;
    const cancel = control("actions.cancel");
    await drive(() =>
      fireEvent.click(q(cancel.container, '[data-pdf-bar="cancel"]')!),
    );
    expect(barControls()).toEqual([]);
    expect(
      h.controlGroupsContributed().filter((g) => g.id.startsWith(NS)),
    ).toEqual([]);
    expect(q(view.container, "[data-pdf-vectors-page]")).toBeNull();
    expect(nodes(await h.host.document.tree()).length).toBe(before);
  });

  it("DL-09.70 — source page 2 of a 200 × 280 mm guide halved on the bar is placed on page 7 as 100 × 140 mm, in one undo step", async () => {
    const view = mountPanel();
    const root = view.container;
    await openCreaseGuide(root);

    // Source n of N: page 2.
    const source = control("source.page");
    const sourceSelect = q<HTMLSelectElement>(source.container, "select")!;
    expect([...sourceSelect.options].map((o) => o.text)).toEqual([
      "1 of 4",
      "2 of 4",
      "3 of 4",
      "4 of 4",
    ]);
    await drive(() =>
      fireEvent.change(sourceSelect, { target: { value: "2" } }),
    );
    // The panel shows the same flow: page 2, 200 × 280 mm.
    expect(q<HTMLSelectElement>(root, "[data-pdf-vectors-page]")!.value).toBe(
      "2",
    );

    // The destination page: page 7.
    const pages = await pageIds();
    const target = control("placement.target");
    const targetSelect = q<HTMLSelectElement>(target.container, "select")!;
    await waitFor(() =>
      expect([...targetSelect.options].map((o) => o.text)).toContain("Page 7"),
    );
    await drive(() =>
      fireEvent.change(targetSelect, { target: { value: pages[6] } }),
    );
    expect(q<HTMLSelectElement>(root, "[data-pdf-vectors-target]")!.value).toBe(
      pages[6],
    );

    // Halve it: 50 %, and the size that lands reads 100 × 140 mm.
    const scale = control("placement.scale");
    const scaleField = q<HTMLInputElement>(scale.container, "input")!;
    await drive(() => {
      fireEvent.change(scaleField, { target: { value: "50" } });
      fireEvent.keyDown(scaleField, { key: "Enter" });
    });
    const size = control("placement.size");
    const sized = (label: string) =>
      Number(
        q<HTMLInputElement>(size.container, `input[aria-label="${label}"]`)!
          .value,
      ) / PT_PER_MM;
    await waitFor(() => expect(sized("Width")).toBeCloseTo(100, 1));
    expect(sized("Height")).toBeCloseTo(140, 1);

    // Text: editable frames; outlines would say what they lose.
    const text = control("text.mode");
    const textSelect = q<HTMLSelectElement>(text.container, "select")!;
    expect(textSelect.value).toBe("frames");
    expect(q(text.container, "[data-pdf-bar-outline-note]")).toBeNull();
    await drive(() =>
      fireEvent.change(textSelect, { target: { value: "outlines" } }),
    );
    const note = q(text.container, "[data-pdf-bar-outline-note]")!;
    expect(note.textContent).toBe("Text not searchable");
    expect(note.title).toBe(
      "Outlining turns letters into paths. You lose text editing and search.",
    );
    await drive(() =>
      fireEvent.change(textSelect, { target: { value: "frames" } }),
    );
    expect(q<HTMLSelectElement>(root, "[data-pdf-vectors-text]")!.value).toBe(
      "frames",
    );

    // The dry run's notes for these choices.
    const notes = control("notes.summary");
    await waitFor(() =>
      expect(
        q(notes.container, '[data-pdf-bar="notes"]')!.getAttribute(
          "data-pdf-bar-exceptions",
        ),
      ).not.toBeNull(),
    );

    // Place vectors: one item on page 7, 100 × 140 mm; the flow closes.
    const before = nodes(await h.host.document.tree());
    const place = control("actions.place");
    const placeButton = q<HTMLButtonElement>(
      place.container,
      '[data-pdf-bar="place"]',
    )!;
    expect(placeButton.disabled).toBe(false);
    expect(placeButton.textContent).toBe("Place vectors");
    await drive(() => fireEvent.click(placeButton));
    await waitFor(() =>
      expect(q(root, "[data-pdf-vectors-report]")).not.toBeNull(),
    );
    expect(barControls()).toEqual([]);
    const after = nodes(await h.host.document.tree());
    const seen = new Set(before.map((n) => n.id?.id).filter(Boolean));
    const pageSeven = after.find((n) => n.kind === "Page" && n.label === "7");
    const added = (pageSeven?.children ?? []).filter(
      (n) => n.id && !seen.has(n.id.id),
    );
    expect(added.length).toBe(1);
    expect(after.length).toBeGreaterThan(before.length);
    const [geometry] = await h.host.document.elementGeometry([
      added[0]!.id as ElementId,
    ]);
    const [top, left, bottom, right] = geometry!.bounds!;
    expect((right - left) / PT_PER_MM).toBeCloseTo(100, 0);
    expect((bottom - top) / PT_PER_MM).toBeCloseTo(140, 0);

    // One undo takes the whole placement away.
    await drive(() => h.host.document.undo());
    expect(nodes(await h.host.document.tree()).length).toBe(before.length);
  });
});
