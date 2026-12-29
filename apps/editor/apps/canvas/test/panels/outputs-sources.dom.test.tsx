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

// Outputs as a target selector (the brief's 21.08): a search by format or
// file extension, the recent output jobs above the formats, and the
// sources a PNG is drawn from — the page in view, or one page object alone —
// each with its own preview, pixel size and scope. The chosen source is the
// editor's: Outputs closed and opened again keeps it, and the run draws it.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { useSyncExternalStore } from "react";
import { waitFor } from "@testing-library/react";

import type { ElementId, Mutation } from "@paged-media/client";
import {
  chooseOutputJob,
  createValueStore,
  type PanelProps,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  ExportInspectorPanel,
  OutputsPanel,
} from "../../src/panels/output/export-views";
import { setSelectedExportTarget } from "../../src/panels/output/export-targets";
import { apply, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { action, captureDownloads } from "./support/cockpit";

let capture: ReturnType<typeof captureDownloads>;
beforeEach(() => {
  // The output job and the image settings start from their defaults,
  // whatever an earlier file stored.
  localStorage.clear();
  localStorage.setItem(
    "paged.export.image.v1",
    JSON.stringify({
      dpi: 72,
      scope: "all",
      format: "png",
      quality: 0.9,
      range: "",
    }),
  );
  capture = captureDownloads();
});
afterEach(() => {
  capture.restore();
  unmountAll();
});

/** A page with one object named "Paper fold": 128 × 100 pt. */
const foldScene: SceneBuilder<{ fold: ElementId; pageId: string }> = async ({
  client,
  handle,
}) => {
  const pageId = handle.pageIds[0]!;
  const reply = await apply(client, {
    op: "insertFrame",
    args: { pageId, bounds: [400, 72, 500, 200] },
  } as Mutation);
  const fold = reply.createdId!;
  await apply(client, {
    op: "setElementProperty",
    args: {
      elementId: fold,
      path: "itemName",
      value: { type: "text", value: "Paper fold" },
    },
  } as Mutation);
  await apply(client, {
    op: "setElementProperty",
    args: {
      elementId: fold,
      path: "fillColor",
      value: { type: "swatchRef", value: "Color/Black" },
    },
  } as unknown as Mutation).catch(() => undefined);
  return { fold, pageId };
};

/** Whether Outputs is open (closed, then opened again). */
const OUTPUTS = createValueStore(true);

function Workspace(props: PanelProps) {
  const open = useSyncExternalStore(
    OUTPUTS.subscribe,
    OUTPUTS.get,
    OUTPUTS.get,
  );
  return (
    <>
      {open && (
        <div data-test-outputs>
          <OutputsPanel {...props} />
        </div>
      )}
      <div data-test-settings>
        <ExportInspectorPanel {...props} />
      </div>
    </>
  );
}

type H = PanelHarness<{ fold: ElementId; pageId: string }>;

const inOutputs = <T extends Element = HTMLElement>(h: H, selector: string) =>
  h.root.querySelector<T & Element>(
    `[data-test-outputs] ${selector}`,
  ) as T | null;
const source = (h: H, kind: string) =>
  inOutputs(h, `[data-outputs-source="${kind}"]`)!;
const preview = (h: H) => ({
  kind: inOutputs(h, "[data-outputs-preview]")?.getAttribute(
    "data-outputs-preview",
  ),
  size: inOutputs(h, "[data-outputs-preview-size]")?.textContent,
  scope: inOutputs(h, "[data-outputs-preview-scope]")?.textContent,
  src: inOutputs<HTMLImageElement>(h, "[data-outputs-preview-image]")?.src,
});

describe("Outputs (paged.outputs)", () => {
  test("DL-21.08 — Alternate between the page PNG and Paper fold. Verify distinct previews and pixel dimensions. Reopen Outputs and confirm the last selected source remains active", async () => {
    covers("panel:paged.outputs");
    OUTPUTS.set(true);
    const h: H = await mountPanel(Workspace, {
      id: "paged.outputs",
      scene: foldScene,
    });
    // The object a selection offers, by its own name.
    await h.select([h.scene.fold]);
    await h.settle();
    expect(source(h, "page").textContent).toBe(
      "Whole page 1 · Page image · 612 × 792 px",
    );
    await waitFor(() =>
      expect(source(h, "selection").textContent).toBe(
        "Paper fold · Object image",
      ),
    );

    // Paper fold: its own preview, pixel size and scope.
    let from = h.mark();
    await h.click(source(h, "selection"));
    await waitFor(() => expect(preview(h).src).toBeTruthy());
    expect(source(h, "object").textContent).toBe(
      "Paper fold · Object image · 128 × 100 px",
    );
    expect(source(h, "object").hasAttribute("data-selected")).toBe(true);
    const fold = preview(h);
    expect(fold.kind).toBe("object");
    expect(fold.size).toBe("128 × 100 px");
    expect(fold.scope).toBe(
      "Only this object: the page and every other page object are left out.",
    );
    // Drawn alone: the object, clipped to its own region.
    expect(
      h.sent("requestSnapshot", from).map((m) => m.payload),
    ).toContainEqual(
      expect.objectContaining({
        pageId: h.scene.pageId,
        only: [h.scene.fold],
        clip: { x: 72, y: 400, width: 128, height: 100 },
      }),
    );

    // The page PNG: another preview, the page's pixels and scope.
    from = h.mark();
    await h.click(source(h, "page"));
    await waitFor(() => expect(preview(h).kind).toBe("page"));
    await waitFor(() => expect(preview(h).src).toBeTruthy());
    await waitFor(() => expect(preview(h).src).not.toBe(fold.src));
    const page = preview(h);
    expect(page.size).toBe("612 × 792 px");
    expect(page.scope).toBe("The whole page as it prints.");
    expect(source(h, "page").hasAttribute("data-selected")).toBe(true);
    expect(source(h, "object").hasAttribute("data-selected")).toBe(false);
    expect(
      h
        .sent("requestSnapshot", from)
        .some((m) => (m.payload as { only?: unknown }).only === undefined),
    ).toBe(true);

    // And back to Paper fold: its own preview again.
    await h.click(source(h, "object"));
    await waitFor(() => expect(preview(h).kind).toBe("object"));
    await waitFor(() => expect(preview(h).src).toBe(fold.src));
    expect(preview(h).size).toBe("128 × 100 px");

    // Outputs closed and opened again: Paper fold is still the source.
    await h.act(() => OUTPUTS.set(false));
    expect(inOutputs(h, "[data-outputs-png-sources]")).toBeNull();
    await h.act(() => OUTPUTS.set(true));
    await h.settle();
    expect(source(h, "object").hasAttribute("data-selected")).toBe(true);
    expect(source(h, "page").hasAttribute("data-selected")).toBe(false);
    await waitFor(() => expect(preview(h).kind).toBe("object"));
    expect(preview(h).size).toBe("128 × 100 px");
  });

  test("the run draws the chosen object alone, one file named after it", async () => {
    covers("panel:paged.export-inspector");
    OUTPUTS.set(true);
    const h: H = await mountPanel(Workspace, {
      id: "paged.outputs",
      scene: foldScene,
    });
    await h.select([h.scene.fold]);
    await waitFor(() => expect(source(h, "selection")).not.toBeNull());
    await h.click(source(h, "selection"));
    await waitFor(() => expect(source(h, "object")).not.toBeNull());
    const settings = h.root.querySelector<HTMLElement>("[data-test-settings]")!;
    expect(
      settings.querySelector("[data-export-image-source]")!.textContent,
    ).toBe("Paper fold alone");
    expect(
      settings.querySelector("[data-export-image-size]")!.textContent,
    ).toBe("128 × 100 px");
    // Pages do not apply to one object.
    expect(settings.querySelector("[data-export-image-scope]")).toBeNull();
    const from = h.mark();
    await h.click(action(settings, "export-inspector-run-image"));
    await waitFor(() => expect(capture.downloads.length).toBe(1));
    expect(capture.downloads.map((d) => d.name)).toEqual(["Paper fold.png"]);
    expect(h.sent("requestSnapshot", from).map((m) => m.payload)).toEqual([
      {
        pageId: h.scene.pageId,
        targetWidthPx: 128,
        dpi: 72,
        only: [h.scene.fold],
        clip: { x: 72, y: 400, width: 128, height: 100 },
        background: "transparent",
      },
    ]);
  });

  test("the search finds a format by its name or file extension", async () => {
    covers("panel:paged.outputs");
    OUTPUTS.set(true);
    const h = await mountPanel(OutputsPanel, { id: "paged.outputs" });
    const search = h.root.querySelector<HTMLInputElement>(
      "[data-outputs-search]",
    )!;
    expect(search.getAttribute("aria-label")).toBe(
      "Find a format or file extension",
    );
    const shown = () =>
      [...h.root.querySelectorAll("[data-output-nav]")].map((r) =>
        r.getAttribute("data-output-nav"),
      );
    await h.user.type(search, ".jpg");
    await h.settle();
    expect(shown()).toEqual(["image", "social"]);
    // The recents and the sources step aside while a search is on.
    expect(h.root.querySelector("[data-outputs-png-sources]")).toBeNull();
    await h.user.clear(search);
    await h.user.type(search, "pdf");
    await h.settle();
    expect(shown()).toEqual(["pdf-x4"]);
  });

  test("Recent presets: the jobs used lead, and choosing one makes it the job", async () => {
    covers("panel:paged.outputs");
    OUTPUTS.set(true);
    const h = await mountPanel(OutputsPanel, { id: "paged.outputs" });
    const t = (key: string) => key;
    const colour = { print: { intentActive: false }, profiles: [] };
    for (const job of ["builtin:print-marks", "builtin:screen"])
      await h.act(() => chooseOutputJob(h.scope, job, t, colour));
    await h.settle();
    const recent = () =>
      [...h.root.querySelectorAll("[data-outputs-recent-job]")].map((r) =>
        r.getAttribute("data-outputs-recent-job"),
      );
    expect(recent().slice(0, 2)).toEqual([
      "builtin:screen",
      "builtin:print-marks",
    ]);
    await h.act(() => setSelectedExportTarget(h.scope, "image"));
    await h.click(
      h.root.querySelector('[data-outputs-recent-job="builtin:print-marks"]')!,
    );
    expect(recent()[0]).toBe("builtin:print-marks");
    expect(
      h.root
        .querySelector('[data-outputs-recent-job="builtin:print-marks"]')!
        .hasAttribute("data-selected"),
    ).toBe(true);
  });
});
