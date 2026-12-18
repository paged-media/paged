// The Image panel's Brush presets section, mounted (happy-dom, `bun run
// test:dom`): the one library the Brush Presets panel browses, its count
// and active preset, Import (an `.abr` joins that library) and the way to
// the panel. The facade's `.abr` door and the import over real bytes are
// brushes.spec.ts and brush-engine.spec.ts.

import { afterEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";

import { defaultPresets } from "../src/brush-presets";
import { BrushLibrarySection } from "../src/panels/sections/brush-library-section";

afterEach(() => cleanup());

describe("the Image panel's Brush presets section", () => {
  it("states the library, imports into it and opens the Brush Presets panel", () => {
    const presets = defaultPresets();
    const onImport = mock(() => {});
    const onOpen = mock(() => {});
    const { container } = render(
      <BrushLibrarySection
        presets={presets}
        active={presets[1].id}
        onImport={onImport}
        onOpen={onOpen}
      />,
    );
    const summary = container.querySelector(
      "[data-image-brush-library-summary]",
    )!.textContent;
    expect(summary).toContain(`${presets.length} presets in the library`);
    expect(summary).toContain(`Active · ${presets[1].name}`);
    // The framing that stops a designer expecting Photoshop's pixels.
    expect(container.textContent).toContain("parameters, not pixels");
    fireEvent.click(container.querySelector("[data-image-abr-load]")!);
    expect(onImport).toHaveBeenCalledTimes(1);
    fireEvent.click(
      container.querySelector("[data-image-open-brush-presets]")!,
    );
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("says when no preset is active", () => {
    const { container } = render(
      <BrushLibrarySection
        presets={[]}
        active={null}
        onImport={() => {}}
        onOpen={() => {}}
      />,
    );
    expect(container.textContent).toContain("0 presets in the library");
    expect(container.textContent).toContain("No preset active");
  });
});
