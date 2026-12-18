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

// The words for which matches a change takes and which it passes by (the
// brief's 17.06; the engine's reasons, engine ADR 1390): the results panel's
// line under the list and the Replace all review's. A module of its own so
// neither loads the other.

import type { FindHit } from "@paged-media/client";
import { defineMessages, type Strings } from "@paged-media/strings";

import { eligibility, SKIP_REASONS, type SkipReason } from "./find-model";

export const W = defineMessages("app.findEligibility", {
  locked: "Locked",
  hidden: "Hidden",
  parent: "Master page",
  overset: "Overset",
  countLocked: "{count} locked",
  countHidden: "{count} hidden",
  countParent: "{count} on a master page",
  countOverset: "{count} overset",
  listTwo: "{first} and {second}",
  listMore: "{rest}, {next}",
  editable: "{count} editable here.",
  allEditable:
    "{count, plural, one {The match is editable here.} other {All # are editable here.}}",
  review: "Review {list}{count, plural, one { match} other { matches}}.",
  passedBy:
    "Replace passes by {list}{count, plural, one { match} other { matches}}.",
});

export const REASON_LABEL: Record<SkipReason, string> = {
  locked: W.locked,
  hidden: W.hidden,
  parent: W.parent,
  overset: W.overset,
};

const REASON_COUNT: Record<SkipReason, string> = {
  locked: W.countLocked,
  hidden: W.countHidden,
  parent: W.countParent,
  overset: W.countOverset,
};

/** "1 locked, 1 hidden and 1 overset", or null when nothing is skipped. */
function skippedList(
  strings: Strings,
  hits: readonly Pick<FindHit, "skip">[],
): { list: string; count: number } | null {
  const c = eligibility(hits);
  const parts = SKIP_REASONS.filter((r) => c[r] > 0).map((r) =>
    strings.t(REASON_COUNT[r], { count: c[r] }),
  );
  if (parts.length === 0) return null;
  let list = parts[0]!;
  if (parts.length > 1) {
    let rest = parts[0]!;
    for (const next of parts.slice(1, -1))
      rest = strings.t(W.listMore, { rest, next });
    list = strings.t(W.listTwo, { first: rest, second: parts.at(-1)! });
  }
  return { list, count: hits.length - c.editable };
}

/** "5 editable here. Review 1 locked, 1 hidden and 1 overset match." */
export function eligibilityLine(
  strings: Strings,
  hits: readonly Pick<FindHit, "skip">[],
): string {
  const editable = eligibility(hits).editable;
  const skipped = skippedList(strings, hits);
  if (!skipped) return strings.t(W.allEditable, { count: editable });
  return `${strings.t(W.editable, { count: editable })} ${strings.t(
    W.review,
    skipped,
  )}`;
}

/** "Replace passes by 1 locked, 1 hidden and 1 overset match.", or null. */
export function passedByLine(
  strings: Strings,
  hits: readonly Pick<FindHit, "skip">[],
): string | null {
  const skipped = skippedList(strings, hits);
  return skipped ? strings.t(W.passedBy, skipped) : null;
}
