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

// Separations & Ink Limit (paged.separations). Two readings: the swatch
// ink limit (exact palette arithmetic, no profile needed) and the
// rendered plates per page (the inkCoverage collection, the document's
// inks, which need no CMYK working profile either since engine ADR 1380).
// The public repository carries no ICC profile, so the plate rows are
// asserted without one.

import { afterEach, describe, expect, test } from "bun:test";
import {
  CANVAS_POINTER,
  PLATE_VIEW,
  ViewSettingsSync,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { SeparationsPanel } from "../../src/panels/output/separations-panel";
import { apply } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { inkSwatches, pill } from "./support/cockpit";

afterEach(unmountAll);

type H = PanelHarness<void>;

const mount = () =>
  mountPanel(SeparationsPanel, {
    id: "paged.separations",
    scene: ({ client }) => inkSwatches(client),
  });

const preset = (h: H, value: number) =>
  h.root.querySelector<HTMLButtonElement>(
    `[data-ink-limit-preset="${value}"]`,
  )!;

const over = (h: H) =>
  [...h.root.querySelectorAll("[data-swatch-over-limit]")].map(
    (row) => row.textContent,
  );

describe("Separations: the swatch ink limit", () => {
  test("the four press presets, sheet-fed coated 300 % pressed by default", async () => {
    covers("panel:paged.separations");
    const h = await mount();
    expect(
      [...h.root.querySelectorAll("[data-ink-limit-preset]")].map((b) => [
        b.textContent,
        b.getAttribute("aria-pressed"),
      ]),
    ).toEqual([
      ["Sheet-fed coated 300%", "true"],
      ["Web coated 280%", "false"],
      ["Uncoated 260%", "false"],
      ["Newsprint 240%", "false"],
    ]);
  });

  test("at 300 %: only the swatch above it, a 300 % swatch is within", async () => {
    covers("panel:paged.separations");
    const h = await mount();
    expect(over(h)).toEqual(["Registration-ish400%"]);
    expect(pill(h.root, "swatch-limit-state")).toEqual({
      text: "1 over",
      tone: "error",
    });
  });

  test("a lower preset re-reads the palette: rich black goes over, highest first", async () => {
    covers("panel:paged.separations");
    const h = await mount();
    const from = h.mark();
    await h.click(preset(h, 280));
    expect(preset(h, 280).getAttribute("aria-pressed")).toBe("true");
    expect(preset(h, 300).getAttribute("aria-pressed")).toBe("false");
    expect(over(h)).toEqual(["Registration-ish400%", "Rich Black300%"]);
    expect(pill(h.root, "swatch-limit-state")?.text).toBe("2 over");
    // A re-threshold, not a re-read: nothing reaches the engine.
    expect(h.sent(undefined, from)).toEqual([]);
  });

  test("a palette within the limit reads Within limit", async () => {
    covers("panel:paged.separations");
    const h = await mountPanel(SeparationsPanel, { id: "paged.separations" });
    expect(over(h)).toEqual([]);
    expect(pill(h.root, "swatch-limit-state")).toEqual({
      text: "Within limit",
      tone: "ok",
    });
  });

  test("an RGB swatch is counted as uncheckable, not hidden", async () => {
    covers("panel:paged.separations");
    const h = await mount();
    expect(
      h.root.querySelector("[data-swatch-unseparable]")?.textContent,
    ).toContain("1 swatch(es) — RGB, Lab or mixed-ink — have no ink breakdown");
  });

  test("a swatch added while open is checked at once", async () => {
    covers("panel:paged.separations");
    const h = await mount();
    await h.mutate({
      op: "createSwatch",
      args: {
        spec: {
          name: "Heavy",
          space: "CMYK",
          value: [100, 100, 100, 50],
          model: "Process",
        },
      },
    } as never);
    expect(over(h)).toEqual(["Registration-ish400%", "Heavy350%"]);
  });
});

describe("Separations: plates", () => {
  test("without a working CMYK profile the plates are still read: the document's inks need none", async () => {
    covers("panel:paged.separations");
    const h = await mount();
    const coverage = (await h.client.collection("inkCoverage")) as Array<{
      separationAvailable: boolean;
    }>;
    // Engine ADR 1380: a CMYK swatch keeps its inks without a profile.
    expect(coverage.map((c) => c.separationAvailable)).toEqual([true]);
    expect(h.root.querySelector("[data-separations-unavailable]")).toBeNull();
    // The page-coverage verdict has a lane to read it from.
    expect(pill(h.root, "page-limit-state")?.text).toBe("Within limit");
  });

  test("no document: asks for one", async () => {
    covers("panel:paged.separations");
    const h = await mountPanel(SeparationsPanel, {
      id: "paged.separations",
      document: "none",
    });
    expect(h.root.textContent).toContain("Open a document to separate it.");
  });
});

describe("Separations: the 320 % detail at a 300 % limit", () => {
  test("DL-21.11 — a 320 % rich black stays flagged at a 300 % limit while page sampling reads 0 % and reports no peak", async () => {
    covers("panel:paged.separations");
    const h = await mountPanel(SeparationsPanel, {
      id: "paged.separations",
      scene: async ({ client }) => {
        await apply(client, {
          op: "createSwatch",
          args: {
            spec: {
              name: "Rich Black 320",
              space: "CMYK",
              value: [80, 70, 70, 100],
              model: "Process",
            },
          },
        } as never);
      },
    });
    // The page sampling: nothing measured, no peak to report.
    const coverage = (await h.client.collection("inkCoverage")) as Array<{
      separatedPct: number;
      maxTacPct: number;
    }>;
    expect(coverage.map((c) => [c.separatedPct, c.maxTacPct])).toEqual([
      [0, 0],
    ]);
    // The exact recipe total flags the swatch all the same.
    expect(over(h)).toEqual(["Rich Black 320320%"]);
    expect(pill(h.root, "swatch-limit-state")).toEqual({
      text: "1 over",
      tone: "error",
    });
    // A change to the limit re-reads the recipes, nothing else.
    const from = h.mark();
    await h.click(preset(h, 240));
    expect(over(h)).toEqual(["Rich Black 320320%"]);
    expect(h.sent(undefined, from)).toEqual([]);
  });
});

/** The panel and the view settings' one sender, as the chrome mounts them. */
function PanelWithSync() {
  return (
    <>
      <ViewSettingsSync />
      <SeparationsPanel />
    </>
  );
}

/** A frame filled with Rich Black (75/68/67/90: 300 %) on the first page. */
async function richBlackFrame({
  client,
  handle,
}: {
  client: PanelHarness<void>["client"];
  handle: { pageIds: readonly string[] };
}): Promise<{ pageId: string }> {
  await inkSwatches(client);
  const swatches = (await client.collection("swatches")) as Array<{
    selfId: string;
    name: string;
  }>;
  const rich = swatches.find((s) => s.name === "Rich Black")!.selfId;
  const pageId = handle.pageIds[0]!;
  const frame = await apply(client, {
    op: "insertFrame",
    args: { pageId, bounds: [72, 72, 272, 272] },
  } as never);
  await apply(client, {
    op: "set",
    args: {
      address: `rectangle:${frame.createdId!.id}`,
      path: "frameFillColor",
      value: { type: "colorRef", value: rich },
    },
  } as never);
  return { pageId };
}

/** Settle until `found` answers something. */
async function until(h: PanelHarness<unknown>, found: () => unknown) {
  for (let i = 0; i < 200; i++) {
    if (found()) return;
    await h.settle();
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("timed out");
}

const toggle = (h: PanelHarness<unknown>, inkId: string) =>
  h.root.querySelector<HTMLButtonElement>(`[data-plate-toggle="${inkId}"]`)!;

const lastViewSettings = (h: PanelHarness<unknown>) =>
  (
    h.sent("setViewSettings").at(-1)?.payload as {
      settings?: { plates?: { plates: string[]; mode: string } };
    }
  )?.settings?.plates;

describe("Separations: the plate view", () => {
  test("the four process plates are listed, the canvas on its composite", async () => {
    covers("panel:paged.separations");
    const h = await mount();
    expect(
      [...h.root.querySelectorAll("[data-plate-toggle]")].map((b) => [
        b.getAttribute("data-plate-toggle"),
        b.getAttribute("aria-pressed"),
      ]),
    ).toEqual([
      ["cyan", "false"],
      ["magenta", "false"],
      ["yellow", "false"],
      ["black", "false"],
    ]);
    expect(
      h.root
        .querySelector("[data-plate-view-composite]")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(pill(h.root, "plate-view-state")?.text).toBe("Composite");
    expect(h.scope.get(PLATE_VIEW).get()).toBeNull();
  });

  test("switching plates shows them on the canvas: the view settings carry them, then the composite again", async () => {
    covers("panel:paged.separations");
    const h = await mountPanel(PanelWithSync, {
      id: "paged.separations",
      scene: ({ client }) => inkSwatches(client),
    });
    expect(lastViewSettings(h)).toBeUndefined();

    await h.click(toggle(h, "magenta"));
    expect(h.scope.get(PLATE_VIEW).get()).toEqual({
      plates: ["magenta"],
      mode: "color",
    });
    expect(toggle(h, "magenta").getAttribute("aria-pressed")).toBe("true");
    expect(lastViewSettings(h)).toEqual({ plates: ["magenta"], mode: "color" });
    expect(pill(h.root, "plate-view-state")?.text).toBe("Plates");

    // A second plate joins in the list's order; grayscale keeps them.
    await h.click(toggle(h, "cyan"));
    await h.click(h.root.querySelector('[data-plate-mode="gray"]')!);
    expect(lastViewSettings(h)).toEqual({
      plates: ["cyan", "magenta"],
      mode: "gray",
    });

    // The engine holds the plates it was given.
    const settings = (await h.client.setViewSettings({
      mode: "preview",
      plates: { plates: ["black"], mode: "gray" },
    } as never)) as { plates?: unknown };
    expect(settings.plates).toEqual({ plates: ["black"], mode: "gray" });

    await h.click(h.root.querySelector("[data-plate-view-composite]")!);
    expect(h.scope.get(PLATE_VIEW).get()).toBeNull();
    expect(lastViewSettings(h)).toBeUndefined();
  });

  test("All plates shows every plate the job prints; a plate unchecked leaves the others", async () => {
    covers("panel:paged.separations");
    const h = await mount();
    await h.click(h.root.querySelector("[data-plate-view-all]")!);
    expect(h.scope.get(PLATE_VIEW).get()?.plates).toEqual([
      "cyan",
      "magenta",
      "yellow",
      "black",
    ]);
    await h.click(toggle(h, "yellow"));
    expect(h.scope.get(PLATE_VIEW).get()?.plates).toEqual([
      "cyan",
      "magenta",
      "black",
    ]);
    expect(
      h.root
        .querySelector("[data-plate-view-all]")
        ?.getAttribute("aria-pressed"),
    ).toBe("false");
  });

  test("the ink at the pointer is read off the plates: each plate's tint and the total", async () => {
    covers("panel:paged.separations");
    const h = await mountPanel(SeparationsPanel, {
      id: "paged.separations",
      scene: richBlackFrame,
    });
    expect(h.root.querySelector("[data-ink-at-total]")?.textContent).toBe("—");
    await h.act(() =>
      h.scope.get(CANVAS_POINTER).set({
        pageId: h.scene.pageId as never,
        pagePoint: [150, 150],
        docPoint: [150, 150],
      }),
    );
    await until(
      h,
      () => h.root.querySelector("[data-ink-at-total]")?.textContent !== "—",
    );
    expect(h.root.querySelector("[data-ink-at-total]")?.textContent).toBe(
      "Total 300%",
    );
    expect(
      ["cyan", "magenta", "yellow", "black"].map(
        (id) =>
          h.root.querySelector(`[data-plate-ink-at="${id}"]`)?.textContent,
      ),
    ).toEqual(["75%", "68%", "67%", "90%"]);
    expect(h.root.querySelector("[data-ink-at-unmeasured]")).toBeNull();
    expect(h.sent("requestInkAt").at(-1)?.payload).toEqual({
      pageId: h.scene.pageId,
      point: [150, 150],
    });
  });
});

/** Two spot reds and a rich black, each on a frame of the first page. */
async function twoReds({
  client,
  handle,
}: {
  client: PanelHarness<void>["client"];
  handle: { pageIds: readonly string[] };
}): Promise<{ red: string; red2: string }> {
  await inkSwatches(client);
  for (const [name, value] of [
    ["Fold red", [0, 90, 85, 0]],
    ["Fold red 2", [0, 85, 80, 5]],
  ] as const) {
    await apply(client, {
      op: "createSwatch",
      args: { spec: { name, space: "CMYK", value, model: "Spot" } },
    } as never);
  }
  const swatches = (await client.collection("swatches")) as Array<{
    selfId: string;
    name: string;
  }>;
  const id = (name: string) => swatches.find((s) => s.name === name)!.selfId;
  const pageId = handle.pageIds[0]!;
  const fills = [id("Fold red"), id("Fold red 2"), id("Rich Black")];
  for (const [i, fill] of fills.entries()) {
    const frame = await apply(client, {
      op: "insertFrame",
      args: { pageId, bounds: [72 + i * 120, 72, 172 + i * 120, 272] },
    } as never);
    await apply(client, {
      op: "set",
      args: {
        address: `rectangle:${frame.createdId!.id}`,
        path: "frameFillColor",
        value: { type: "colorRef", value: fill },
      },
    } as never);
  }
  return { red: id("Fold red"), red2: id("Fold red 2") };
}

describe("Separations: the Ink Manager's alias", () => {
  test("DL-19.08 — Fold red 2 aliased to Fold red: five plates in Separations, both reds on one plate, two swatches in the publication", async () => {
    covers("panel:paged.separations");
    const h = await mountPanel(SeparationsPanel, {
      id: "paged.separations",
      scene: twoReds,
    });
    const plates = () =>
      [...h.root.querySelectorAll("[data-job-plate]")].map((p) =>
        p.getAttribute("data-job-plate"),
      );
    expect(plates()).toHaveLength(6);
    await h.mutate({
      op: "setInkSetting",
      args: {
        spotId: h.scene.red2,
        convertToProcess: false,
        aliasTo: h.scene.red,
      },
    } as never);
    await until(h, () => plates().length === 5);
    expect([...plates()].sort()).toEqual(
      ["black", "cyan", h.scene.red, "magenta", "yellow"].sort(),
    );
    // The plate view lists the one red plate beside the process plates.
    expect(
      [...h.root.querySelectorAll("[data-plate-toggle]")].map((b) =>
        b.getAttribute("data-plate-toggle"),
      ),
    ).toEqual(["cyan", "magenta", "yellow", "black", h.scene.red]);
    // Both red objects print on it: the ink at each reads that plate.
    for (const y of [122, 242]) {
      const reply = await h.client.send({
        kind: "requestInkAt",
        payload: { pageId: h.handle!.pageIds[0]!, point: [150, y] },
      });
      const reading = reply.kind === "inkAt" ? reply.payload : null;
      const red = reading?.plates.find((p) => p.inkId === h.scene.red);
      expect(red?.tintPct).toBeGreaterThan(99);
      expect(reading?.plates.map((p) => p.inkId)).not.toContain(h.scene.red2);
    }
    // The publication keeps two distinct swatches: an alias is output only.
    const swatches = (await h.client.collection("swatches")) as Array<{
      selfId: string;
    }>;
    expect(
      swatches.filter(
        (s) => s.selfId === h.scene.red || s.selfId === h.scene.red2,
      ),
    ).toHaveLength(2);
  });
});
