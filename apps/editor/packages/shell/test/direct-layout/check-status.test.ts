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
// 07.11): the layout check's view in the check-result store, read as the
// shelf states it: "not checked" before the first check, the result and
// its age, the result taken away by an edit until a check of the new
// revision lands (the counts kept as the previous result), and a failed
// check that never brings back an earlier pass.

import { describe, expect, test } from "bun:test";

import { checkStatusOf } from "../../src/layout/direct/check-status";
import {
  checkJob,
  type CheckFinding,
  type CheckView,
} from "../../src/state/check-results";

const finding = (severity: "error" | "warning"): CheckFinding => ({
  code: severity,
  severity,
  message: severity,
  pageIndex: 0,
  item: null,
});

const at = 1_000_000;
const job = checkJob("layout");
const view = (over: Partial<CheckView>): CheckView => ({
  kind: "layout",
  job,
  status: "unchecked",
  changedBy: null,
  result: null,
  running: null,
  failure: null,
  partial: null,
  now: { docId: "d", revision: 4 },
  ...over,
});
const result = (findings: CheckFinding[], revision = 4) => ({
  run: 1,
  kind: "layout" as const,
  job,
  docId: "d",
  revision,
  at,
  findings,
  diagnostics: [],
});

describe("the shelf's check status", () => {
  test("before the first check it says so, never 'no issues'", () => {
    expect(checkStatusOf(view({}), at).tone).toBe("unchecked");
  });

  test("a check's result, its revision and its age", () => {
    const status = checkStatusOf(
      view({
        status: "current",
        result: result([finding("warning"), finding("error")]),
      }),
      at + 2 * 60_000 + 5_000,
    );
    expect(status).toEqual({
      tone: "error",
      errors: 1,
      warnings: 1,
      minutesAgo: 2,
      revision: 4,
      now: 4,
    });
  });

  test("an edit after a check takes its result away until the next; the counts stay as the previous result", () => {
    const stale = checkStatusOf(
      view({
        status: "changed",
        changedBy: "edit",
        result: result([finding("warning")], 3),
      }),
      at,
    );
    expect(stale).toMatchObject({
      tone: "stale",
      warnings: 1,
      revision: 3,
      now: 4,
    });
  });

  test("a failed check never shows the earlier pass as current", () => {
    expect(
      checkStatusOf(
        view({
          status: "failed",
          result: result([]),
          failure: {
            run: { run: 2, kind: "layout", job, at: null, startedAt: at },
            reason: "no",
          },
        }),
        at,
      ).tone,
    ).toBe("failed");
  });
});
