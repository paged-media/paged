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

// Editor ADR 1225 — the filler's progress through a template's fields.

import { describe, expect, test } from "bun:test";

import type { TemplateFieldSummary } from "@paged-media/client";

import {
  fieldFilled,
  formProgress,
  nextIncomplete,
} from "../../src/panels/data/template/progress";
import {
  EMPTY_FORM,
  valueKey,
  type FormState,
} from "../../src/panels/data/template/form-state";

const row = (
  name: string,
  value: TemplateFieldSummary["value"],
  required = false,
  overset = false,
) =>
  ({
    field: { name, kind: "text", required },
    targetId: name,
    elementId: null,
    storyId: null,
    value,
    overset,
  }) as unknown as TemplateFieldSummary;

describe("template form progress", () => {
  const rows = [
    row("a", { kind: "text", text: "Ada" }),
    row("b", { kind: "text", text: "  " }, true),
    row("c", null),
    row("d", { kind: "image", uri: "p.png" }, true),
    row("e", null, true),
  ];

  test("14.03's count: only required fields count toward completion; blank text is empty", () => {
    expect(rows.map((r) => fieldFilled(r))).toEqual([
      true,
      false,
      false,
      true,
      false,
    ]);
    expect(formProgress(rows)).toEqual({
      counts: "required",
      total: 3,
      filled: 1,
      requiredMissing: ["b", "e"],
      refused: [],
      overset: [],
      next: "b",
      ready: false,
    });
  });

  test("a template that marks nothing required counts every field; an empty optional field never blocks", () => {
    const optional = [row("a", { kind: "text", text: "Ada" }), row("b", null)];
    expect(formProgress(optional)).toMatchObject({
      counts: "all",
      total: 2,
      filled: 1,
      ready: true,
    });
    // Optional artwork left empty beside a filled required name: ready.
    expect(
      formProgress([
        row("name", { kind: "text", text: "Ada" }, true),
        row("art", null),
      ]),
    ).toMatchObject({ counts: "required", total: 1, filled: 1, ready: true });
  });

  test("walks the required fields first, round the form, then the optional ones", () => {
    expect(nextIncomplete(rows, null)).toBe("b");
    expect(nextIncomplete(rows, "b")).toBe("e");
    expect(nextIncomplete(rows, "e")).toBe("b");
    const optional = [row("a", null), row("b", { kind: "text", text: "x" })];
    expect(nextIncomplete(optional, null)).toBe("a");
    expect(
      nextIncomplete([row("a", { kind: "text", text: "x" })], null),
    ).toBeNull();
  });

  test("text that does not fit its frame holds Finish back", () => {
    const p = formProgress([row("a", { kind: "text", text: "x" }, true, true)]);
    expect(p).toMatchObject({
      ready: false,
      overset: ["a"],
      requiredMissing: [],
    });
  });

  test("a value the engine refused counts as the form shows it", () => {
    const name = row("name", { kind: "text", text: "Ada" }, true);
    const refused = (blank: boolean, against = valueKey(name)): FormState => ({
      ...EMPTY_FORM,
      refused: new Map([["name", { blank, problem: "no", against }]]),
    });
    expect(formProgress([name], refused(true))).toMatchObject({
      filled: 0,
      requiredMissing: ["name"],
      refused: [],
      next: "name",
      ready: false,
    });
    expect(formProgress([name], refused(false))).toMatchObject({
      filled: 0,
      requiredMissing: [],
      refused: ["name"],
      next: "name",
      ready: false,
    });
    // The field was written since: the refusal is over.
    expect(formProgress([name], refused(true, '"older"')).ready).toBe(true);
  });

  test("a module's field counts by what the module holds; one not read yet holds nobody back", () => {
    const prices = {
      ...row("prices", null, true),
      field: { name: "prices", kind: "module", required: true },
    } as unknown as TemplateFieldSummary;
    const read = (holds: boolean): FormState => ({
      ...EMPTY_FORM,
      modules: new Map([["prices", holds]]),
    });
    expect(formProgress([prices], read(true))).toMatchObject({
      filled: 1,
      ready: true,
    });
    expect(formProgress([prices], read(false))).toMatchObject({
      filled: 0,
      requiredMissing: ["prices"],
    });
    expect(formProgress([prices]).ready).toBe(true);
  });
});
