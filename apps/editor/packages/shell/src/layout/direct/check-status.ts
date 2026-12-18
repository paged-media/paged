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

// What the shelf says about the layout checks (the brief's 07.11): the
// layout check's result in the check-result store (state/check-results.ts;
// the reads of links, overset stories, fonts and images, run after edits by
// the canvas app). The shelf states what was checked, over which pages and
// revision and when; takes the result away the moment an edit lands (the
// store's "Changed since check"), keeps the previous counts labelled as
// previous, and never claims anything about an exported PDF: that is the
// PDF check's, which Preflight and Health state.

import { defineMessages } from "@paged-media/strings";

import type { CheckView } from "../../state/check-results";

export const STATUS = defineMessages("shell.directLayout.status", {
  layoutChecks: "Layout checks",
  clear: "No layout issues",
  errors: "{count, plural, one {# error} other {# errors}}",
  warnings: "{count, plural, one {# warning} other {# warnings}}",
  unchecked: "Not checked",
  stale: "Changed since check",
  failed: "Check failed",
  lastCompleted: "Last completed check",
  coverage: "Coverage · {pages}",
  revision: "Revision {revision}",
  checkedNow: "checked just now",
  checkedMinutes:
    "{count, plural, one {checked # minute ago} other {checked # minutes ago}}",
  checkedHours:
    "{count, plural, one {checked # hour ago} other {checked # hours ago}}",
  staleDetail:
    "The document changed in revision {revision}, after this check. Results need updating.",
  previous: "Previous results: {result}",
  pdf: "The exported PDF still needs its own verification.",
});

export type CheckTone =
  "unchecked" | "stale" | "failed" | "error" | "warning" | "clear";

export interface CheckStatus {
  readonly tone: CheckTone;
  /** The layout result's errors and warnings (also while stale: the
   *  previous result). */
  readonly errors: number;
  readonly warnings: number;
  /** Whole minutes since the check, or null before the first. */
  readonly minutesAgo: number | null;
  /** The revision the result describes, and the one an edit moved to. */
  readonly revision: number | null;
  readonly now: number | null;
}

/** The status the shelf shows, from the layout check's view. */
export function checkStatusOf(view: CheckView, now: number): CheckStatus {
  const findings = view.result?.findings ?? [];
  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.filter((f) => f.severity === "warning").length;
  const at = view.result?.at ?? null;
  const minutesAgo =
    at === null ? null : Math.max(0, Math.floor((now - at) / 60_000));
  const tone: CheckTone =
    view.status === "failed"
      ? "failed"
      : view.result === null
        ? "unchecked"
        : view.status === "changed"
          ? "stale"
          : errors > 0
            ? "error"
            : warnings > 0
              ? "warning"
              : "clear";
  return {
    tone,
    errors,
    warnings,
    minutesAgo,
    revision: view.result?.revision ?? null,
    now: view.now?.revision ?? null,
  };
}
