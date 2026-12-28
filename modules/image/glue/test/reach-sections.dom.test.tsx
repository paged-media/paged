// The panel sections that make the engine-side features reachable, as
// COMPONENTS (happy-dom, `bun run test:dom`): Pattern, Move, Smart object,
// Canvas, Median/Maximum/Minimum and Modify, each mounted with
// @testing-library/react over a session stand-in that records which door a
// control called; the controls are found by their data attributes and
// clicked in the DOM. The features themselves, on the real engine wasm, are
// reach.spec.ts.

import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";

import { CanvasSection } from "../src/panels/sections/canvas-section";
import { MoveSection } from "../src/panels/sections/move-section";
import { RankLookupSection } from "../src/panels/sections/rank-lookup-section";
import { SelectModifySection } from "../src/panels/sections/select-modify-section";
import { PatternSection } from "../src/panels/sections/pattern-section";
import { SmartObjectSection } from "../src/panels/sections/smart-object-section";
import type { SmartInfo } from "../src/smart-engine";
import type { ImageSession } from "../src/session";

afterEach(() => cleanup());

/** The one element carrying `attr` (with `value`, when given). */
function byData(root: ParentNode, attr: string, value?: string): HTMLElement {
  const hit = root.querySelector<HTMLElement>(
    value === undefined ? `[${attr}]` : `[${attr}="${value}"]`,
  );
  if (!hit) throw new Error(`no element with ${attr}`);
  return hit;
}

const isDisabled = (el: HTMLElement) => (el as HTMLButtonElement).disabled;

/** A session stand-in that records which door a control called. */
function recorder() {
  const calls: string[] = [];
  const session = new Proxy(
    {},
    {
      get:
        (_t, prop) =>
        (...args: unknown[]) => {
          calls.push(`${String(prop)}(${args.join(",")})`);
          return Promise.resolve(true);
        },
    },
  ) as unknown as ImageSession;
  return { session, calls };
}

