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

// The embedded editor's job model (editor ADR 1252): the four gates, the
// tags and what is dropped as stale, the paused submission of a failed
// request, and the proof's id.

import { describe, expect, test } from "bun:test";

import {
  createJobModel,
  proofIdOf,
  proofRevision,
  stableHash,
  valuesHash,
} from "../../../src/embed/job";

function rig() {
  let revision = 10;
  const model = createJobModel({ revision: () => revision });
  return {
    model,
    edit: () => void (revision += 1),
    get revision() {
      return revision;
    },
  };
}

describe("the job model", () => {
  test("a job passes its gates one by one, and becomes active only when told", () => {
    const r = rig();
    r.model.request("A", "card");
    let v = r.model.verification();
    expect(v.active).toBeNull();
    expect(v.requested?.gates.ready).toEqual({ state: "pending" });
    expect(v.submission).toEqual({ open: false, reason: "noJob" });
    r.model.ready();
    r.model.pass("A", "document", "doc-1");
    r.model.pass("A", "values");
    expect(r.model.isActive("A")).toBe(false);
    r.model.activate("A", "doc-1");
    v = r.model.verification();
    expect(v.requested).toBeNull();
    expect(v.active?.jobId).toBe("A");
    expect(v.active?.product).toBe("card");
    expect(v.active?.gates.document).toEqual({
      state: "passed",
      revision: 10,
      id: "doc-1",
    });
    // No proof yet: not ready to submit.
    expect(v.submission).toEqual({ open: false, reason: "notReady" });
    expect(r.model.tag()).toEqual({ jobId: "A", revision: 10 });
  });

  test("a proof is of one revision: an edit makes it stale, and a late check is dropped", () => {
    const r = rig();
    r.model.ready();
    r.model.request("A");
    r.model.pass("A", "document");
    r.model.pass("A", "values");
    r.model.activate("A", "d");
    const early = r.model.proofStarted("d")!;
    r.edit();
    const late = r.model.proofStarted("d")!;
    expect(r.model.proofSettled(late, { proofId: "p11" })).toBe(true);
    expect(r.model.currentProof()).toBe("p11");
    expect(r.model.verification().submission).toEqual({ open: true });
    // The check that began at revision 10 settles last: dropped.
    expect(r.model.proofSettled(early, { proofId: "p10" })).toBe(false);
    expect(r.model.currentProof()).toBe("p11");
    // An edit: the proof is stale, and so is a tag taken before it.
    const tag = r.model.tag();
    r.edit();
    expect(r.model.isCurrent(tag)).toBe(false);
    expect(r.model.currentProof()).toBeNull();
    expect(r.model.verification().active?.gates.proof).toEqual({
      state: "stale",
      revision: 11,
      id: "p11",
    });
    expect(r.model.verification().submission).toEqual({
      open: false,
      reason: "proofStale",
    });
  });

  test("a failed request leaves the active job, pauses submission, and Return goes on", () => {
    const r = rig();
    r.model.ready();
    r.model.request("A");
    r.model.pass("A", "document");
    r.model.pass("A", "values");
    r.model.activate("A", "a");
    r.model.proofSettled(r.model.proofStarted("a")!, { proofId: "pa" });
    expect(r.model.verification().submission.open).toBe(true);
    r.model.request("B");
    expect(r.model.verification().submission).toEqual({
      open: false,
      reason: "jobPending",
    });
    r.model.pass("B", "document");
    r.model.fail("B", "values", "refused", [
      { name: "name", problem: "tooLong" },
    ]);
    const v = r.model.verification();
    expect(v.active?.jobId).toBe("A");
    expect(v.requested?.jobId).toBe("B");
    expect(v.requested?.gates.values).toEqual({
      state: "failed",
      reason: "refused",
      problems: [{ name: "name", problem: "tooLong" }],
    });
    expect(v.submission).toEqual({ open: false, reason: "jobFailed" });
    // A proof check of B's never started; A's tag is still A's.
    expect(r.model.tag()?.jobId).toBe("A");
    expect(r.model.returnTo("B")).toBe(false);
    expect(r.model.returnTo("A")).toBe(true);
    expect(r.model.verification().requested).toBeNull();
    expect(r.model.verification().submission.open).toBe(true);
  });

  test("a job that replaces another keeps the old one's last revision", () => {
    const r = rig();
    r.model.ready();
    r.model.request("A");
    r.model.activate("A", "a");
    r.edit();
    r.model.request("B");
    r.model.activate("B", "b");
    r.edit();
    r.edit();
    expect(r.model.status("A")).toMatchObject({ active: false, revision: 11 });
    expect(r.model.status("B")).toMatchObject({ active: true, revision: 13 });
    // A proof ticket of A settles after B is active: dropped.
    expect(
      r.model.proofSettled(
        { jobId: "A", revision: 13, docId: "a" },
        { proofId: "x" },
      ),
    ).toBe(false);
  });

  test("the proof id is document, revision, values, pages and product", () => {
    const base = {
      docId: "doc-1",
      revision: 12,
      values: valuesHash([
        { name: "name", value: { kind: "text", text: "Ada" } },
      ]),
      pages: ["p1", "p2"],
      product: "card",
    };
    const id = proofIdOf(base);
    expect(id.startsWith("proof:doc-1/r12/v")).toBe(true);
    expect(proofRevision(id)).toBe(12);
    for (const change of [
      { docId: "doc-2" },
      { revision: 13 },
      { values: valuesHash([{ name: "name", value: "Bea" }]) },
      { pages: ["p1"] },
      { product: "flyer" },
    ])
      expect(proofIdOf({ ...base, ...change })).not.toBe(id);
    expect(proofIdOf({ ...base })).toBe(id);
    // The values hash ignores order, not content.
    expect(
      valuesHash([
        { name: "a", value: 1 },
        { name: "b", value: 2 },
      ]),
    ).toBe(
      valuesHash([
        { name: "b", value: 2 },
        { name: "a", value: 1 },
      ]),
    );
    expect(stableHash({ x: [1, { b: 2, a: 1 }] })).toBe(
      stableHash({ x: [1, { a: 1, b: 2 }] }),
    );
  });
});
