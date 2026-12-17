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

// What the shelf says about the layout checks (the brief's 07.11), as far
// as today's state goes. The publication's own reads (links, overset
// stories, fonts, images, import losses; state/publication-issues.ts) are
// placed again after every edit: they are the layout check. The shelf
// says what they found and when, takes the result away the moment an edit
// lands (until the reads are placed again), keeps the previous counts
// labelled as previous, and never claims anything about an exported PDF:
// the last export's own findings (`output-standard`) are not a layout
// result and are left to Publication health.
//
// What this does not do yet: name the job a check ran against (profile,
// range, data set, link state) and the revision it checked. That is the
// CheckResult store's (Direct Layout plan §3, track PN), which replaces
// this reading.

import { defineMessages } from "@paged-media/strings";

import type { PublicationIssue } from "../../state/publication-issues";

export const STATUS = defineMessages("shell.directLayout.status", {
  layoutChecks: "Layout checks",
  clear: "No layout issues",
  errors: "{count, plural, one {# error} other {# errors}}",
  warnings: "{count, plural, one {# warning} other {# warnings}}",
  unchecked: "Not checked",
  stale: "Changed since check",
  checkedNow: "checked just now",
  checkedMinutes:
    "{count, plural, one {checked # minute ago} other {checked # minutes ago}}",
  checkedHours:
    "{count, plural, one {checked # hour ago} other {checked # hours ago}}",
  staleDetail: "The document changed after this check. Results need updating.",
  previous: "Previous results: {result}",
  pdf: "The exported PDF needs its own check.",
});

export type CheckTone = "unchecked" | "stale" | "error" | "warning" | "clear";

export interface CheckStatus {
  readonly tone: CheckTone;
  /** The layout result's errors and warnings (also while stale: the
   *  previous result). */
  readonly errors: number;
  readonly warnings: number;
  /** Whole minutes since the check, or null before the first. */
  readonly minutesAgo: number | null;
}

/** The status the shelf shows. `editedAfter` is the check count an edit
 *  landed after (null: none since mounting); the result is stale while no
 *  check has followed it. */
export function checkStatusOf(input: {
  readonly issues: readonly PublicationIssue[];
  readonly checkedAt: number | null;
  readonly checks: number;
  readonly editedAfter: number | null;
  readonly now: number;
}): CheckStatus {
  const layout = input.issues.filter((i) => i.kind !== "output-standard");
  const errors = layout.filter((i) => i.severity === "error").length;
  const warnings = layout.filter((i) => i.severity === "warning").length;
  const minutesAgo =
    input.checkedAt === null
      ? null
      : Math.max(0, Math.floor((input.now - input.checkedAt) / 60_000));
  const tone: CheckTone =
    input.checkedAt === null
      ? "unchecked"
      : input.editedAfter !== null && input.editedAfter >= input.checks
        ? "stale"
        : errors > 0
          ? "error"
          : warnings > 0
            ? "warning"
            : "clear";
  return { tone, errors, warnings, minutesAgo };
}