describe("panel sections", () => {
  it("Pattern: Define is live after ingest; Fill and Shape blur wait for a pattern and a GPU", () => {
    const { session, calls } = recorder();
    const props = {
      session,
      pattern: null,
      gpu: true,
      disabled: false,
      scale: 2,
      onScale: () => {},
      radius: 12,
      onRadius: () => {},
    };
    let root: ParentNode = render(<PatternSection {...props} />).container;
    expect(isDisabled(byData(root, "data-image-define-pattern"))).toBe(false);
    expect(isDisabled(byData(root, "data-image-fill-pattern"))).toBe(true);
    expect(isDisabled(byData(root, "data-image-shape-blur"))).toBe(true);
    cleanup();

    root = render(
      <PatternSection {...props} pattern={{ width: 4, height: 4 }} />,
    ).container;
    fireEvent.click(byData(root, "data-image-define-pattern"));
    fireEvent.click(byData(root, "data-image-fill-pattern"));
    fireEvent.click(byData(root, "data-image-shape-blur"));
    expect(calls).toEqual([
      "definePattern()",
      "fillWithPattern(2)",
      "shapeBlurWithPattern(12)",
    ]);
    cleanup();

    root = render(
      <PatternSection
        {...props}
        pattern={{ width: 4, height: 4 }}
        gpu={false}
      />,
    ).container;
    expect(isDisabled(byData(root, "data-image-fill-pattern"))).toBe(true);
  });

  it("Move: nudges the selection when there is one, the layer otherwise; Shift is 10 px", () => {
    const { session, calls } = recorder();
    const props = {
      session,
      hasSelection: true,
      size: { width: 100, height: 40 },
      gpu: true,
      disabled: false,
    };
    let root: ParentNode = render(<MoveSection {...props} />).container;
    fireEvent.click(byData(root, "data-image-nudge", "→"), { shiftKey: false });
    cleanup();
    root = render(<MoveSection {...props} hasSelection={false} />).container;
    fireEvent.click(byData(root, "data-image-nudge", "→"), { shiftKey: true });
    cleanup();
    root = render(<MoveSection {...props} />).container;
    fireEvent.click(byData(root, "data-image-offset-wrap"));
    expect(calls).toEqual([
      "moveSelection(1,0,0)",
      "offsetLayer(10,0,0)",
      "offsetFilter(50,20)",
    ]);
  });

  it("Smart object: convert only a pixel layer; render only a smart one", () => {
    const { session, calls } = recorder();
    const props = {
      session,
      active: 0,
      isSmart: false,
      gpu: true,
      disabled: false,
      scale: 0.5,
      onScale: () => {},
    };
    let root: ParentNode = render(<SmartObjectSection {...props} />).container;
    expect(isDisabled(byData(root, "data-image-render-smart"))).toBe(true);
    fireEvent.click(byData(root, "data-image-make-smart"));
    cleanup();
    root = render(<SmartObjectSection {...props} isSmart />).container;
    expect(isDisabled(byData(root, "data-image-make-smart"))).toBe(true);
    fireEvent.click(byData(root, "data-image-render-smart"));
    expect(calls).toEqual(["makeLayerSmart(0)", "renderLayerSmart(0,0.5)"]);
  });

  it("Smart object: a filter's blend mode and Paint on the filter mask", () => {
    const calls: unknown[] = [];
    const session = {
      smart: () => ({
        setFilter: (...a: unknown[]) => calls.push(["setFilter", ...a]),
        paintFilterMask: (...a: unknown[]) => calls.push(["paint", ...a]),
      }),
      setEditTarget: (...a: unknown[]) => calls.push(["target", ...a]),
    } as unknown as Parameters<typeof SmartObjectSection>[0]["session"];
    const filter = {
      id: "gaussianBlur",
      name: "Blur",
      values: {},
      enabled: true,
      opacity: 1,
      mode: "normal",
      known: true,
    };
    const props = {
      session,
      active: 2,
      isSmart: true,
      gpu: true,
      disabled: false,
      scale: 1,
      onScale: () => {},
      blendModes: ["normal", "soft_light"],
      info: {
        file: null,
        vector: null,
        warped: false,
        pendingFilters: false,
        filters: {
          enabled: true,
          maskEnabled: true,
          maskLinked: false,
          hasMask: false,
          filters: [filter],
        },
      } as unknown as SmartInfo,
    };
    let root: ParentNode = render(<SmartObjectSection {...props} />).container;
    const blend = byData(root, "data-image-smart-filter-blend", "0");
    fireEvent.change(blend, { target: { value: "soft_light" } });
    const paint = byData(root, "data-image-smart-mask-paint");
    expect(paint.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(paint);
    cleanup();
    root = render(<SmartObjectSection {...props} paintingMask />).container;
    fireEvent.click(byData(root, "data-image-smart-mask-paint"));
    expect(calls).toEqual([
      ["setFilter", 2, 0, { mode: "soft_light" }],
      ["paint", 2],
      ["target", 2, "pixels"],
    ]);
  });

  it("Canvas: each rotate/flip button calls its op; Apply size passes size and anchor", () => {
    const { session, calls } = recorder();
    const size = { width: 10, height: 20, anchorX: 0, anchorY: 2 };
    const { container } = render(
      <CanvasSection
        session={session}
        size={size}
        onSize={() => {}}
        disabled={false}
      />,
    );
    // Each of the nine anchors says which one it is.
    const anchors = [
      ...container.querySelectorAll('[role="group"] [aria-pressed]'),
    ].map((b) => b.getAttribute("aria-label"));
    expect(new Set(anchors).size).toBe(9);
    expect(anchors[0]).toBe("Top left");
    for (const op of container.querySelectorAll<HTMLElement>(
      "[data-image-canvas-op]",
    ))
      fireEvent.click(op);
    fireEvent.click(byData(container, "data-image-canvas-size"));
    expect(calls).toEqual([
      "canvasOp(rotate-ccw)",
      "canvasOp(rotate-cw)",
      "canvasOp(rotate-180)",
      "canvasOp(flip-h)",
      "canvasOp(flip-v)",
      "canvasOp(canvas,[object Object])",
    ]);
  });

  it("Median/Maximum/Minimum need a GPU and open their dialogs; Modify needs a selection", () => {
    const { session, calls } = recorder();
    let root: ParentNode = render(
      <RankLookupSection
        session={session}
        gpu={false}
        disabled={false}
        lookupName={null}
        onLookupFile={() => {}}
      />,
    ).container;
    expect(isDisabled(byData(root, "data-image-median"))).toBe(true);
    cleanup();
    root = render(
      <RankLookupSection
        session={session}
        gpu
        disabled={false}
        lookupName={null}
        onLookupFile={() => {}}
      />,
    ).container;
    fireEvent.click(byData(root, "data-image-maximum"));
    cleanup();
    root = render(
      <SelectModifySection
        session={session}
        hasSelection={false}
        radius={3}
        onRadius={() => {}}
        wand={{ tolerance: 32, contiguous: true }}
      />,
    ).container;
    const modify = [
      ...root.querySelectorAll<HTMLElement>("[data-image-modify]"),
    ];
    expect(modify.length).toBeGreaterThan(0);
    expect(modify.every(isDisabled)).toBe(true);
    cleanup();
    root = render(
      <SelectModifySection
        session={session}
        hasSelection
        radius={3}
        onRadius={() => {}}
        wand={{ tolerance: 32, contiguous: true }}
      />,
    ).container;
    fireEvent.click(byData(root, "data-image-modify", "border"));
    expect(calls).toEqual([
      "openFilterDialog(maximum)",
      "modifySelection(border,3)",
    ]);
  });
});
