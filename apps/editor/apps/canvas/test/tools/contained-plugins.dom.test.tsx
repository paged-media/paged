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

// A plug-in's code that throws on the canvas costs the person that part
// and not the editor (editor ADR 306 and 208, amendments of 2026-12-30):
// the mounted editor with a tool, an overlay and a frame surface that
// break, over the real engine. Before, each of them replaced the whole
// editor with the crash screen, the open document with it.

import type { FrameSurfaceProps } from "@paged-media/plugin-api";
import { act } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import {
  createEditorScope,
  operationFeedbackOf,
  useEditContextStack,
  type EditContextStackValue,
  type EditorScope,
  type ToolContribution,
} from "@paged-media/shell";
import { gestureFixture, GESTURE_TARGETS as T } from "@paged-media/test-kit";

import { mountCanvas, type MountedCanvas } from "./canvas-dom";

const SELECT = "paged.tool.select";
const HAND = "paged.tool.hand";
const LASSO = "com.example.lasso.tool.lasso";
const boom = new TypeError("no outline");

let c: MountedCanvas | null = null;
let scope: EditorScope;
let error: ReturnType<typeof spyOn>;
beforeEach(() => {
  error = spyOn(console, "error").mockImplementation(() => undefined);
  scope = createEditorScope();
});
afterEach(() => {
  c?.dispose();
  c = null;
  error.mockRestore();
});

/** The editor is there: its canvas, not the crash screen. */
const alive = () =>
  c!.root().querySelector('[data-testid="viewport-canvas-host"]') !== null;
const feedback = () => operationFeedbackOf(scope).snapshot();
/** The boundary's or the tool's own lines on the console. */
const said = () =>
  error.mock.calls.filter((call: unknown[]) =>
    String(call[0]).includes("caught:"),
  );

type Handler = ReturnType<NonNullable<ToolContribution["gesture"]>>;

/** The Lasso, broken in the members given. */
async function withLasso(broken: Partial<Handler>, make?: () => Handler) {
  c = await mountCanvas(gestureFixture("targets"), { scope });
  const idle: Handler = {
    onActivate() {},
    onDeactivate() {},
    onPointerDown() {},
    onPointerMove() {},
    onPointerUp() {},
  };
  await act(async () => {
    c!.state.registries.tools.register({
      id: LASSO,
      title: "Lasso",
      icon: "lasso",
      gesture: make ?? (() => ({ ...idle, ...broken })),
    } as ToolContribution);
  });
  return c;
}
const pick = async (id: string) => {
  await act(async () => {
    c!.state.paged.tool.setBaseTool(id);
  });
  await c!.settle();
};
const throws = () => {
  throw boom;
};
const press = async (type: string, x: number, buttons: number) => {
  await act(async () => {
    c!.host().dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: 200,
        button: type === "pointermove" ? -1 : 0,
        buttons,
        pointerId: 1,
        pointerType: "mouse",
      }),
    );
  });
};

/** What a broken tool leaves: the editor, the Selection tool, one notice. */
function expectDropped() {
  expect(alive()).toBe(true);
  expect(c!.state.paged.tool.effectiveTool).toBe(SELECT);
  expect(feedback().toasts.map((t) => [t.text.headline, t.count])).toEqual([
    [
      "Could not use the tool “Lasso”: an error occurred in it, so another tool was taken. The rest of the editor keeps working.",
      1,
    ],
  ]);
  expect(
    feedback().problems.map((p) => [p.report.source, p.report.detail]),
  ).toEqual([[LASSO, "no outline"]]);
  expect(said()).toEqual([[`[tool:${LASSO}] caught:`, boom]]);
}

describe("a plug-in's tool that throws", () => {
  test("when it is taken: gesture()", async () => {
    await withLasso({}, throws);
    await pick(LASSO);
    expectDropped();
  });

  test("when it is taken: onActivate()", async () => {
    await withLasso({ onActivate: throws });
    await pick(LASSO);
    expectDropped();
  });

  test("when it is left: onDeactivate(); the tool picked is in hand", async () => {
    await withLasso({ onDeactivate: throws });
    await pick(LASSO);
    await pick(HAND);
    expect(alive()).toBe(true);
    expect(c!.state.paged.tool.effectiveTool).toBe(HAND);
    expect(feedback().problems.map((p) => p.report.source)).toEqual([LASSO]);
  });

  test("in the middle of a drag, once, and not on every move", async () => {
    const heard: string[] = [];
    await withLasso({
      onPointerMove: throws,
      onKey: (e) => void heard.push(e.key),
      onDeactivate: (reason) => void heard.push(reason),
    });
    await pick(LASSO);
    await press("pointerdown", 200, 1);
    for (const x of [210, 220, 230, 240]) await press("pointermove", x, 1);
    await press("pointerup", 240, 0);
    await c!.settle();
    expectDropped();
    // Its drag was cancelled, as Escape cancels one, before it went.
    expect(heard).toEqual(["Escape", "switch"]);
    expect((await c!.client.undoLog(0)).undoLen).toBe(0);
  });

  test("the editor works on: the next tool draws", async () => {
    await withLasso({ onPointerDown: throws });
    await pick(LASSO);
    await press("pointerdown", 200, 1);
    await press("pointerup", 200, 0);
    await c!.settle();
    expectDropped();
    await c!.g.tool("paged.tool.rectangle");
    const page = c!.state.handle!.pageIds[0]!;
    await c!.g
      .drag({
        from: { page, at: [300, 680] },
        to: { page, at: [380, 740] },
      })
      .settle();
    expect((await c!.client.undoLog(0)).undoLen).toBe(1);
  });
});

