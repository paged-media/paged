// The panel's Retouch section, mounted (happy-dom, `bun run test:dom`):
// what it says about the clone source, the healing brush and content-aware
// fill, read back from the DOM. The retouching tools' glue (the anchor,
// the alt-click gesture) is retouch.spec.ts.

import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, render } from "@testing-library/react";

import { RetouchSection } from "../src/panels/image-panel";

afterEach(() => cleanup());

type Props = Parameters<typeof RetouchSection>[0];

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
    source: { x: 12, y: 34, aligned: true },
    hasSelection: true,
    onAligned: () => {},
    onContentAwareFill: () => {},
    ...over,
  };
  const text = textOf(render(<RetouchSection {...props} />).container);
  cleanup();
  return text;
}

describe("the panel's Retouch section", () => {
  it("shows the anchor, or says there is none", () => {
    expect(mount()).toContain("12, 34");
    expect(mount({ source: null })).toContain("not set");
  });

  it("describes what the healing brush actually does, and where it stops", () => {
    // This text used to warn that a mean match still seams across a
    // ramp. The solve removed that limit, so the warning had to go —
    // leaving it would be a different kind of lie. What remains is the
    // real edge case: no boundary, no correction.
    const text = mount();
    expect(text).toContain("follows a ramp");
    expect(text).toContain("falls back to a plain clone");
    expect(text).not.toContain("still shows a seam");
  });

  it("offers content-aware fill, and states what it does and does not do", () => {
    // This section used to say the feature was absent. It ships now, so
    // the note describes the real thing — including the two limits that
    // are genuinely there rather than the absence that no longer is.
    const text = mount();
    expect(text).toContain("Content-aware fill");
    expect(text).toContain("texture copied from elsewhere in the image");
    // WP5.8: PatchMatch, coarse to fine, over the whole image — the
    // windowed search and its stated limit are gone.
    expect(text).toContain("coarse to fine");
    expect(text).toContain("the search reaches the whole image");
    expect(text).not.toContain("limited to a window");
    expect(text).not.toContain("is not offered");
  });

  it("asks for a selection before it will fill", () => {
    // The fill synthesises the SELECTION; with none there is no hole,
    // and a button that did nothing would read as broken.
    expect(mount({ hasSelection: false })).toContain("Select an area first");
  });

  it("explains alt-click and aligned", () => {
    const text = mount();
    expect(text).toContain("Alt-click");
    expect(text).toContain("fixed offset");
  });
});
