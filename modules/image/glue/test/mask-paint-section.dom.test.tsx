// The panel's Pixels/Mask toggle as a COMPONENT (happy-dom, `bun run
// test:dom`): the Layers section mounted with @testing-library/react, its
// edit-target toggle and Add mask button found and clicked in the DOM. The
// mask lane over the real engine is mask-paint.spec.ts.

import { afterEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";

import { PLAIN_LAYER_PARITY } from "../src/engine";
import { LayersSection } from "../src/panels/image-panel";

afterEach(() => cleanup());

describe("the panel's Pixels/Mask toggle", () => {
  const base = {
    history: null,
    blendModes: ["normal"],
    layersNote: null,
    gpu: true,
    disabled: false,
    groups: [],
  };
  const noop = () => {};
  const handlers = {
    onSelect: noop,
    onAdd: noop,
    onDuplicate: noop,
    onRemove: noop,
    onMove: noop,
    onVisible: noop,
    onOpacity: noop,
    onBlend: noop,
    onLock: noop,
    onAddAdjustment: noop,
    onMaskFromSelection: noop,
    onMaskToggle: noop,
    onClip: noop,
    onGroup: noop,
    onUngroup: noop,
    onGroupVisible: noop,
    onGroupOpacity: noop,
    onGroupPassThrough: noop,
    onMaskClear: noop,
    onBake: noop,
    onUndo: noop,
    onRedo: noop,
  };
  const layer = (index: number, hasMask: boolean) => ({
    index,
    id: index + 1,
    name: `L${index}`,
    visible: true,
    locked: false,
    opacity: 1,
    blend: "normal",
    hasMask,
    maskEnabled: true,
    clipped: false,
    group: null,
    kind: "pixels" as const,
    ...PLAIN_LAYER_PARITY,
    locks: { ...PLAIN_LAYER_PARITY.locks },
  });

  it("a masked layer shows the M toggle carrying the target; a maskless one offers Add mask", () => {
    const calls: unknown[][] = [];
    const onAddMask = mock((i: number, reveal: boolean) => {
      calls.push(["add", i, reveal]);
    });
    const onEditTarget = mock((i: number, t: "pixels" | "mask") => {
      calls.push(["target", i, t]);
    });
    const { container } = render(
      <LayersSection
        {...base}
        {...handlers}
        onAddMask={onAddMask}
        onEditTarget={onEditTarget}
        layers={[layer(0, false), layer(1, true)]}
        active={1}
        editTarget="mask"
      />,
    );
    const toggle = container.querySelector(
      '[data-image-layer-edit-target="1"]',
    );
    expect(toggle?.getAttribute("data-target")).toBe("mask");
    expect(
      container.querySelector('[data-image-layer-edit-target="0"]'),
    ).toBeNull();
    const add = container.querySelector('[data-image-layer-mask-new="0"]');
    expect(add).not.toBeNull();
    expect(
      container.querySelector('[data-image-layer-mask-new="1"]'),
    ).toBeNull();
    // Clicking the toggle on the mask target goes back to pixels; Add
    // mask is reveal-all, Alt-click hide-all.
    fireEvent.click(toggle!);
    fireEvent.click(add!, { altKey: false });
    fireEvent.click(add!, { altKey: true });
    expect(calls).toEqual([
      ["target", 1, "pixels"],
      ["add", 0, true],
      ["add", 0, false],
    ]);
  });
});
