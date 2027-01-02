/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// What New asks in an application (editor ADR 1268): the kind's own fields
// with its own words, its presets, its check, and the last answers again.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { NewDocumentForm } from "@paged-media/plugin-api";
import { createDocumentUnitStore, DocumentUnitProvider } from "@paged-media/ui";

import { KindSaveDialog } from "../../src/chrome/file-dialogs/KindSaveDialog";
import {
  createEditorScope,
  EditorScopeProvider,
} from "../../src/state/editor-scope";
import { askKindNew } from "../../src/state/kind-save-questions";

afterEach(cleanup);

const FORM: NewDocumentForm = {
  title: "New picture",
  presets: [
    { id: "small", label: "Small", answers: { width: 20, height: 10 } },
    { id: "large", label: "Large", answers: { width: 90, height: 90 } },
  ],
  fields: [
    {
      kind: "number",
      id: "width",
      label: "Width",
      value: 20,
      min: 1,
      max: 100,
      unit: "px",
    },
    {
      kind: "number",
      id: "height",
      label: "Height",
      value: 10,
      min: 1,
      max: 100,
      unit: "px",
    },
    {
      kind: "choice",
      id: "paper",
      label: "Paper",
      value: "white",
      options: [
        { value: "white", label: "White" },
        { value: "none", label: "None" },
      ],
    },
  ],
  check: ({ width, height }) =>
    Number(width) * Number(height) > 5000
      ? { problem: "Too large." }
      : { note: `${Number(width) * Number(height)} pixels` },
};

function setUp(form = FORM) {
  const scope = createEditorScope();
  const units = createDocumentUnitStore(null);
  const view = render(
    <EditorScopeProvider scope={scope}>
      <DocumentUnitProvider store={units}>
        <KindSaveDialog />
      </DocumentUnitProvider>
    </EditorScopeProvider>,
  );
  const ask = () => {
    let asked!: Promise<unknown>;
    act(() => void (asked = askKindNew(scope, { kindId: "k", form })));
    return asked;
  };
  const type = (label: string, value: string) => {
    const field = view.getByLabelText(label);
    act(() => field.focus());
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  };
  const press = (name: string) =>
    act(async () => void fireEvent.click(view.getByRole("button", { name })));
  const create = () => view.getByRole("button", { name: "Create" });
  return { ask, create, press, type, view };
}

describe("New in an application", () => {
  test("answers with what the fields say", async () => {
    const { ask, press, type, view } = setUp();
    const asked = ask();
    expect(view.getByRole("dialog").textContent).toContain("New picture");
    expect(view.getByTestId("kind-new-note").textContent).toBe("200 pixels");
    type("Width", "30");
    expect(view.getByTestId("kind-new-note").textContent).toBe("300 pixels");
    await press("Create");
    expect(await asked).toEqual({ width: 30, height: 10, paper: "white" });
    expect(view.queryByRole("dialog")).toBeNull();
  });

  test("a preset fills its fields and leaves the others", async () => {
    const { ask, press, type, view } = setUp();
    const asked = ask();
    type("Paper", "none");
    type("Width", "30");
    await press("Small");
    expect(
      view.getByRole("button", { name: "Small" }).getAttribute("aria-pressed"),
    ).toBe("true");
    await press("Create");
    expect(await asked).toEqual({ width: 20, height: 10, paper: "none" });
  });

  test("asks for lengths in the unit chosen, and answers in points", async () => {
    const { ask, press, type, view } = setUp({
      title: "New drawing",
      fields: [
        {
          kind: "length",
          id: "width",
          label: "Width",
          value: 72,
          min: 1,
          max: 720,
        },
        { kind: "unit", id: "unit", label: "Units" },
      ],
    });
    const shown = () =>
      (view.getByLabelText("Width") as HTMLInputElement).value;
    const asked = ask();
    type("Units", "in");
    expect(shown()).toBe("1 in");
    type("Width", "12");
    expect(view.getByTestId("kind-new-problem").textContent).toBe(
      "Width: between 0.014 in and 10 in.",
    );
    type("Width", "2");
    await press("Create");
    expect(await asked).toEqual({ width: 144, unit: "in" });
    // The next drawing begins with the unit the editor has now.
    const again = ask();
    expect((view.getByLabelText("Units") as HTMLSelectElement).value).toBe(
      "in",
    );
    await press("Cancel");
    expect(await again).toBeNull();
  });

  test("makes nothing while a field or the whole is out of range", async () => {
    const { ask, create, press, type, view } = setUp();
    void ask();
    const problem = () => view.queryByTestId("kind-new-problem")?.textContent;
    type("Width", "2000");
    expect(problem()).toBe("Width: between 1 and 100 px.");
    expect(create().hasAttribute("disabled")).toBe(true);
    await press("Large");
    expect(problem()).toBe("Too large.");
    expect(create().hasAttribute("disabled")).toBe(true);
    await press("Small");
    expect(problem()).toBeUndefined();
  });

  test("Cancel answers with nothing, and the last answers come back", async () => {
    const { ask, press, type, view } = setUp();
    const first = ask();
    type("Height", "7");
    await press("Create");
    await first;
    const second = ask();
    expect((view.getByLabelText("Height") as HTMLInputElement).value).toBe(
      "7 px",
    );
    await press("Cancel");
    expect(await second).toBeNull();
  });
});
