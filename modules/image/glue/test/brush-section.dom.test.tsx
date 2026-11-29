// The panel's Brush section, mounted (happy-dom, `bun run test:dom`): the
// frozen-at-begin parameters, the blend list it is handed, the stroke
// readout and the scope note, read back from the DOM. The scope note's
// wording, the machine, the gesture and the paint session are
// brush.spec.ts.

import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, render } from "@testing-library/react";

import { DEFAULT_BRUSH_PARAMS } from "../src/engine";
import { BRUSH_SCOPE_NOTE, BrushSection } from "../src/panels/image-panel";

afterEach(() => cleanup());

type Props = Parameters<typeof BrushSection>[0];

/** Every text node under `root`, in order, one space apart: the
 *  section's text as the reader meets it. */
function textOf(root: Node): string {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) out.push(n.textContent ?? "");
    for (const c of Array.from(n.childNodes)) walk(c);
  };
  walk(root);
  return out.join(" ");
}

function mount(over: Partial<Props> = {}) {
  const props: Props = {
    brush: DEFAULT_BRUSH_PARAMS,
    blendModes: ["normal", "multiply"],
    strokeActive: false,
    strokeStats: null,
    masked: false,
    gpu: true,
    disabled: false,
    onChange: () => {},
    ...over,
  };
  const text = textOf(render(<BrushSection {...props} />).container);
  cleanup();
  return text;
}

describe("the panel's Brush section", () => {
  it("offers the frozen-at-begin parameters", () => {
    const text = mount();
    for (const label of [
      "Size (px)",
      "Hardness",
      "Opacity",
      "Flow",
      "Spacing (× diameter)",
      "Blend",
      "Color",
      "Pen pressure drives",
    ]) {
      expect(text).toContain(label);
    }
  });

  it("populates the blend picker from the engine list it is handed", () => {
    expect(mount({ blendModes: ["normal", "vivid-light"] })).toContain(
      "vivid-light",
    );
    // …and says so honestly when the engine has not booted, rather than
    // showing a plausible-looking hardcoded list.
    expect(mount({ blendModes: [] })).toContain("engine not started");
  });

  it("names the selection clip and the in-flight stroke readout", () => {
    expect(mount({ masked: true })).toContain("clipped to the selection");
    expect(
      mount({
        strokeActive: true,
        strokeStats: { dabs: 12, x: 3, y: 4, w: 20, h: 30 },
      }),
    ).toContain("12 dabs · 3,4 20×30");
  });

  it("states the GPU-only rule when there is no device", () => {
    expect(mount({ gpu: false })).toContain("Painting needs WebGPU");
    expect(mount({ gpu: true })).not.toContain("Painting needs WebGPU");
  });

  it("RENDERS the scope note (an honesty note nobody reads is not one)", () => {
    expect(mount()).toContain(BRUSH_SCOPE_NOTE);
  });
});
