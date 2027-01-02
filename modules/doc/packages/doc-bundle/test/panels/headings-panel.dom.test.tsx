/**
 * paged.doc — the menu entries name real commands.
 *
 * `contribute.menu()` REFUSES an entry whose command the bundle has not
 * registered, and that refusal happens at activate time in a browser —
 * so a mistyped suffix would surface as one quietly missing menu item
 * and nowhere else. Comparing the table against the manifest catches it
 * in CI instead, and catches the reverse drift too: a command renamed
 * while the table still points at the old id.
 */

// The outline of an application of Word documents (doc ADR 633): the
// headings as they are now, each a way to its text.

import { afterEach, describe, expect, it } from "bun:test";

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import { makeHeadingsPanel } from "../../src/panels/headings-panel";
import {
  createDocStore,
  type LiveHeading,
} from "../../src/panels/outline-model";

afterEach(cleanup);

const heading = (text: string, level: number, start: number): LiveHeading => ({
  text,
  level,
  storyId: "docx_s0",
  start,
  end: start + text.length,
});

/** The panel over a document whose headings the test sets. */
async function outline(first: readonly LiveHeading[]) {
  let now = first;
  const listeners = new Set<() => void>();
  const shown: LiveHeading[] = [];
  const { component: Panel } = makeHeadingsPanel(createDocStore(), {
    read: async () => now,
    onDidChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    reveal: (at) => void shown.push(at),
  });
  const Component = Panel as React.FC<object>;
  const view = render(<Component />);
  await act(async () => {});
  return {
    shown,
    listeners,
    view,
    rows: () =>
      [...view.container.querySelectorAll("[data-doc-heading]")].map(
        (row) => row.textContent,
      ),
    async becomes(headings: readonly LiveHeading[]) {
      now = headings;
      await act(async () => listeners.forEach((l) => l()));
    },
  };
}

describe("the headings of the document on screen", () => {
  it("says how a heading is made while there is none", async () => {
    covers("panel:media.paged.doc.panel.outline");
    const { view, rows, becomes } = await outline([]);
    expect(rows()).toEqual([]);
    const how = () => view.container.querySelector("[data-doc-no-headings]");
    expect(how()?.textContent).toContain("Heading");
    await becomes([heading("Introduction", 1, 0)]);
    expect(rows()).toEqual(["Introduction"]);
    expect(how()).toBeNull();
  });

  it("goes to a heading's text, and finds one by its words", async () => {
    covers("panel:media.paged.doc.panel.outline");
    const plan = heading("Plan", 2, 40);
    const { view, rows, shown } = await outline([
      heading("Introduction", 1, 0),
      plan,
    ]);
    fireEvent.click(view.getByRole("button", { name: "Plan" }));
    expect(shown).toEqual([plan]);
    fireEvent.change(view.getByRole("searchbox"), { target: { value: "pla" } });
    expect(rows()).toEqual(["Plan"]);
  });

  it("lets go of the document when it closes", async () => {
    const { view, listeners } = await outline([]);
    expect(listeners.size).toBe(1);
    view.unmount();
    expect(listeners.size).toBe(0);
  });
});
