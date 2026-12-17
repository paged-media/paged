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

// A closed section says what it holds (src/disclosure.tsx, DL-11.02): the
// fields report their shown values, the closed heading lists them as its
// description, and the content stays mounted, so the list is current.

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import * as React from "react";

import {
  Disclosure,
  FieldInput,
  LabelledBy,
  NamedAs,
  SectionValue,
} from "../src";

afterEach(cleanup);

function Field(props: { label: string; value: string }) {
  const id = React.useId();
  return (
    <div>
      <span id={id}>{props.label}</span>
      <LabelledBy id={id} text={props.label}>
        <FieldInput value={props.value} readOnly />
        <SectionValue text={props.value || null} />
      </LabelledBy>
    </div>
  );
}

describe("SectionValue", () => {
  it("a closed Disclosure lists its fields' values in order, as the summary's description", () => {
    function Spacing(props: { after: string }) {
      return (
        <Disclosure summary="Spacing">
          <Field label="Before" value="0 pt" />
          <Field label="After" value={props.after} />
          <NamedAs name="Note">
            <SectionValue text={null} />
          </NamedAs>
        </Disclosure>
      );
    }
    const view = render(<Spacing after="6 pt" />);
    const summary = view.container.querySelector("summary")!;
    const described = () =>
      document.getElementById(summary.getAttribute("aria-describedby") ?? "")
        ?.textContent;
    expect(described()).toBe("Before 0 pt · After 6 pt");
    // The values are a description: the summary's name stays its title.
    expect(screen.getByText("Spacing", { selector: "summary" })).toBe(summary);
    // A value that changes while closed is the one listed; its place
    // stays.
    view.rerender(<Spacing after="12 pt" />);
    expect(described()).toBe("Before 0 pt · After 12 pt");
    // Open, the fields say it themselves.
    const details = view.container.querySelector("details")!;
    act(() => {
      details.open = true;
      fireEvent(details, new Event("toggle"));
    });
    expect(summary.hasAttribute("aria-describedby")).toBe(false);
    expect(view.container.querySelector("[data-disclosure-values]")).toBeNull();
  });

  it("a field that unmounts leaves the list; one outside any section reports nowhere", () => {
    function Two(props: { both: boolean }) {
      return (
        <Disclosure summary="Keep options">
          <Field label="Keep with next" value="2 lines" />
          {props.both ? <Field label="Start" value="2" /> : null}
        </Disclosure>
      );
    }
    const view = render(
      <>
        <Two both />
        <Field label="Outside" value="1" />
      </>,
    );
    const values = () =>
      view.container.querySelector("[data-disclosure-values]")!.textContent;
    expect(values()).toBe("Keep with next 2 lines · Start 2");
    view.rerender(
      <>
        <Two both={false} />
        <Field label="Outside" value="1" />
      </>,
    );
    expect(values()).toBe("Keep with next 2 lines");
  });
});
