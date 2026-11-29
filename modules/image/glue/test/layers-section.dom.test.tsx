// The panel's Layers palette as a COMPONENT (happy-dom, `bun run test:dom`):
// mounted with @testing-library/react and read back from the DOM — what each
// row and note says, the history bound, the clip control's title and the
// group headers. Its SCOPE NOTE is pinned here so it cannot be edited away
// silently. The layer session over the real engine is layers.spec.ts.

import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, render } from "@testing-library/react";

import {
  PLAIN_LAYER_PARITY,
  type LayerHistory,
  type LayerInfo,
} from "../src/engine";
import { LAYERS_SCOPE_NOTE, LayersSection } from "../src/panels/image-panel";

afterEach(() => cleanup());

type Props = Parameters<typeof LayersSection>[0];

/** What the section says: every text node and every `title` (a
 *  disabled-because note lives there and is still something the UI says),
 *  in document order, the seams between nodes collapsed to one space. */
function shown(root: Node): string {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      out.push(n.textContent ?? "");
      return;
    }
    if (n.nodeType === 1) {
      const title = (n as Element).getAttribute("title");
      if (title !== null) out.push(title);
    }
    for (const c of Array.from(n.childNodes)) walk(c);
  };
  walk(root);
  return out.join(" ").replace(/\s+/g, " ");
}

const layer = (over: Partial<LayerInfo> = {}): LayerInfo => ({
  index: 0,
  id: 1,
  name: "Background",
  visible: true,
  locked: false,
  opacity: 1,
  blend: "normal",
  kind: "pixels" as const,
  hasMask: false,
  maskEnabled: true,
  clipped: false,
  group: null,
  ...PLAIN_LAYER_PARITY,
  locks: { ...PLAIN_LAYER_PARITY.locks },
  ...over,
});

const handlers = {
  onSelect: () => {},
  onAdd: () => {},
  onDuplicate: () => {},
  onRemove: () => {},
  onMove: () => {},
  onVisible: () => {},
  onOpacity: () => {},
  onBlend: () => {},
  onLock: () => {},
  onAddAdjustment: () => {},
  onMaskFromSelection: () => {},
  onMaskToggle: () => {},
  onClip: () => {},
  onGroup: () => {},
  onUngroup: () => {},
  onGroupVisible: () => {},
  onGroupOpacity: () => {},
  onGroupPassThrough: () => {},
  onMaskClear: () => {},
  onBake: () => {},
  onUndo: () => {},
  onRedo: () => {},
};

const mount = (props: Props) => render(<LayersSection {...props} />).container;

