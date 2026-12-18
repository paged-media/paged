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

// The GENERATIVE panel (WP8.3, draw ADR 369), RENDERED (happy-dom) against
// the real engine: a prompt and a button per job, the same commands behind
// them, one undo step each, and the host's refusal shown as it was said.

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";

import type {
  ElementId,
  ObjectModelContribution,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import { fakeMlProvider } from "@paged-media/plugin-sdk";

import { drawBundle, GENERATIVE_PANEL_ID, leafIdsOf } from "../../src";
import { packageWithSpread } from "../fixtures/build-idml";
import { openHost } from "../headless/host";
import {
  mountContributed,
  settle,
  squareItem,
  teardownPanels,
} from "./harness";

const A = { kind: "polygon", id: "pa" } as ElementId;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="10" y="10" width="80" height="80" fill="#336699"/></svg>`;

const aiModel = (
  complete: (prompt: string) => string,
): ObjectModelContribution => ({
  kinds: [],
  commands: [
    {
      id: "paged.ai.complete",
      title: "Ask Claude for text",
      args: {
        kind: "struct",
        fields: { prompt: { kind: "text", multiline: true } },
      },
      result: { kind: "text", multiline: true },
      handler: async (_ctx, args) =>
        complete((args as { prompt: string }).prompt),
    },
  ],
});

describe("the Generative panel", () => {
  let h: HeadlessHost;
  let ai: { dispose(): void } | null = null;
  let answer: (prompt: string) => string;
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  beforeEach(async () => {
    await h.load(packageWithSpread(squareItem("pa", 40, 40, 60)));
    await h.host.selection.set([]);
    answer = () => SVG;
    ai?.dispose();
    ai = h.objects.register({
      plugin: "paged.ai",
      model: aiModel((p) => answer(p)),
    });
  });
  afterEach(() => teardownPanels(h));

  it("Text to vector: the Draw button needs a prompt, draws the agent's SVG in one undo step", async () => {
    covers("panel:media.paged.draw.panel.generative");
    const panel = await mountContributed(h, GENERATIVE_PANEL_ID);
    expect(panel.disabled("[data-draw-generative-draw]")).toBe(true);
    panel.change("[data-draw-generative-subject]", "a blue square");
    await settle();
    expect(panel.disabled("[data-draw-generative-draw]")).toBe(false);
    const before = leafIdsOf(await h.host.document.tree()).length;
    await panel.click('[data-draw-generative-route-option="agent"]');
    await panel.click("[data-draw-generative-draw]");
    await settle();
    expect(leafIdsOf(await h.host.document.tree()).length).toBeGreaterThan(
      before,
    );
    await h.host.document.undo();
    expect(leafIdsOf(await h.host.document.tree()).length).toBe(before);
  });

  it("a refusal (no agent) is shown in the panel, in the host's words", async () => {
    covers("panel:media.paged.draw.panel.generative");
    ai?.dispose();
    ai = null;
    const panel = await mountContributed(h, GENERATIVE_PANEL_ID);
    panel.change("[data-draw-generative-subject]", "anything");
    await panel.click('[data-draw-generative-route-option="agent"]');
    await settle();
    await panel.click("[data-draw-generative-draw]");
    await settle();
    expect(panel.text()).toContain("no Claude agent");
  });

  it("Generative recolor: the wish is sent, the selection's colour changes in one undo step", async () => {
    covers("panel:media.paged.draw.panel.generative");
    await h.host.document.mutate({
      op: "batch",
      args: {
        ops: [
          {
            op: "createSwatch",
            args: {
              spec: {
                selfId: "Color/ugr",
                name: "#ff0000",
                space: "RGB",
                value: [255, 0, 0],
              },
            },
          },
          {
            op: "setElementProperty",
            args: {
              elementId: A,
              path: "frameFillColor",
              value: { type: "colorRef", value: "Color/ugr" },
            },
          },
        ] as never,
      },
    });
    await h.host.selection.set([A]);
    answer = () => '{"Color/ugr":"#003366"}';
    const panel = await mountContributed(h, GENERATIVE_PANEL_ID);
    await panel.click('[data-draw-generative-tab="recolor"]');
    expect(panel.disabled("[data-draw-generative-recolor]")).toBe(true);
    panel.change("[data-draw-generative-wish]", "deep navy");
    await settle();
    await panel.click("[data-draw-generative-recolor]");
    await settle();
    const props = await h.host.document.elementProperties(A);
    const ref = props?.entries.find((e) => e.path === "frameFillColor")?.value
      ?.value;
    expect(ref).not.toBe("Color/ugr");
    await h.host.document.undo();
    const back = await h.host.document.elementProperties(A);
    expect(
      back?.entries.find((e) => e.path === "frameFillColor")?.value?.value,
    ).toBe("Color/ugr");
  });
});

// DIRECT LAYOUT 24.12 — the acceptance: choose local generation, the
// trace fails (the picture has nothing to trace), Retry trace once: still ONE placed
// source and one generation; then Recolor discloses what it would send
// before anything is sent.
describe("DL-24.12 — Generative: the route says where data goes; a failed trace keeps one placed picture", () => {
  let h: HeadlessHost;
  let ai: { dispose(): void } | null = null;
  const asked: string[] = [];
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
    await h.load(packageWithSpread(squareItem("pa", 40, 40, 60)));
    ai = h.objects.register({
      plugin: "paged.ai",
      model: aiModel((p) => {
        asked.push(p);
        return '{"Color/ugr":"#003366"}';
      }),
    });
  });
  afterAll(() => {
    ai?.dispose();
    h?.dispose();
  });
  afterEach(() => teardownPanels(h));
  /** Until the panel's run is over (a trace decodes and plans first). */
  const idle = async (panel: { attr(s: string, n: string): string | null }) => {
    for (let k = 0; k < 200; k++) {
      await settle();
      const state = panel.attr(
        "[data-draw-generative-panel]",
        "data-draw-generative-panel",
      );
      if (state === "idle") return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("the generative panel stayed busy");
  };

  it("DL-24.12 — local generation, a failed trace, Retry once: one placed source; Recolor discloses its data before sending", async () => {
    // A local model whose picture is a single pixel: placed, but Image
    // Trace's speckle filter leaves nothing of it.
    const fake = fakeMlProvider({ tier: "B", capabilities: ["generate"] });
    const blank = {
      ...fake,
      run: (async (capability: string, request: unknown, opts: unknown) => {
        await fake.run(capability as never, request as never, opts as never);
        return {
          image: {
            width: 1,
            height: 1,
            data: new Uint8ClampedArray([200, 40, 30, 255]),
          },
        };
      }) as typeof fake.run,
    };
    const handle = h.ml.register(blank);
    const panel = await mountContributed(h, GENERATIVE_PANEL_ID);

    // Each route says where the prompt goes.
    expect(
      panel.get('[data-draw-generative-route-way="image"]').textContent,
    ).toBe("On this device · The prompt stays on this device.");
    expect(
      panel.get('[data-draw-generative-route-way="agent"]').textContent,
    ).toContain("editor's proxy");
    await panel.click('[data-draw-generative-route-option="image"]');
    expect(
      panel.attr("[data-draw-generative-route]", "data-draw-generative-route"),
    ).toBe("image");

    const before = leafIdsOf(await h.host.document.tree()).length;
    panel.change("[data-draw-generative-subject]", "Folded scarlet paper fan");
    await settle();
    await panel.click("[data-draw-generative-draw]");
    await idle(panel);
    expect(fake.calls).toHaveLength(1);
    expect(asked).toHaveLength(0);
    const placedCount = leafIdsOf(await h.host.document.tree()).length;
    expect(placedCount).toBe(before + 1);
    expect(
      panel.attr(
        "[data-draw-generative-result]",
        "data-draw-generative-result",
      ),
    ).toBe("failed");
    expect(
      panel.all("[data-draw-generative-step]").map((e) => e.textContent),
    ).toEqual(["1 · Place image · Complete", "2 · Trace outlines · Failed"]);
    expect(panel.text()).toContain(
      "The image is already on page 1. Retry tracing to use the same picture.",
    );

    // Retry once: the same picture is traced again; nothing is generated
    // or placed a second time.
    await panel.click("[data-draw-generative-retry-trace]");
    await idle(panel);
    expect(fake.calls).toHaveLength(1);
    expect(leafIdsOf(await h.host.document.tree()).length).toBe(placedCount);
    expect(panel.count("[data-draw-generative-retry-trace]")).toBe(1);

    // Remove placed image takes the one picture away.
    await panel.click("[data-draw-generative-remove-placed]");
    await idle(panel);
    expect(leafIdsOf(await h.host.document.tree()).length).toBe(before);
    expect(panel.count("[data-draw-generative-result]")).toBe(0);
    handle.dispose();

    // Recolor: its own disclosure, before anything is sent.
    await h.host.document.mutate({
      op: "batch",
      args: {
        ops: [
          {
            op: "createSwatch",
            args: {
              spec: {
                selfId: "Color/ugr",
                name: "Scarlet",
                space: "RGB",
                value: [255, 0, 0],
              },
            },
          },
          {
            op: "setElementProperty",
            args: {
              elementId: A,
              path: "frameFillColor",
              value: { type: "colorRef", value: "Color/ugr" },
            },
          },
        ] as never,
      },
    });
    await h.host.selection.set([A]);
    await panel.click('[data-draw-generative-tab="recolor"]');
    await settle();
    const disclosure = panel.get("[data-draw-generative-recolor-disclosure]");
    expect(disclosure.textContent).toContain(
      "Sent to Claude through the editor's proxy",
    );
    expect(
      panel.get('[data-draw-generative-sends="Color/ugr"]').textContent,
    ).toBe("Color/ugr · Scarlet · #ff00001 use");
    expect(asked).toHaveLength(0);
    panel.change("[data-draw-generative-wish]", "deep navy");
    await settle();
    await panel.click("[data-draw-generative-recolor]");
    await idle(panel);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('"Color/ugr": #ff0000 (Scarlet, used 1×)');
  });
});
