/*
 * This file is part of paged (https://paged.media).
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

import { describe, expect, it } from "bun:test";

import { isNoDocument, policyRefusal, refusalWords } from "../src/index.ts";

/** The contract's typed refusal (plugin-api wire.d.ts `WorkerError`). */
const error = {
  kind: "notPermitted",
  details: { permission: "text.edit", target: "story u12" },
};
const want = { permission: "text.edit", target: "story u12" };

/** `host.document.mutate`'s answer: the `mutationFailed` payload. */
const outcome = { applied: false, error: { error } };

describe("policyRefusal", () => {
  it("reads the bare error and a mutate outcome", () => {
    expect(policyRefusal(error)).toEqual(want);
    expect(policyRefusal({ error })).toEqual(want);
    expect(policyRefusal(outcome)).toEqual(want);
    // A host that hands the error over unwrapped.
    expect(policyRefusal({ applied: false, error })).toEqual(want);
  });

  it("reads a host.objects write result by its outcome, and by its reason alone", () => {
    const reason = JSON.stringify(outcome.error);
    expect(
      policyRefusal({
        applied: false,
        code: "failed",
        reason,
        undoSteps: 0,
        outcome,
      }),
    ).toEqual(want);
    expect(policyRefusal({ applied: false, reason, undoSteps: 0 })).toEqual(
      want,
    );
  });

  it("reads the error's JSON inside a lane's reason text, and inside an Error", () => {
    const json = JSON.stringify(outcome.error);
    expect(policyRefusal(`the host refused the apply: ${json}`)).toEqual(want);
    expect(policyRefusal(`a {brace} first, then ${json}`)).toEqual(want);
    expect(policyRefusal(new Error(`rejected by engine: ${json}`))).toEqual(
      want,
    );
    expect(policyRefusal(new Error("wrapped", { cause: outcome }))).toEqual(
      want,
    );
    // Encoded twice: a reason inside a reason.
    expect(
      policyRefusal(JSON.stringify({ reason: `refused: ${json}` })),
    ).toEqual(want);
  });

  it("is null for another refusal, for no refusal, and for Rust Debug text", () => {
    expect(policyRefusal(null)).toBeNull();
    expect(policyRefusal(undefined)).toBeNull();
    expect(policyRefusal({ applied: true, createdId: null })).toBeNull();
    expect(
      policyRefusal({
        applied: false,
        error: {
          error: { kind: "locked", details: { node: "u3", action: "move" } },
        },
      }),
    ).toBeNull();
    expect(
      policyRefusal({
        applied: false,
        error: { error: { kind: "notImplemented", details: { what: "x" } } },
      }),
    ).toBeNull();
    // A gesture's refusal names an element, not a target: not this one.
    expect(
      policyRefusal({
        kind: "notPermitted",
        details: {
          id: { kind: "rectangle", id: "u3" },
          permission: "item.move",
        },
      }),
    ).toBeNull();
    expect(policyRefusal("the field is not written")).toBeNull();
    expect(policyRefusal("{ not json }")).toBeNull();
    // The Debug print is not read: no path delivers only that since
    // engine ADR 1001.
    expect(
      policyRefusal(
        'batch child 0 failed: NotPermitted { permission: "text.edit", target: "story u12" }',
      ),
    ).toBeNull();
  });

  it("reads the engine's sentence, without the operation's name", () => {
    const error = {
      kind: "notImplemented",
      details: { what: "makeBlend: a and b: an open path does not blend" },
    };
    for (const value of [
      error,
      { error },
      { applied: false, error: { error } },
    ])
      expect(refusalWords(value)).toBe("a and b: an open path does not blend");
    expect(
      refusalWords({ kind: "locked", details: { node: "u3" } }),
    ).toBeNull();
    expect(refusalWords(null)).toBeNull();
  });

  it("tells that no document is open, however it is wrapped", () => {
    const error = { kind: "noDocument" };
    expect(isNoDocument(new Error("no", { cause: { error } }))).toBe(true);
    expect(isNoDocument(JSON.stringify({ error }))).toBe(true);
    expect(isNoDocument({ error: { kind: "locked" } })).toBe(false);
    expect(isNoDocument(null)).toBe(false);
  });

  it("stops at a cycle", () => {
    const loop: Record<string, unknown> = { applied: false };
    loop.error = loop;
    expect(policyRefusal(loop)).toBeNull();
  });
});