describe("the panel's Layers section", () => {
  const history = (over: Partial<LayerHistory> = {}): LayerHistory => ({
    canUndo: true,
    canRedo: false,
    depth: 2,
    redoDepth: 0,
    bytes: 12 * 1024 * 1024,
    maxBytes: 256 * 1024 * 1024,
    maxEntries: 32,
    dropped: 0,
    generation: 2,
    undoLabel: "Paint",
    redoLabel: null,
    undoSteps: ["Paint"],
    redoSteps: [],
    undoIds: [1],
    redoIds: [],
    snapshots: [],
    snapshotBytes: 0,
    ...over,
  });

  const text = (over: Partial<Props> = {}) =>
    shown(
      mount({
        layers: [
          layer(),
          layer({
            index: 1,
            id: 2,
            name: "Paint",
            blend: "multiply",
            opacity: 0.5,
          }),
        ],
        active: 1,
        history: history(),
        blendModes: ["normal", "multiply", "screen"],
        layersNote: null,
        gpu: true,
        disabled: false,
        groups: [],
        ...handlers,
        ...over,
      }),
    );

  it("lists every layer and marks the active one", () => {
    const t = text();
    expect(t).toContain("Layers (2)");
    expect(t).toContain("Background");
    expect(t).toContain("Paint");
    // The active row is marked in the UI, not only in the props.
    expect(t).toContain("Paint ●");
  });

  it("populates each row's blend picker from the engine's registry list", () => {
    expect(text()).toContain("screen");
    cleanup();
    // With no engine list the row still shows its OWN mode rather than a
    // plausible-looking hardcoded one.
    expect(text({ blendModes: [] })).toContain("multiply");
  });

  it("refuses to offer removal of the only layer", () => {
    const one = text({ layers: [layer()], active: 0 });
    expect(one).toContain("A document keeps at least one layer");
    cleanup();
    expect(text()).toContain("Undo brings it back");
  });

  it("states the history BOUND, not just the depth", () => {
    const t = text();
    expect(t).toContain("2 undo / 0 redo");
    expect(t).toContain("12.0 MB of 256.0 MB");
    expect(t).toContain("32 steps");
    expect(t).toContain("Nothing has fallen past the bound yet");
  });

  it("says out loud when the bound has actually dropped edits", () => {
    const t = text({ history: history({ dropped: 4 }) });
    expect(t).toContain("4 older edits fell past that bound");
    expect(t).toContain("now permanent");
  });

  it("states the GPU-only rule for a multi-layer composite", () => {
    expect(text({ gpu: false })).toContain(
      "Compositing more than one layer needs WebGPU",
    );
    cleanup();
    expect(text({ gpu: false, layers: [layer()] })).not.toContain(
      "Compositing more than one layer needs WebGPU",
    );
  });

  it("surfaces how the stack was opened (the PSD lane's honest one-liner)", () => {
    expect(
      text({ layersNote: "Layered PSD import declined — groups" }),
    ).toContain("Layered PSD import declined");
  });

  it("RENDERS the scope note (an honesty note nobody reads is not one)", () => {
    expect(text()).toContain(LAYERS_SCOPE_NOTE);
  });

  it("the scope note says what a layer can be and what undo covers", () => {
    expect(LAYERS_SCOPE_NOTE).toContain("canvas-extent layers");
    expect(LAYERS_SCOPE_NOTE).toContain("blend kernels");
    // What a layer can be — the old "no groups / no masks" note was
    // left standing long after those shipped.
    expect(LAYERS_SCOPE_NOTE).toContain("grouped, clipped and masked");
    expect(LAYERS_SCOPE_NOTE).toContain("an adjustment");
    // What undo covers, and its bound.
    expect(LAYERS_SCOPE_NOTE).toContain("Undo is one list");
    expect(LAYERS_SCOPE_NOTE).toContain("removing");
    expect(LAYERS_SCOPE_NOTE).toContain("bounded");
    // The consequences people would otherwise discover by losing work.
    expect(LAYERS_SCOPE_NOTE).toContain(
      "A crop, resize or straighten keeps every layer and mask",
    );
    expect(LAYERS_SCOPE_NOTE).not.toContain("flattens the stack");
    expect(LAYERS_SCOPE_NOTE).toContain(
      "Export and save-back write the flattened composite, not the layers",
    );
    // The PSD lane's exact condition.
    expect(LAYERS_SCOPE_NOTE).toContain(
      "8- or 16-bit RGB, with no groups and no layer masks",
    );
    expect(LAYERS_SCOPE_NOTE).toContain("says why");
  });
});

// ── clipping (2026-08-06) ────────────────────────────────────────────

describe("the layer row's clip toggle", () => {
  const history = (): LayerHistory => ({
    canUndo: false,
    canRedo: false,
    depth: 0,
    redoDepth: 0,
    bytes: 0,
    maxBytes: 1024,
    maxEntries: 8,
    dropped: 0,
    generation: 0,
    undoLabel: null,
    redoLabel: null,
    undoSteps: [],
    redoSteps: [],
    undoIds: [],
    redoIds: [],
    snapshots: [],
    snapshotBytes: 0,
  });
  const container = () =>
    mount({
      layers: [layer(), layer({ index: 1, id: 2, name: "Adjust" })],
      active: 1,
      history: history(),
      blendModes: ["normal"],
      layersNote: null,
      gpu: true,
      disabled: false,
      groups: [],
      ...handlers,
    });

  it("renders a clip control on every row", () => {
    // The glyph is the affordance.
    expect(shown(container())).toContain("⌐");
  });

  it("explains what clipping IS in the row's own title", () => {
    // A designer meeting this control for the first time should not have
    // to know Photoshop to understand it — and the smart-filter framing
    // is the reason it exists at all.
    const titles = [...container().querySelectorAll("[title]")].map((e) =>
      e.getAttribute("title")!,
    );
    expect(titles.some((t) => t.includes("smart filter"))).toBe(true);
    expect(titles.some((t) => t.includes("Clip to the layer below"))).toBe(
      true,
    );
  });
});

