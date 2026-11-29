// The panel's Brush presets section, mounted (happy-dom, `bun run
// test:dom`): what it says about a loaded `.abr` library — the parameters
// each preset carries, what the engine cannot apply, the reader's warnings
// — read back from the DOM. The facade's `.abr` door and the session lane
// over real bytes are brushes.spec.ts.

import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, render } from "@testing-library/react";

import { BrushPresetsSection } from "../src/panels/image-panel";

afterEach(() => cleanup());

type Props = Parameters<typeof BrushPresetsSection>[0];

/** One computed preset, as the reader's JSON gives it (the wire itself is
 *  pinned against Rust in brushes.spec.ts; here it is only the section's
 *  input). */
const ONE_PRESET =
  '{"version":6,"minorVersion":2,"presetCount":1,"sampleCount":0,' +
  '"warnings":[],"presets":[{"index":0,"name":"Soft Round 30",' +
  '"kind":"computed","diameter":30,"diameterUnit":"#Pxl",' +
  '"hardness":0.5,"spacing":0.25,"spacingEnabled":true,' +
  '"roundness":1,"angle":0,"sampleIndex":null,' +
  '"dynamics":{"tip":{"flipX":false,"flipY":false},"shape":null,' +
  '"scatter":null,"texture":null,"dual":null,"color":null,' +
  '"transfer":null,"pose":null,"wetEdges":null,"noise":null,' +
  '"buildUp":null,"protectTexture":null,"pressureOverridesSize":null,' +
  '"pressureOverridesOpacity":null,"smoothing":null,"toolOptions":null}}]}';

/** A library whose presets exercise every "cannot apply that" branch. */
const AWKWARD = JSON.stringify({
  version: 6,
  minorVersion: 2,
  presetCount: 4,
  sampleCount: 1,
  warnings: ["HierarchyUnbalanced { opens: 2, closes: 1 }"],
  presets: [
    {
      index: 0,
      name: "Bitmap 64",
      kind: "sampled",
      diameter: 64,
      diameterUnit: "#Pxl",
      hardness: null,
      spacing: 0.4,
      spacingEnabled: true,
      roundness: 1,
      angle: 0,
    },
    {
      index: 1,
      name: "Angled ellipse",
      kind: "computed",
      diameter: 40,
      diameterUnit: "#Pxl",
      hardness: 0.9,
      spacing: 0.2,
      spacingEnabled: false,
      roundness: 0.4,
      angle: 45,
    },
    {
      index: 2,
      name: "Percent size",
      kind: "computed",
      diameter: 50,
      diameterUnit: "#Prc",
      hardness: 0.1,
      spacing: 0.3,
      spacingEnabled: true,
      roundness: 1,
      angle: 0,
    },
    {
      index: 3,
      name: "Exotic",
      kind: "unsupported",
      diameter: null,
      diameterUnit: null,
      hardness: null,
      spacing: null,
      spacingEnabled: null,
      roundness: null,
      angle: null,
    },
  ],
});

const lib = (wire: string) => JSON.parse(wire) as Props["library"];

/** Every text node under `root`, in order, one space apart (whitespace
 *  collapsed): the section's text as the reader meets it. */
function textOf(root: Node): string {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) out.push(n.textContent ?? "");
    for (const c of Array.from(n.childNodes)) walk(c);
  };
  walk(root);
  return out.join(" ").replace(/\s+/g, " ");
}

function mount(over: Partial<Props> = {}) {
  const props: Props = {
    library: null,
    libraryName: null,
    activePreset: null,
    disabled: false,
    onLoad: () => {},
    onApply: () => {},
    onClose: () => {},
    ...over,
  };
  return textOf(render(<BrushPresetsSection {...props} />).container);
}

describe("the panel's Brush presets section", () => {
  it("offers the loader and explains what an .abr is before one is loaded", () => {
    const text = mount();
    expect(text).toContain("Load .abr…");
    expect(text).toContain("No library loaded");
    // The framing that stops a designer expecting Photoshop's pixels.
    expect(text).toContain("parameters, not pixels");
  });

  it("lists presets with the parameters each one actually carries", () => {
    const text = mount({ library: lib(ONE_PRESET) });
    expect(text).toContain("Soft Round 30");
    expect(text).toContain("30 px");
    expect(text).toContain("hardness 0.50");
    expect(text).toContain("spacing 0.25");
  });

  it("says on screen what it cannot apply, rather than in a changelog", () => {
    const text = mount({ library: lib(AWKWARD) });
    expect(text).toContain("Roundness and angle are shown but not applied");
    expect(text).toContain("sampled (bitmap) tip");
    // A preset whose spacing the file DISABLED reads as disabled, not as
    // a number the engine is about to use.
    expect(text).toContain("spacing off");
    // A non-pixel diameter keeps its unit in the readout.
    expect(text).toContain("#Prc");
  });

  it("surfaces the reader's warnings instead of swallowing them", () => {
    const text = mount({ library: lib(AWKWARD) });
    expect(text).toContain("parsed this file with 1 warning");
    expect(text).toContain("HierarchyUnbalanced");
  });

  it("distinguishes an empty library from a failed read", () => {
    const empty = lib(
      '{"version":6,"minorVersion":2,"presetCount":0,"sampleCount":0,' +
        '"warnings":[],"presets":[]}',
    );
    const text = mount({ library: empty, libraryName: "empty.abr" });
    expect(text).toContain("contains no presets");
    expect(text).toContain("not the same as a file that failed to read");
  });
});
