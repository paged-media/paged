/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// The kit's tab row (src/tabs.tsx): one tab stop, arrows, Home and End,
// and views that keep their state while another tab is chosen.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import * as React from "react";

import { Tab, TabList, TabPanel } from "../src";

afterEach(cleanup);

/** The element a Tab press moves the focus to: the next element in
 *  document order that takes the focus from the keyboard (not disabled,
 *  not `tabindex="-1"`, not inside a hidden box), as a browser's
 *  sequential navigation does. */
function nextTabStop(from: Element): HTMLElement | null {
  const all = [
    ...document.querySelectorAll<HTMLElement>(
      "button, input, select, textarea, [tabindex]",
    ),
  ];
  const stops = all.filter(
    (el) =>
      el.tabIndex >= 0 &&
      !(el as HTMLButtonElement).disabled &&
      !el.closest("[hidden]"),
  );
  const after = stops.filter(
    (el) => from.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  return after[0] ?? null;
}

const FAMILIES = ["Paragraph", "Character", "Object"] as const;
type Family = (typeof FAMILIES)[number];
const STYLES: Record<Family, string[]> = {
  Paragraph: ["Feature title", "Standfirst", "Body text"],
  Character: ["Emphasis", "Folio"],
  Object: ["Image frame"],
};

/** One family's view: a filter and a list with a selected row. Its state
 *  is its own: a view that unmounted would lose both. */
function StyleView(props: { family: Family }) {
  const [query, setQuery] = React.useState("");
  const [picked, setPicked] = React.useState<string | null>(null);
  const shown = STYLES[props.family].filter((s) =>
    s.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <>
      <input
        aria-label={`Find ${props.family.toLowerCase()} styles`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div role="listbox" aria-label={`${props.family} styles`}>
        {shown.map((s) => (
          <div
            key={s}
            role="option"
            aria-selected={picked === s}
            onClick={() => setPicked(s)}
          >
            {s}
          </div>
        ))}
      </div>
    </>
  );
}

function Styles(props: { activation?: "automatic" | "manual" }) {
  const [family, setFamily] = React.useState<Family>("Paragraph");
  return (
    <>
      <TabList label="Style families" activation={props.activation}>
        {FAMILIES.map((f) => (
          <Tab
            key={f}
            id={`tab-${f}`}
            aria-controls={`view-${f}`}
            selected={family === f}
            onClick={() => setFamily(f)}
          >
            {f}
          </Tab>
        ))}
      </TabList>
      {FAMILIES.map((f) => (
        <TabPanel
          key={f}
          id={`view-${f}`}
          labelledBy={`tab-${f}`}
          selected={family === f}
        >
          <StyleView family={f} />
        </TabPanel>
      ))}
    </>
  );
}

const key = (el: Element, k: string) =>
  act(() => {
    fireEvent.keyDown(el, { key: k });
  });

describe("TabList", () => {
  it("DL-11.10 — a filtered view survives a keyboard visit to another tab, and Tab enters the active view", async () => {
    const view = render(<Styles />);
    const tab = (name: string) => view.getByRole("tab", { name });
    // Filter Paragraph and pick a row.
    const find = view.getByRole("textbox", {
      name: "Find paragraph styles",
    }) as HTMLInputElement;
    fireEvent.change(find, { target: { value: "feat" } });
    fireEvent.click(view.getByRole("option", { name: "Feature title" }));
    // One entry point: only the chosen tab is a tab stop.
    expect(FAMILIES.map((f) => tab(f).tabIndex)).toEqual([0, -1, -1]);
    // Visit Character with the keyboard, and return.
    act(() => tab("Paragraph").focus());
    await key(tab("Paragraph"), "ArrowRight");
    expect(document.activeElement).toBe(tab("Character"));
    expect(tab("Character").getAttribute("aria-selected")).toBe("true");
    expect(FAMILIES.map((f) => tab(f).tabIndex)).toEqual([-1, 0, -1]);
    expect(
      document.getElementById("view-Paragraph")!.hasAttribute("hidden"),
    ).toBe(true);
    await key(tab("Character"), "ArrowLeft");
    expect(document.activeElement).toBe(tab("Paragraph"));
    expect(tab("Paragraph").getAttribute("aria-selected")).toBe("true");
    // The filter and the selection survived the visit.
    expect(find.value).toBe("feat");
    expect(
      view
        .getByRole("option", { name: "Feature title" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    // The next Tab reaches the Paragraph search field, never a field of
    // an inactive view.
    expect(nextTabStop(tab("Paragraph"))).toBe(find);
  });

  it("Home and End reach the ends; the arrows wrap", async () => {
    const view = render(<Styles />);
    const tab = (name: string) => view.getByRole("tab", { name });
    act(() => tab("Paragraph").focus());
    await key(tab("Paragraph"), "End");
    expect(document.activeElement).toBe(tab("Object"));
    await key(tab("Object"), "ArrowRight");
    expect(document.activeElement).toBe(tab("Paragraph"));
    await key(tab("Paragraph"), "ArrowLeft");
    expect(document.activeElement).toBe(tab("Object"));
    await key(tab("Object"), "Home");
    expect(document.activeElement).toBe(tab("Paragraph"));
    expect(tab("Paragraph").getAttribute("aria-selected")).toBe("true");
  });

  it("manual activation moves the focus only; Enter chooses", async () => {
    const view = render(<Styles activation="manual" />);
    const tab = (name: string) => view.getByRole("tab", { name });
    act(() => tab("Paragraph").focus());
    await key(tab("Paragraph"), "ArrowRight");
    expect(document.activeElement).toBe(tab("Character"));
    expect(tab("Character").getAttribute("aria-selected")).toBe("false");
    act(() => tab("Character").click());
    expect(tab("Character").getAttribute("aria-selected")).toBe("true");
  });

  it("a vertical row moves with Up and Down", async () => {
    const view = render(
      <TabList label="Steps" orientation="vertical">
        <Tab selected>One</Tab>
        <Tab selected={false}>Two</Tab>
      </TabList>,
    );
    const [one, two] = view.getAllByRole("tab");
    expect(view.getByRole("tablist").getAttribute("aria-orientation")).toBe(
      "vertical",
    );
    act(() => one!.focus());
    await key(one!, "ArrowRight");
    expect(document.activeElement).toBe(one);
    await key(one!, "ArrowDown");
    expect(document.activeElement).toBe(two);
  });

  it("a Tab outside a TabList stays a tab stop of its own", () => {
    const view = render(
      <div role="tablist">
        <Tab selected>One</Tab>
        <Tab selected={false}>Two</Tab>
      </div>,
    );
    expect(view.getAllByRole("tab").map((t) => t.tabIndex)).toEqual([0, 0]);
  });
});
