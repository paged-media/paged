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

// Engine ADR 1396 — a field's fit, target by target (the brief's 14.01 and
// 14.05). The engine reads every place a field's value goes to with its
// own fit and the remedy in force there; the form and the author's view
// read them through these. Pure.

import type { TemplateFieldSummary } from "@paged-media/client";

export type FieldTarget = NonNullable<TemplateFieldSummary["targets"]>[number];
export type Remedy = NonNullable<FieldTarget["remedy"]>;

/** The value fits every place it goes to. A row from an engine that does
 *  not report fit reads its overset flag. */
export function fieldFits(row: TemplateFieldSummary): boolean {
  return typeof row.fits === "boolean" ? row.fits : !row.overset;
}

/** The places a field's value goes to; one for a single frame. */
export function targetsOf(row: TemplateFieldSummary): readonly FieldTarget[] {
  return row.targets ?? [];
}

/** Whether the field goes to more than one place. */
export function hasSeveralTargets(row: TemplateFieldSummary): boolean {
  return targetsOf(row).length > 1;
}

/** The places where the value does not fit, in the field's order. */
export function unfitTargets(row: TemplateFieldSummary): FieldTarget[] {
  return targetsOf(row).filter((t) => !t.fits);
}

/** The remedies the author approves that would let `target` take the
 *  value, in the author's order: each is offered where it is not in force
 *  already. */
export function remediesFor(
  row: TemplateFieldSummary,
  target: FieldTarget,
): Remedy[] {
  const approved = (row.field.constraints?.remedies ?? []) as Remedy[];
  return approved.filter((r) => !sameRemedy(r, target.remedy ?? null));
}

export function sameRemedy(a: Remedy | null, b: Remedy | null): boolean {
  if (a === null || b === null) return a === b;
  return a.kind === b.kind && a.lines === b.lines;
}

/** How a target is named to the customer: the author's word for where it
 *  is, else its page's. */
export function placeName(
  target: FieldTarget,
  index: number,
): { place: string } | { page: string } | { index: number } {
  if (target.place) return { place: target.place };
  if (target.pageName) return { page: target.pageName };
  return { index: index + 1 };
}
