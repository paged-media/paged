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

// Editor ADR 1225 — a filler's progress through a template (the UX
// strategy's §7.8): which fields hold a value, which required ones are
// still empty, the field to fill next. Read from the engine's
// `templateFields` collection; the engine's role policy stays the
// authority on what may be written (hiding is not security). What the form
// shows and the engine refused counts as the form shows it, not as the
// value the document kept (form-state.ts). Pure.

import type { TemplateFieldSummary } from "@paged-media/client";

import { fieldFits } from "./fit";
import { EMPTY_FORM, refusalOf, type FormState } from "./form-state";

/** A field holds a value: text that is not blank, a placed picture, any
 *  value of another kind; and the form does not show it emptied. A
 *  module's field has its value in the module: what the form read of it
 *  counts, and one the form has not read holds nobody back. */
export function fieldFilled(
  row: TemplateFieldSummary,
  form: FormState = EMPTY_FORM,
): boolean {
  if (refusalOf(row, form)?.blank) return false;
  const v = row.value;
  if (!v)
    return (
      row.field.kind === "module" && form.modules.get(row.field.name) !== false
    );
  if (v.kind === "text") return v.text.trim() !== "";
  if (v.kind === "image") return v.uri.trim() !== "";
  if (v.kind === "runs")
    return v.runs.some((r) => "text" in r && r.text.trim() !== "");
  return true;
}

export interface FormProgress {
  /** The fields that count toward completion: the required ones (the
   *  brief's 14.03, "only required decisions count"), or every field of a
   *  template that marks none required. */
  counts: "required" | "all";
  total: number;
  filled: number;
  /** Required fields still empty, in the form's order. */
  requiredMissing: string[];
  /** Fields that show a value the document did not take, beside the empty
   *  ones. */
  refused: string[];
  /** Fields whose value does not fit one of the places it goes to (engine
   *  ADR 1399: every target is checked on its own). */
  overset: string[];
  /** The field to fill next: the first required one still empty, else the
   *  first one to correct, else the first empty one; null when every field
   *  holds a value. */
  next: string | null;
  /** Every required field holds a value, nothing was refused and nothing
   *  oversets. */
  ready: boolean;
}

export function formProgress(
  rows: readonly TemplateFieldSummary[],
  form: FormState = EMPTY_FORM,
): FormProgress {
  const filled = (r: TemplateFieldSummary) => fieldFilled(r, form);
  const empty = rows.filter((r) => !filled(r));
  const refused = rows
    .filter((r) => filled(r) && refusalOf(r, form) !== null)
    .map((r) => r.field.name);
  const requiredMissing = empty
    .filter((r) => r.field.required === true)
    .map((r) => r.field.name);
  const overset = rows.filter((r) => !fieldFits(r)).map((r) => r.field.name);
  const required = rows.filter((r) => r.field.required === true);
  const counted = required.length > 0 ? required : rows;
  return {
    counts: required.length > 0 ? "required" : "all",
    total: counted.length,
    filled: counted.filter((r) => filled(r) && !refused.includes(r.field.name))
      .length,
    requiredMissing,
    refused,
    overset,
    next: requiredMissing[0] ?? refused[0] ?? empty[0]?.field.name ?? null,
    ready:
      requiredMissing.length === 0 &&
      refused.length === 0 &&
      overset.length === 0,
  };
}

/** The field after `current` that still needs a value, or another one
 *  (round the form), required ones first. */
export function nextIncomplete(
  rows: readonly TemplateFieldSummary[],
  current: string | null,
  form: FormState = EMPTY_FORM,
): string | null {
  const order = rows.map((r) => r.field.name);
  const want = (r: TemplateFieldSummary) =>
    !fieldFilled(r, form) || refusalOf(r, form) !== null;
  const required = rows.filter((r) => want(r) && r.field.required === true);
  const pool = required.length > 0 ? required : rows.filter(want);
  if (pool.length === 0) return null;
  const at = current ? order.indexOf(current) : -1;
  const after = pool.find((r) => order.indexOf(r.field.name) > at);
  return (after ?? pool[0]!).field.name;
}
