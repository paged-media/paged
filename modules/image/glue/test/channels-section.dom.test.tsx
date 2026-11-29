// The panel's Channels section, mounted (happy-dom, `bun run test:dom`):
// what it renders for a channel readout, read back from the DOM, and the
// load-as-selection button it offers. The readout itself (the engine's
// reduction of real pixels) is channels.spec.ts.

import { afterEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";

import { ChannelsSection } from "../src/panels/image-panel";

afterEach(() => cleanup());

type Props = Parameters<typeof ChannelsSection>[0];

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
    channels: [
      { name: "red", min: 10, max: 20, mean: 15 },
      { name: "green", min: 30, max: 40, mean: 35 },
      { name: "blue", min: 50, max: 60, mean: 55 },
      { name: "alpha", min: 255, max: 255, mean: 255 },
      { name: "luma", min: 27, max: 37, mean: 32 },
    ],
    disabled: false,
    onLoadSelection: () => {},
    ...over,
  };
  const view = render(<ChannelsSection {...props} />);
  return { view, text: textOf(view.container) };
}

describe("the panel's Channels section", () => {
  it("lists every channel with its range and mean", () => {
    const { text } = mount();
    for (const n of ["red", "green", "blue", "alpha", "luma"]) {
      expect(text).toContain(n);
    }
    expect(text).toContain("10–20 · mean 15.0");
    expect(text).toContain("27–37 · mean 32.0");
  });

  it("states that a load is a copy, not a threshold", () => {
    // The property that makes luminosity masking work at all, said where
    // the designer is when they use it.
    expect(mount().text).toContain("no threshold");
  });

  it("points at where a channel is viewed on its own (WP5.5)", () => {
    // The view is a display transform now (ADR 470): the note says where
    // it lives and that the document is untouched.
    const { text } = mount();
    expect(text).toContain("use the eye beside it");
    expect(text).toContain("without changing the document");
  });

  it("before an ingest it asks for one, rather than showing zeros", () => {
    const { text } = mount({ channels: null });
    expect(text).toContain("Choose Use selected frame");
    expect(text).not.toContain("mean 0");
  });

  it("an unmeasured channel says so instead of reading as flat black", () => {
    const { text } = mount({
      channels: [{ name: "red", min: null, max: null, mean: null }],
    });
    expect(text).toContain("unmeasured");
  });

  it("a channel's button loads that channel as the selection", () => {
    const onLoadSelection = mock((_channel: string) => {});
    const { view } = mount({ onLoadSelection });
    fireEvent.click(
      view.container.querySelector('[data-image-channel="luma"]')!,
    );
    expect(onLoadSelection).toHaveBeenCalledWith("luma");
    cleanup();
    const off = mount({ disabled: true });
    const button = off.view.container.querySelector(
      '[data-image-channel="red"]',
    ) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });
});
