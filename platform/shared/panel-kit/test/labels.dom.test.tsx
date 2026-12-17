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

// Field names across open panels (src/labels.tsx): a label repeated in
// another scope adds its scope's name; a label used once names its field
// alone; the visible label focuses the control it names.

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
  FieldInput,
  FieldLabel,
  FieldScope,
  LabelledBy,
  NamedAs,
} from "../src";

afterEach(cleanup);

function Row(props: { label: string; testId: string }) {
  const id = React.useId();
  return (
    <div>
      <FieldLabel id={id}>{props.label}</FieldLabel>
      <LabelledBy id={id} text={props.label}>
        <FieldInput data-testid={props.testId} />
      </LabelledBy>
    </div>
  );
}

/** The text field assistive technology names exactly `name`. */
const named = (name: string) => screen.getByRole("textbox", { name });

describe("FieldScope", () => {
  it("a label in one open panel names its field alone", () => {
    render(
      <FieldScope name="Paragraph">
        <Row label="Space before" testId="a" />
        <Row label="Space after" testId="b" />
      </FieldScope>,
    );
    expect(named("Space before")).toBe(screen.getByTestId("a"));
    expect(document.querySelector("[data-field-scope]")).toBeNull();
  });

  it("a label two open panels repeat names each field with its panel, until one closes", () => {
    function Two(props: { both: boolean }) {
      return (
        <>
          <FieldScope name="Paragraph">
            <Row label="Space before" testId="para" />
            <Row label="Hyphenate" testId="para-only" />
          </FieldScope>
          {props.both ? (
            <FieldScope name="Style Options, Feature title">
              <Row label="Space before" testId="style" />
            </FieldScope>
          ) : null}
        </>
      );
    }
    const view = render(<Two both />);
    expect(named("Space before Paragraph")).toBe(screen.getByTestId("para"));
    expect(named("Space before Style Options, Feature title")).toBe(
      screen.getByTestId("style"),
    );
    // A label only one panel has keeps its plain name.
    expect(named("Hyphenate")).toBe(screen.getByTestId("para-only"));
    view.rerender(<Two both={false} />);
    expect(named("Space before")).toBe(screen.getByTestId("para"));
  });

  it("a field named in words adds its panel's name when repeated", () => {
    render(
      <>
        <FieldScope name="Paragraph">
          <NamedAs name="Leading">
            <FieldInput data-testid="a" />
          </NamedAs>
        </FieldScope>
        <FieldScope name="Character">
          <NamedAs name="Leading">
            <FieldInput data-testid="b" />
          </NamedAs>
        </FieldScope>
      </>,
    );
    expect(named("Leading, Paragraph")).toBe(screen.getByTestId("a"));
    expect(named("Leading, Character")).toBe(screen.getByTestId("b"));
  });

  it("a click on the visible label focuses only the control it names", () => {
    render(
      <FieldScope name="Style Options">
        <Row label="Name" testId="name" />
        <Row label="Based on" testId="based" />
      </FieldScope>,
    );
    act(() => {
      fireEvent.click(screen.getByText("Name"));
    });
    expect(document.activeElement).toBe(screen.getByTestId("name"));
    act(() => {
      fireEvent.click(screen.getByText("Based on"));
    });
    expect(document.activeElement).toBe(screen.getByTestId("based"));
  });
});
