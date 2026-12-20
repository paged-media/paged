// The panel's Type section as a COMPONENT (happy-dom, `bun run test:dom`):
// mounted with @testing-library/react and read back from the DOM — what a
// click does, that glyphs are shaped, where faces come from and what a type
// layer keeps. The raster type lane itself is type.spec.ts.

import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";

import { TypeSection } from "../src/panels/image-panel";

afterEach(() => cleanup());

/** The section's text: every text node in document order, the seams
 *  between nodes collapsed to one space. */
function shown(root: Node): string {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) out.push(n.textContent ?? "");
    for (const c of Array.from(n.childNodes)) walk(c);
  };
  walk(root);
  return out.join(" ").replace(/\s+/g, " ");
}

describe("the panel's Type section", () => {
  const text = (over: Partial<Parameters<typeof TypeSection>[0]> = {}) =>
    shown(
      render(
        <TypeSection
          type={{ text: "", family: "Helvetica", sizePx: 48 }}
          disabled={false}
          onChange={() => {}}
          {...over}
        />,
      ).container,
    );

  it("tells the user what a click does", () => {
    expect(text()).toContain("Click the canvas for point type");
  });

  it("states that glyphs are SHAPED, not merely advanced", () => {
    // The property that separates correct type from plausible type, said
    // where a designer setting Arabic or Devanagari will read it.
    const t = text();
    expect(t).toContain("shaped by the font");
    expect(t).toContain("joining, reordering, ligatures");
  });

  it("states where faces come from and what a missing glyph does", () => {
    const t = text();
    expect(t).toContain("fonts the document already");
    expect(t).toContain("nothing is fetched from the network");
    expect(t).toContain("left undrawn rather than replaced with a box");
  });

  it("names its size slider by its label, as every slider of the panel's helper", () => {
    text();
    const slider = screen.getByRole("slider", { name: "Size (px)" });
    expect(slider.getAttribute("type")).toBe("range");
  });

  it("says what a type layer keeps and how to make pixels of it", () => {
    // The scope sentence. Without it the tool reads as a worse version
    // of the host's text frame instead of a different thing.
    const t = text();
    expect(t).toContain("A type layer keeps its text");
    expect(t).toContain("text frame");
  });
});
