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

// ChoiceGroup / ChoiceRow (editor ADR 255; Direct Layout DL-11.11): the
// arrows move the focus and never choose, Enter and Space choose, and a
// control inside a row acts on its own without choosing the row.

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import * as React from "react";

import { ChoiceGroup, ChoiceRow } from "../src";

afterEach(cleanup);

function Outputs(props: { onEdit: (id: string) => void }) {
  const [chosen, setChosen] = React.useState("print");
  return (
    <ChoiceGroup label="Outputs">
      {["print", "proof"].map((id) => (
        <ChoiceRow
          key={id}
          data-row={id}
          checked={chosen === id}
          onChoose={() => setChosen(id)}
        >
          <span>{id}</span>
          <button type="button" onClick={() => props.onEdit(id)}>
            Edit…
          </button>
        </ChoiceRow>
      ))}
    </ChoiceGroup>
  );
}

const checked = (root: HTMLElement) =>
  [...root.querySelectorAll('[role="radio"]')]
    .filter((r) => r.getAttribute("aria-checked") === "true")
    .map((r) => r.getAttribute("data-row"));

describe("ChoiceRow", () => {
  it("shows a radio mark where nothing else says which row is chosen", () => {
    const view = render(
      <ChoiceGroup label="Way">
        <ChoiceRow checked mark onChoose={() => {}}>
          One
        </ChoiceRow>
        <ChoiceRow checked={false} onChoose={() => {}}>
          Two
        </ChoiceRow>
      </ChoiceGroup>,
    );
    expect(
      view.getAllByRole("radio").map((r) => r.hasAttribute("data-choice-mark")),
    ).toEqual([true, false]);
  });

  it("the arrows move the focus only; Space chooses the focused row", () => {
    const view = render(<Outputs onEdit={() => {}} />);
    const [print, proof] = view.getAllByRole("radio");
    print!.focus();
    fireEvent.keyDown(print!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(proof!);
    expect(checked(view.container)).toEqual(["print"]);
    fireEvent.keyDown(proof!, { key: " " });
    expect(checked(view.container)).toEqual(["proof"]);
  });

  it("a click on a row's own control runs it and leaves the choice", () => {
    const edited: string[] = [];
    const view = render(<Outputs onEdit={(id) => edited.push(id)} />);
    const [print] = view.getAllByRole("radio");
    fireEvent.click(view.getAllByRole("radio")[1]!);
    expect(checked(view.container)).toEqual(["proof"]);
    fireEvent.click(print!.querySelector("button")!);
    expect(edited).toEqual(["print"]);
    expect(checked(view.container)).toEqual(["proof"]);
    // A click on the row's text still chooses it.
    fireEvent.click(print!.querySelector("span")!);
    expect(checked(view.container)).toEqual(["print"]);
  });
});