describe("a plug-in's overlay that throws", () => {
  test("is taken off the page; the overlays beside it and the editor stay", async () => {
    const Broken = () => throws() as never;
    const Beside = () => <g data-testid="beside" />;
    c = await mountCanvas(gestureFixture("targets"), {
      scope,
      overlays: [
        { id: "com.example.guides.overlay.guides", render: Broken },
        { id: "com.example.other.overlay.marks", render: Beside },
      ],
    });
    expect(alive()).toBe(true);
    expect(c.root().querySelector('[data-testid="beside"]')).not.toBeNull();
    expect(feedback().toasts.map((t) => [t.text.headline, t.count])).toEqual([
      [
        "Could not show some marks over the page: an error occurred. The rest of the editor keeps working.",
        1,
      ],
    ]);
    expect(
      feedback().problems.map((p) => [p.report.source, p.report.detail]),
    ).toEqual([["com.example.guides.overlay.guides", "no outline"]]);
    expect(said()).toHaveLength(1);
    // Panning and zooming draw the overlays anew, not the notice.
    await c.g.zoom(1.5);
    expect(said()).toHaveLength(1);
  });
});

describe("a plug-in's frame surface that throws", () => {
  const TYPE = "com.example.grid.frame";
  const at = (id: string) => c!.root().querySelector(`[data-testid="${id}"]`);

  /** The canvas inside an edit context on a frame, with its surface. */
  async function entered(surface: {
    render: () => React.ReactNode;
    bar?: () => React.ReactNode;
  }) {
    let stack!: EditContextStackValue;
    function Stack() {
      const value = useEditContextStack();
      useEffect(() => {
        stack = value;
      });
      return null;
    }
    c = await mountCanvas(gestureFixture("targets"), {
      scope,
      integration: Stack,
    });
    const context = { type: TYPE, entry: "doubleClick" as const };
    await act(async () => {
      c!.state.registries.editContexts.register(context);
      c!.state.registries.frameSurfaces.register({
        contextType: TYPE,
        ...surface,
      });
      stack.enter(context, T.frame.id);
    });
    await c.settle();
    return () => stack;
  }

  test("is gone, its bar and the context stay, and Try again draws it", async () => {
    const broken = { now: true };
    const stack = await entered({
      render: () => (broken.now ? throws() : <p>Grid</p>) as never,
      bar: () => <p>Formula</p>,
    });
    expect(alive()).toBe(true);
    // Nothing is left over the frame to take the canvas's presses.
    expect(at("frame-surface")).toBeNull();
    expect(at("frame-surface-bar")?.textContent).toBe("Formula");
    expect(stack().active?.type).toBe(TYPE);
    const [toast] = feedback().toasts;
    expect(feedback().toasts).toHaveLength(1);
    expect(toast!.text.headline).toBe(
      "Could not show the live view of this frame: an error occurred. The rest of the editor keeps working.",
    );
    expect(feedback().problems.map((p) => p.report.source)).toEqual([TYPE]);
    expect(said()).toHaveLength(1);

    broken.now = false;
    await act(async () => {
      operationFeedbackOf(scope).runAction(toast!.report.remedy!);
    });
    expect(at("frame-surface")?.textContent).toBe("Grid");
    expect(feedback().problems).toEqual([]);
  });

  test("a bar that throws leaves the surface", async () => {
    await entered({ render: () => <p>Grid</p>, bar: () => throws() as never });
    expect(alive()).toBe(true);
    expect(at("frame-surface")?.textContent).toBe("Grid");
    expect(at("frame-surface-bar")).toBeNull();
    expect(feedback().problems).toHaveLength(1);
  });

  test("without a bar of its own keeps the strip's way out in full screen", async () => {
    const strip = () =>
      c!.root().querySelector("[data-edit-context-breadcrumb]") !== null;
    for (const bar of [undefined, () => <p>Formula</p>]) {
      let fill!: () => void;
      await entered({
        render: ((props: FrameSurfaceProps) => {
          fill = () => props.requestPresentation("fullscreen");
          return <p>Grid</p>;
        }) as never,
        bar,
      });
      expect(strip()).toBe(true);
      await act(async () => fill());
      expect(strip()).toBe(bar === undefined);
      c!.dispose();
      c = null;
    }
  });
});

describe("a plug-in's view in place of the canvas that throws", () => {
  test("says so where it stands, and Close gives the canvas back", async () => {
    c = await mountCanvas(gestureFixture("targets"), { scope });
    const { views } = c.state.registries;
    const VIEW = "com.example.plan.view.plan";
    await act(async () => {
      views.register({
        id: VIEW,
        title: "Page plan",
        render: () => throws() as never,
      });
      views.show(VIEW);
    });
    const notice = () => c!.root().querySelector(`[data-panel-error]`);
    expect(alive()).toBe(true);
    expect(notice()?.textContent).toContain("Page plan stopped working.");
    expect(notice()?.textContent).toContain("in this view");
    // The notice is the message; Problems keeps it, and there is no toast.
    expect(feedback().toasts).toEqual([]);
    expect(feedback().problems.map((p) => p.report.source)).toEqual([VIEW]);
    expect(said()).toHaveLength(1);

    await act(async () => {
      notice()!
        .querySelector<HTMLButtonElement>("[data-panel-error-close]")!
        .click();
    });
    expect(notice()).toBeNull();
    expect(views.active()).toBeNull();
    expect(feedback().problems).toEqual([]);
  });
});