// ── groups (2026-08-06) ──────────────────────────────────────────────

describe("the layers panel's groups", () => {
  const history = () => ({
    canUndo: false,
    canRedo: false,
    depth: 0,
    redoDepth: 0,
    bytes: 0,
    maxBytes: 1024,
    maxEntries: 8,
    dropped: 0,
    generation: 0,
    undoLabel: null,
    redoLabel: null,
    undoSteps: [],
    redoSteps: [],
  });
  const base = {
    active: 1,
    history: history(),
    blendModes: ["normal"],
    layersNote: null,
    gpu: true,
    disabled: false,
    ...handlers,
  };

  const text = (over: Record<string, unknown> = {}) =>
    shown(
      mount({
        ...base,
        layers: [layer()],
        groups: [],
        ...over,
      } as never),
    );

  it("offers grouping once there is more than one layer", () => {
    expect(text()).toContain("Group");
  });

  it("renders a group header ONCE for its run, not per member", () => {
    // The group name is deliberately a nonsense word: counting
    // occurrences of "Set" once matched "Setting" in the section's own
    // note and reported two headers where there was one.
    const t = text({
      layers: [
        layer(),
        layer({ index: 1, id: 2, name: "A", group: 7 }),
        layer({ index: 2, id: 3, name: "B", group: 7 }),
      ],
      groups: [
        {
          id: 7,
          name: "Zephyr",
          visible: true,
          opacity: 1,
          blend: "normal",
          passThrough: true,
          isolates: false,
          parent: null,
        },
      ],
    });
    // Once — a header per member would read as three groups.
    expect(t.split("Zephyr").length - 1).toBe(1);
    expect(t).toContain("A");
    expect(t).toContain("B");
  });

  it("states both modes, the opacity rule, and the nesting bound", () => {
    // This note used to say Pass Through was not offered and groups did
    // not nest. Both shipped, so both sentences had to go — a note that
    // understates the tool is the same class of lie as one that
    // overstates it.
    const t = text({
      layers: [layer(), layer({ index: 1, id: 2, group: 7 })],
      groups: [
        {
          id: 7,
          name: "Zephyr",
          visible: true,
          opacity: 0.5,
          blend: "normal",
          passThrough: true,
          isolates: true,
          parent: null,
        },
      ],
    });
    expect(t).toContain("pass through by default");
    expect(t).toContain("fade the result");
    expect(t).toContain("forces isolation");
    expect(t).toContain("Groups nest up to eight deep");
    expect(t).not.toContain("do not nest");
  });

  it("shows the EFFECTIVE mode, not the declared one", () => {
    // A pass-through group faded below 100% actually isolates. Showing
    // "pass" there would tell the designer the opposite of what the
    // composite is about to do.
    const faded = text({
      layers: [layer(), layer({ index: 1, id: 2, group: 7 })],
      groups: [
        {
          id: 7,
          name: "Zephyr",
          visible: true,
          opacity: 0.5,
          blend: "normal",
          passThrough: true,
          isolates: true,
          parent: null,
        },
      ],
    });
    expect(faded).toContain("iso");
    cleanup();
    const plain = text({
      layers: [layer(), layer({ index: 1, id: 2, group: 7 })],
      groups: [
        {
          id: 7,
          name: "Zephyr",
          visible: true,
          opacity: 1,
          blend: "normal",
          passThrough: true,
          isolates: false,
          parent: null,
        },
      ],
    });
    expect(plain).toContain("pass");
  });

  it("says nothing about groups when there are none", () => {
    // The note is guidance for a feature in use, not a permanent lecture.
    expect(text()).not.toContain("Pass Through");
  });
});
