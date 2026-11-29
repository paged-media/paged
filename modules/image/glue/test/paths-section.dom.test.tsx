// The panel's Paths section, mounted (happy-dom, `bun run test:dom`): what
// it says about the raster ↔ vector bridge, read back from the DOM. The
// conversions themselves, over the real engine wasm, are paths.spec.ts.

import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, render } from "@testing-library/react";

import { PathsSection } from "../src/panels/image-panel";

afterEach(() => cleanup());

type Props = Parameters<typeof PathsSection>[0];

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
    hasSelection: true,
    threshold: 128,
    disabled: false,
    onThreshold: () => {},
    onToPath: () => {},
    onFromPath: () => {},
    ...over,
  };
  return textOf(render(<PathsSection {...props} />).container);
}

describe("the panel's Paths section", () => {
  it("offers both directions and exposes the threshold", () => {
    const text = mount();
    expect(text).toContain("Selection → path");
    expect(text).toContain("Path → selection");
    expect(text).toContain("Trace at coverage ≥");
  });

  it("says a traced path becomes a real host element", () => {
    // The property that makes this worth having rather than a private
    // path list: once traced, the whole vector toolchain applies.
    const text = mount();
    expect(text).toContain("ordinary page shape");
    expect(text).toContain("Pathfinder");
  });

  it("states that holes are separate paths", () => {
    expect(mount()).toContain("a ring is two paths");
  });

  it("explains why the anchors have no handles", () => {
    expect(mount()).toContain("corners carry no handles");
  });
});
