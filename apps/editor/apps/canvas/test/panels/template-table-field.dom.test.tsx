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

// A module field that is a table (a sheet's price list) in the template
// form (module-field.tsx): it is as wide as the form, its columns share the
// width, and each cell is named by its column and row.

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

import type { TemplateFieldSummary } from "@paged-media/client";
import { ObjectModelProvider } from "@paged-media/shell";

import { ModuleFieldControl } from "../../src/panels/data/template/module-field";

afterEach(cleanup);

test("a price list fits the form, and its cells say which one they are", async () => {
  const written: unknown[] = [];
  const host = {
    objects: {
      readTemplateField: async () => ({
        ok: true,
        control: {
          kind: "table",
          columns: [{ name: "a", title: "Item" }, { name: "b" }],
        },
        value: [
          ["Figs", "4.50"],
          ["Pears", "3.20"],
        ],
      }),
      writeTemplateField: async (_ref: unknown, value: unknown) => {
        written.push(value);
        return { ok: true };
      },
    },
  };
  const row = {
    targetId: "u1",
    field: {
      name: "prices",
      kind: "module",
      module: { kind: "range", def: {} },
    },
  } as unknown as TemplateFieldSummary;
  const view = render(
    <ObjectModelProvider host={host as never}>
      <ModuleFieldControl row={row} onProblem={() => {}} />
    </ObjectModelProvider>,
  );
  const table = (await view.findByRole("table")) as HTMLTableElement;
  expect(table.style.width).toBe("100%");
  expect(table.style.tableLayout).toBe("fixed");
  const inputs = [...table.querySelectorAll("input")];
  expect(inputs.map((i) => i.style.minWidth)).toEqual(["0", "0", "0", "0"]);
  // The panels' label size, 13 px (12 is for small marks).
  expect(table.querySelector("th")!.style.fontSize).toBe("var(--dock-text)");

  const cell = view.getByRole("textbox", { name: "b, row 2" });
  fireEvent.change(cell, { target: { value: "3.40" } });
  fireEvent.blur(cell);
  expect(written).toEqual([
    [
      ["Figs", "4.50"],
      ["Pears", "3.40"],
    ],
  ]);
});
