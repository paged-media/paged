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

// The bind popover's record across its modes (Direct Layout 11.23): the
// sample record the author stepped to is the one every mode previews at,
// and binding hands the service the expression without writing the source.
//
// Not a claim of DL-11.23: its acceptance also selects another record after
// binding and reads the caption the binding formats, which takes the data
// module's engine (modules/data) behind the service. The fake service here
// answers the popover's own questions only; the whole acceptance, over the
// real engines, is apps/canvas/test/data/bind-caption.dom.test.tsx.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type {
  DataBindingSpec,
  DataService,
  DataTableInfo,
} from "@paged-media/plugin-api";

import { BindPopover } from "../../src/catalog/bind-popover";

const PAPERS: DataTableInfo = {
  name: "papers",
  kind: "query",
  schema: {
    fields: [
      { name: "sku", ty: "text" },
      { name: "price", ty: "float" },
    ],
  },
  rowCount: 3,
  revision: "1",
  writable: true,
};

const ROWS = [
  { sku: "0017", price: 3.2 },
  { sku: "0042", price: 4.5 },
  { sku: "0083", price: 5 },
];

/** A service over Papers: it answers fields and the rules' expression,
 *  records every evaluation's record, and every write (there must be none). */
function service() {
  const bound: DataBindingSpec[] = [];
  const records: number[] = [];
  const writes: string[] = [];
  const svc: DataService = {
    tables: () => [PAPERS],
    records: async () => ({ schema: PAPERS.schema, columns: [], rowCount: 0 }),
    async evaluate(_query, expr, record) {
      records.push(record);
      const row = ROWS[record]!;
      if (expr in row) {
        const v = row[expr as keyof typeof row];
        return { display: String(v), value: v };
      }
      return { display: "", value: null, error: "not understood" };
    },
    async bind(spec) {
      bound.push(spec);
      return { ...spec, id: "b1" };
    },
    async write(table) {
      writes.push(table);
      throw new Error("binding writes no source row");
    },
  };
  return { svc, bound, records, writes };
}

const target = {
  selector: "textFrame:caption",
  path: "contents",
  label: "Price caption",
};
const flush = () => act(async () => await new Promise((r) => setTimeout(r, 0)));
const q = (sel: string) => document.querySelector<HTMLElement>(sel);

afterEach(() => cleanup());

describe("Bind a property (DL-11.23)", () => {
  test("the record stepped to stays through Field → Rules → Field, and binding writes no source row", async () => {
    const { svc, bound, records, writes } = service();
    render(<BindPopover service={svc} target={target} onClose={() => {}} />);
    await flush();
    const priceField = document.querySelector<HTMLElement>(
      "[data-bind-field='price']",
    )!;
    expect(priceField.hasAttribute("disabled")).toBe(false);
    fireEvent.click(priceField);
    await flush();
    // Step to SKU 0042 (the second record).
    fireEvent.click(document.querySelector("[aria-label='Next record']")!);
    await flush();
    expect(q("[data-bind-value]")?.textContent).toBe("4.5");
    expect(records.at(-1)).toBe(1);

    // To Rules and back: the sample record is still 0042.
    fireEvent.click(q("[data-bind-mode='rules']")!);
    await flush();
    expect(q("[data-bind-mode='rules']")?.getAttribute("aria-selected")).toBe(
      "true",
    );
    fireEvent.click(q("[data-bind-mode='field']")!);
    await flush();
    expect(q("[data-bind-value]")?.textContent).toBe("4.5");
    expect(records.at(-1)).toBe(1);
    expect(new Set(records)).toEqual(new Set([0, 1]));

    // Bind: the service gets the target and the field; the source is not
    // written.
    const compiled = q("[data-bind-compiled]")!.textContent;
    fireEvent.click(q("[data-bind-confirm]")!);
    await flush();
    expect(bound).toEqual([
      {
        target: "textFrame:caption",
        path: "contents",
        query: "papers",
        expr: compiled!,
      },
    ]);
    expect(writes).toEqual([]);
  });
});
