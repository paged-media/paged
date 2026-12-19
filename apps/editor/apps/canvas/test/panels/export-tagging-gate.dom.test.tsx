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

// Export tagging is gated until an export writes what it maps (the brief's
// 21.05; editor ADR 207, amendment of 2026-12-19). A release build of the
// standard profile registers no Export tagging panel, so no mapping
// control, menu row, search result or Window entry; a development build's
// panel locates a use of a style; and the panel may only be registered as
// backed once an export writes a character style's tags.

import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useEffect } from "react";

import { CanvasClient, type Mutation } from "@paged-media/client";
import {
  createEditorScope,
  notifyPalette,
  resolveProfile,
  PagedShell,
  useRegistries,
  type ModeContribution,
  type ShellRegistries,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import "../../src/app/strings";
import { registeredSurfaces } from "../../src/app/registered-surfaces";
import { OUTPUT_PANELS } from "../../src/panels/output/contributions";
import { ExportTaggingPanel } from "../../src/panels/output/export-tagging-panel";
import { PRESETS } from "../../src/profiles/presets";
import {
  apply,
  richScene,
  type RichScene,
  type SceneBuilder,
} from "./fixtures";
import { EngineWorker, headlessEngine } from "./engine-worker";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

const PANEL = "paged.export-tagging";

const MODES: ModeContribution[] = [
  { id: "design", title: "Design", icon: "mode-design", order: 0 },
];

function Capture({ onReady }: { onReady(r: ShellRegistries): void }) {
  const registries = useRegistries();
  useEffect(() => {
    onReady(registries);
  });
  return null;
}

afterEach(() => {
  cleanup();
  unmountAll();
});

async function settle() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

const inter = new Uint8Array(
  readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
);

/** The rich scene set in Inter (so it lays out and exports), its second
 *  paragraph ("Second paragraph") in the "Heading" style, and a PDF tag on
 *  the "Bold" character style ("Hello"). */
const scene: SceneBuilder<RichScene> = async (ctx) => {
  const s = await richScene(ctx);
  await ctx.client.registerFont("Inter", inter);
  await apply(ctx.client, {
    op: "set",
    args: {
      address: `storyRange:${s.storyId}@0..${s.text.length}`,
      path: "characterFontFamily",
      value: { type: "text", value: "Inter" },
    },
  } as Mutation);
  await apply(ctx.client, {
    op: "applyStyle",
    args: {
      storyId: s.storyId,
      start: 12,
      end: 13,
      style: s.paragraphStyle,
      scope: "paragraph",
    },
  } as Mutation);
  await apply(ctx.client, {
    op: "setStyleExportTag",
    args: { styleId: s.characterStyle, exportType: "PDF", tag: "Emphasis" },
  } as Mutation);
  return s;
};

async function until(h: PanelHarness<unknown>, ok: () => boolean) {
  for (let i = 0; i < 100 && !ok(); i++) {
    await h.settle();
    await h.act(() => new Promise((r) => setTimeout(r, 10)));
  }
}

/** The text cursor the panel last asked for. */
const lastSelection = (h: PanelHarness<unknown>, from: number) =>
  h
    .sent("setSelection", from)
    .map((m) => (m.payload as { selection: unknown }).selection)
    .at(-1) as { storyId: string; start: number; end: number } | undefined;

describe("Export tagging: gated until supported", () => {
  test("DL-21.05 — a release profile shows no mapping control and no Export tagging entry in menus, search or Window; a development build's Locate example goes to a use of the style; the panel stays unbacked while no export writes a character style's tags", async () => {
    covers("panel:paged.export-tagging");

    // A release build of the standard profile.
    const full = resolveProfile({ extends: "full" }, PRESETS).profile;
    const release = registeredSurfaces(full, false);
    expect(release.panels.map((p) => p.id)).not.toContain(PANEL);
    const scope = createEditorScope();
    const { worker } = await headlessEngine();
    const engine = new EngineWorker(worker);
    const client = new CanvasClient({
      workerFactory: () => engine as unknown as Worker,
    });
    await client.newBlankDocument(612, 792);
    let registries: ShellRegistries | null = null;
    const view = render(
      <PagedShell
        client={client}
        scope={scope}
        ownsPage={false}
        guardUnload={false}
        panels={[...release.panels]}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
        initialMode="design"
        canvasComponent={() => <div data-test-canvas />}
      >
        <Capture
          onReady={(r) => {
            registries = r;
          }}
        />
      </PagedShell>,
    );
    await settle();
    const r = registries as ShellRegistries | null;
    if (!r) throw new Error("the shell did not mount");
    // Not in a menu, the Window menu included.
    const rows = r.menus
      .list()
      .filter(
        (m) => m.command.includes(PANEL) || /export tagging/i.test(m.path),
      );
    expect(rows).toEqual([]);
    // The Window menu is there, with the panels the release registers.
    expect(
      r.menus
        .list()
        .some(
          (m) =>
            m.path.startsWith("Window") &&
            m.command === "paged.panel.show.paged.export-center",
        ),
    ).toBe(true);
    // No command opens it.
    expect(r.commands.get(`paged.panel.show.${PANEL}`)).toBeUndefined();
    // Not in search.
    await act(async () => notifyPalette(scope, "open"));
    const input = await waitFor(() => {
      const el = document.body.querySelector<HTMLInputElement>("[cmdk-input]");
      if (!el) throw new Error("no palette");
      return el;
    });
    act(() => {
      fireEvent.change(input, { target: { value: "Export tagging" } });
    });
    await settle();
    const found = [
      ...document.body.querySelectorAll<HTMLElement>("[cmdk-item]"),
    ].map((el) => el.getAttribute("data-value") ?? "");
    expect(found.filter((v) => v.includes("export-tagging"))).toEqual([]);
    // No mapping control anywhere.
    expect(
      document.body.querySelector(
        "[data-export-tagging-panel], [data-export-tagging-pdf]",
      ),
    ).toBeNull();
    view.unmount();
    cleanup();

    // A development build: Locate example puts the text cursor in text
    // set in the chosen style.
    const h = await mountPanel(ExportTaggingPanel, { id: PANEL, scene });
    await until(
      h,
      () =>
        h.root.querySelector('[data-export-tagging-panel="ready"]') !== null,
    );
    const { storyId, paragraphStyle, characterStyle, text } =
      h.scene as RichScene;
    await h.click(
      h.root.querySelector<HTMLElement>(
        `[data-export-tagging-style="${paragraphStyle}"]`,
      )!,
    );
    let from = h.sent().length;
    await h.click(
      h.root.querySelector<HTMLElement>(
        '[data-cockpit-action="export-tagging-locate"]',
      )!,
    );
    await until(h, () => lastSelection(h, from) !== undefined);
    // The first word of the Heading paragraph, "Second paragraph".
    const atHeading = lastSelection(h, from)!;
    expect(atHeading.storyId).toBe(storyId);
    expect(text.slice(atHeading.start, atHeading.end)).toBe("Second");

    await h.click(
      h.root.querySelector<HTMLElement>('[data-scope="character"]')!,
    );
    await until(
      h,
      () =>
        h.root.querySelector(
          `[data-export-tagging-style="${characterStyle}"]`,
        ) !== null,
    );
    await h.click(
      h.root.querySelector<HTMLElement>(
        `[data-export-tagging-style="${characterStyle}"]`,
      )!,
    );
    from = h.sent().length;
    await h.click(
      h.root.querySelector<HTMLElement>(
        '[data-cockpit-action="export-tagging-locate"]',
      )!,
    );
    await until(h, () => lastSelection(h, from) !== undefined);
    // "Hello", the text the Bold style is applied to.
    const atBold = lastSelection(h, from)!;
    expect(atBold).toMatchObject({ storyId, start: 0, end: 5 });

    // The guard: the panel is registered as backed only once an export
    // writes a character style's tags. Bold carries the PDF tag
    // "Emphasis"; the tagged PDF shows whether any export writes it.
    const pdf = await h.client.exportPdf({ tagged: true } as never);
    const written = new TextDecoder("latin1")
      .decode(pdf.bytes)
      .includes("/Emphasis");
    expect({
      backed: OUTPUT_PANELS.exportTagging.unbacked !== true,
      written,
    }).not.toEqual({ backed: true, written: false });
    expect(OUTPUT_PANELS.exportTagging.unbacked).toBe(true);
  });
});
