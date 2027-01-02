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

// Slide ADR 731: the words in an empty placeholder, over a model that
// answers what it is told.

import { afterEach, describe, expect, it } from "bun:test";

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { BundleHost, OverlayProps } from "@paged-media/plugin-api";

import { pagesInView, Prompts, promptsOverlay } from "../src/prompts";
import type { Prompt } from "../src/prompts";

afterEach(cleanup);

const prompt = (of: Partial<Prompt>): Prompt => ({
  item: { kind: "textFrame", id: of.story ?? "u1" } as never,
  story: "s1",
  type: "title",
  bounds: [10, 20, 110, 420],
  transform: [1, 0, 0, 1, 5, 6],
  size: 60,
  font: "Aptos Display",
  align: "CenterAlign",
  anchor: "BottomAlign",
  inset: [4, 7, 4, 7],
  ...of,
});

function setup(prompts: Prompt[]) {
  const nobody = (_e?: unknown) => {};
  const listeners = { change: nobody, open: nobody, caret: nobody };
  const at = (key: keyof typeof listeners) => (f: typeof nobody) => {
    listeners[key] = f;
    return { dispose() {} };
  };
  const asked: string[] = [];
  const revealed: unknown[] = [];
  const state = {
    prompts,
    caret: null as ReturnType<BundleHost["text"]["selection"]>,
  };
  const host = {
    supports: () => true,
    document: { onDidChange: at("change"), onDidOpen: at("open") },
    text: {
      selection: () => state.caret,
      onDidChangeSelection: at("caret"),
    },
    viewport: {
      revealText: async (...args: unknown[]) => void revealed.push(args),
    },
  } as unknown as BundleHost;
  const model = {
    run: async (_command: string, args: { slide: string }) => {
      asked.push(args.slide);
      return { prompts: state.prompts };
    },
  };
  const store = new Prompts(host, model as never);
  const Overlay = promptsOverlay(host, store).render;
  const props = (tool: string): OverlayProps =>
    ({
      camera: { scale: 1, tx: 0, ty: 0 },
      pageRects: new Map([
        ["p1", { x: 0, y: 0, w: 960, h: 540 }],
        ["far", { x: 0, y: 90_000, w: 960, h: 540 }],
      ]),
      paged: { tool: { effectiveTool: tool } },
    }) as unknown as OverlayProps;
  const view = render(
    <svg>
      <Overlay {...props("paged.tool.select")} />
    </svg>,
  );
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
    });
  const words = () =>
    [...view.container.querySelectorAll("[data-slide-prompt]")].map(
      (e) => e.textContent,
    );
  const hold = (tool: string) =>
    view.rerender(
      <svg>
        <Overlay {...props(tool)} />
      </svg>,
    );
  return { state, listeners, asked, revealed, view, settle, words, hold };
}

describe("the prompts", () => {
  it("are PowerPoint's words, or the layout's own, on the slides in view", async () => {
    const s = setup([
      prompt({}),
      prompt({ story: "s2", type: "subTitle" }),
      prompt({ story: "s3", type: "body" }),
      prompt({ story: "s4", type: "body", text: "Your three reasons" }),
    ]);
    await s.settle();
    expect(s.words()).toEqual([
      "Click to add title",
      "Click to add subtitle",
      "Click to add text",
      "Your three reasons",
    ]);
    expect(s.asked).toEqual(["p1"]);
    const div = s.view.container.querySelector<HTMLElement>(
      "[data-slide-prompt] div",
    )!;
    expect(div.style.fontSize).toBe("60px");
    expect(div.style.textAlign).toBe("center");
    expect(div.style.justifyContent).toBe("flex-end");
  });

  it("go with the first letter, before the document has said so", async () => {
    const s = setup([prompt({}), prompt({ story: "s2", type: "subTitle" })]);
    await s.settle();
    const caret = (storyId: string, end: number) =>
      act(async () => {
        s.state.caret = { storyId, start: end, end } as never;
        s.listeners.caret();
      });
    await caret("s1", 0);
    expect(s.words()).toHaveLength(2);
    await caret("s1", 1);
    expect(s.words()).toEqual(["Click to add subtitle"]);
    // Written, and undone again.
    s.state.prompts = [prompt({ story: "s2", type: "subTitle" })];
    await act(async () => s.listeners.change({ pageIds: ["p1"] }));
    await s.settle();
    await caret("s2", 0);
    expect(s.words()).toEqual(["Click to add subtitle"]);
    s.state.prompts = [prompt({}), prompt({ story: "s2", type: "subTitle" })];
    await act(async () => s.listeners.change({ pageIds: ["p1"] }));
    await s.settle();
    expect(s.words()).toHaveLength(2);
  });

  it("a click on one puts the caret there; with another tool it is the tool's", async () => {
    const s = setup([prompt({})]);
    await s.settle();
    const press = () =>
      s.view.container.querySelector("[data-slide-prompt-press]");
    fireEvent.pointerDown(press()!, { button: 0 });
    expect(s.revealed).toEqual([
      [{ storyId: "s1", start: 0, end: 0 }, { move: false }],
    ]);
    s.hold("paged.tool.rectangle");
    expect(press()).toBeNull();
    expect(s.words()).toHaveLength(1);
  });

  it("looks only at the pages that can be seen", () => {
    const pageRects = new Map([
      ["a", { x: 0, y: 0, w: 100, h: 100 }],
      ["b", { x: 0, y: 150, w: 100, h: 100 }],
      ["c", { x: 0, y: 900, w: 100, h: 100 }],
    ]) as unknown as OverlayProps["pageRects"];
    const camera = { scale: 1, tx: 0, ty: -120 } as OverlayProps["camera"];
    expect(
      pagesInView({ camera, pageRects }, { width: 200, height: 200 }),
    ).toEqual(["b"] as never);
  });
});
