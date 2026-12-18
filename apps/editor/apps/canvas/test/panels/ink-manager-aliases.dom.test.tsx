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

// The Ink manager's aliases (Direct Layout 19.08), over the real engine: an
// alias is staged with the plate count it makes, applied as one batch (one
// undo step) or cancelled, a loop is refused naming its plates, a chain is
// written as the plate it ends at, and the swatches never change.
//
// Not claimed as DL-19.08: its acceptance reads the plates in Separations,
// and the engine's `inkCoverage` (what the Separations panel lists) does not
// route the Ink manager's aliases before protocol 92 (engine ADR 1391, the
// separations track): with Fold red 2 aliased it still lists six plates.
// The test below holds the Ink manager's half, and opens Separations.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { InkManagerPanel } from "../../src/panels/color/ink-manager-panel";
import { apply, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

interface Reds {
  /** The spot swatches, by name. */
  spots: Record<string, string>;
  /** The two frames, one painted with each red. */
  frames: string[];
}

/** Spot swatches by name, and with `paint` one frame filled with each of
 *  the first two. */
const reds =
  (names: string[], paint = false): SceneBuilder<Reds> =>
  async ({ client, handle }) => {
    for (const name of names)
      await apply(client, {
        op: "createSwatch",
        args: {
          spec: {
            name,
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
    const spots = Object.fromEntries(
      names.map((n) => [n, rows.find((r) => r.name === n)!.selfId]),
    );
    const frames: string[] = [];
    if (paint) {
      const pageId = handle.pageIds[0];
      for (const [i, name] of names.slice(0, 2).entries()) {
        const made = await apply(client, {
          op: "insertFrame",
          args: { pageId, bounds: [72 + i * 200, 72, 200 + i * 200, 200] },
        } as never);
        const id = String((made.createdId as unknown as { id: string }).id);
        await apply(client, {
          op: "set",
          args: {
            address: `rectangle:${id}`,
            path: "frameFillColor",
            value: { type: "colorRef", value: spots[name] },
          },
        } as never);
        frames.push(id);
      }
    }
    return { spots, frames };
  };

type H = PanelHarness<Reds>;

const mount = (names: string[], paint = false) =>
  mountPanel(InkManagerPanel, {
    id: "paged.ink-manager",
    scene: reds(names, paint),
  });

const q = (h: H, selector: string) => h.root.querySelector(selector);
const row = (h: H, name: string) =>
  q(h, `[data-ink-spot="${CSS.escape(h.scene.spots[name]!)}"]`)!;
const stage = (h: H, from: string, to: string | null) =>
  h.choose(
    row(h, from).querySelector('[data-action="alias-ink"]') as HTMLElement,
    to === null ? "" : h.scene.spots[to]!,
  );
const output = (h: H, name: string) =>
  row(h, name).querySelector("[data-ink-output]")?.textContent;
const aliases = async (h: H) =>
  Object.fromEntries(
    (
      (await h.client.collection("inks")) as Array<{
        name: string;
        aliasTo: string | null;
      }>
    ).map((i) => [i.name, i.aliasTo]),
  );

describe("Ink manager: staged aliases", () => {
  test("Fold red 2 aliased to Fold red: five plates previewed, applied as one step, two distinct swatches", async () => {
    covers("panel:paged.ink-manager");
    const h = await mount(["Fold red", "Fold red 2"], true);
    const separations = h.spyCommand("paged.panel.show.paged.separations");
    const swatchesBefore = await h.client.collection("swatches");
    const colours = () =>
      Promise.all(
        ["Fold red", "Fold red 2"].map((n) =>
          h.get(`swatch:${h.scene.spots[n]}`, "color"),
        ),
      );
    const coloursBefore = await colours();
    expect(q(h, "[data-ink-plate-count]")?.textContent).toBe("6 plates");
    const from = h.mark();

    await stage(h, "Fold red 2", "Fold red");
    expect(h.mutations(from)).toEqual([]);
    expect(row(h, "Fold red 2").hasAttribute("data-ink-staged")).toBe(true);
    expect(output(h, "Fold red 2")).toBe("Output plate · Fold red");
    expect(output(h, "Fold red")).toBe("Own plate");
    expect(q(h, "[data-ink-plate-preview]")?.textContent).toBe(
      "6 plates → 5 plates. Fold red and Fold red 2 share one output plate.",
    );

    await h.click(q(h, '[data-action="apply-aliases"]')!);
    const sent = h.mutations(from);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.op).toBe("batch");
    expect(await aliases(h)).toEqual({
      "Fold red": null,
      "Fold red 2": h.scene.spots["Fold red"],
    });
    expect(q(h, "[data-ink-staged-aliases]")).toBeNull();
    expect(q(h, "[data-ink-plate-count]")?.textContent).toBe("5 plates");
    // The swatches are untouched: two spot swatches, each its own colour.
    expect(await h.client.collection("swatches")).toEqual(swatchesBefore);
    expect(await colours()).toEqual(coloursBefore);

    // One undo step takes the alias back.
    const log = await h.client.undoLog();
    expect(log.undo.at(-1)?.key).toBe("set:inkAliasTo");
    await h.client.undo();
    await h.settle();
    expect(await aliases(h)).toEqual({ "Fold red": null, "Fold red 2": null });

    // Separations, where the plates are shown as they print, opens from here.
    await h.click(q(h, '[data-action="open-separations"]')!);
    expect(separations).toHaveLength(1);
  });

  test("Cancel drops the staged aliases and writes nothing", async () => {
    covers("panel:paged.ink-manager");
    const h = await mount(["Fold red", "Fold red 2"]);
    const from = h.mark();
    await stage(h, "Fold red 2", "Fold red");
    await h.click(q(h, '[data-action="cancel-aliases"]')!);
    expect(h.mutations(from)).toEqual([]);
    expect(q(h, "[data-ink-staged-aliases]")).toBeNull();
    expect(
      row(h, "Fold red 2").querySelector<HTMLSelectElement>(
        '[data-action="alias-ink"]',
      )!.value,
    ).toBe("");
    expect(await aliases(h)).toEqual({ "Fold red": null, "Fold red 2": null });
  });

  test("a loop is refused before applying and names its plates", async () => {
    covers("panel:paged.ink-manager");
    const h = await mount(["Fold red", "Fold red 2"]);
    await stage(h, "Fold red 2", "Fold red");
    await h.click(q(h, '[data-action="apply-aliases"]')!);
    const from = h.mark();
    await stage(h, "Fold red", "Fold red 2");
    expect(q(h, "[data-ink-loop]")?.textContent).toBe(
      "These aliases loop: Fold red → Fold red 2 → Fold red. Give one of these inks its own plate or another alias.",
    );
    expect(row(h, "Fold red").hasAttribute("data-ink-conflict")).toBe(true);
    expect(row(h, "Fold red 2").hasAttribute("data-ink-conflict")).toBe(true);
    expect(output(h, "Fold red")).toBe("Output plate · none: the aliases loop");
    const applyButton = q(
      h,
      '[data-action="apply-aliases"]',
    ) as HTMLButtonElement;
    expect(applyButton.disabled).toBe(true);
    await h.click(applyButton);
    expect(h.mutations(from)).toEqual([]);
    expect(await aliases(h)).toEqual({
      "Fold red": null,
      "Fold red 2": h.scene.spots["Fold red"],
    });
  });

  test("an alias to an ink that is itself an alias is written as the plate its chain ends at", async () => {
    covers("panel:paged.ink-manager");
    const h = await mount(["Fold red", "Fold red 2", "Fold red 3"]);
    await stage(h, "Fold red 2", "Fold red");
    await h.click(q(h, '[data-action="apply-aliases"]')!);
    const from = h.mark();
    await stage(h, "Fold red 3", "Fold red 2");
    expect(output(h, "Fold red 3")).toBe(
      "Output plate · Fold red, through Fold red 2",
    );
    expect(q(h, "[data-ink-chain-note]")).not.toBeNull();
    expect(q(h, "[data-ink-plate-preview]")?.textContent).toBe(
      "6 plates → 5 plates. Fold red, Fold red 2, and Fold red 3 share one output plate.",
    );
    await h.click(q(h, '[data-action="apply-aliases"]')!);
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          ops: [
            {
              op: "set",
              args: {
                address: `swatch:${h.scene.spots["Fold red 3"]}`,
                path: "inkAliasTo",
                value: { type: "text", value: h.scene.spots["Fold red"] },
              },
            },
          ],
        },
      },
    ] as never);
    expect((await aliases(h))["Fold red 3"]).toBe(h.scene.spots["Fold red"]);
  });

  test("an alias to an ink converted to process prints on the process plates", async () => {
    covers("panel:paged.ink-manager");
    const h = await mount(["Fold red", "Fold red 2"]);
    await h.click(
      row(h, "Fold red").querySelector('[data-action="convert-to-process"]')!,
    );
    await stage(h, "Fold red 2", "Fold red");
    expect(output(h, "Fold red 2")).toBe(
      "Output plate · process, as Fold red converts",
    );
    expect(q(h, "[data-ink-plate-preview]")?.textContent).toBe(
      "5 plates → 4 plates.",
    );
  });

  test("a refused batch keeps the staged aliases and says why", async () => {
    covers("panel:paged.ink-manager");
    const h = await mount(["Fold red", "Fold red 2"]);
    const client = h.client as unknown as {
      mutate(m: unknown): Promise<unknown>;
    };
    client.mutate = async () => ({
      kind: "mutationFailed",
      payload: { error: { kind: "invalidValue", details: "not now" } },
    });
    await stage(h, "Fold red 2", "Fold red");
    await h.click(q(h, '[data-action="apply-aliases"]')!);
    expect(q(h, "[data-ink-write-error]")?.textContent).toContain(
      "The aliases were not applied",
    );
    expect(q(h, "[data-ink-staged-aliases]")).not.toBeNull();
    expect(row(h, "Fold red 2").hasAttribute("data-ink-staged")).toBe(true);
  });
});
