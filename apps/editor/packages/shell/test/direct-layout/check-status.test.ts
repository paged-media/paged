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

// The shelf's check status (layout/direct/check-status.ts; the brief's
// 07.11, as far as today's state goes): what the layout checks found and
// when, "not checked" before the first check, the result taken away by an
// edit until the next check, and the last export's findings left out.

import { describe, expect, test } from "bun:test";

import type { PublicationIssue } from "../../src/state/publication-issues";
import { checkStatusOf } from "../../src/layout/direct/check-status";

const issue = (
  kind: PublicationIssue["kind"],
  severity: PublicationIssue["severity"],
  n = 0,
): PublicationIssue => ({ id: `${kind}:${n}`, kind, severity, label: kind });

describe("the shelf's check status", () => {
  const at = 1_000_000;
  test("before the first check it says so, never 'no issues'", () => {
    expect(
      checkStatusOf({
        issues: [],
        checkedAt: null,
        checks: 0,
        editedAfter: null,
        now: at,
      }).tone,
    ).toBe("unchecked");
  });

  test("a check's result and its age", () => {
    const status = checkStatusOf({
      issues: [issue("overset", "warning"), issue("missing-link", "error")],
      checkedAt: at,
      checks: 1,
      editedAfter: null,
      now: at + 2 * 60_000 + 5_000,
    });
    expect(status).toEqual({
      tone: "error",
      errors: 1,
      warnings: 1,
      minutesAgo: 2,
    });
  });

  test("an edit after a check takes its result away until the next check; the counts stay as the previous result", () => {
    const base = {
      issues: [] as PublicationIssue[],
      checkedAt: at,
      now: at,
    };
    expect(checkStatusOf({ ...base, checks: 3, editedAfter: 3 }).tone).toBe(
      "stale",
    );
    expect(checkStatusOf({ ...base, checks: 4, editedAfter: 3 }).tone).toBe(
      "clear",
    );
    const stale = checkStatusOf({
      ...base,
      issues: [issue("overset", "warning")],
      checks: 3,
      editedAfter: 3,
    });
    expect(stale).toMatchObject({ tone: "stale", warnings: 1 });
  });

  test("the last export's findings are no layout result", () => {
    expect(
      checkStatusOf({
        issues: [issue("output-standard", "error")],
        checkedAt: at,
        checks: 1,
        editedAfter: null,
        now: at,
      }),
    ).toEqual({ tone: "clear", errors: 0, warnings: 0, minutesAgo: 0 });
  });
});
