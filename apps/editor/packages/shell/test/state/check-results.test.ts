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

// The check-result store (Direct Layout plan §3): a result keeps its job,
// its revision and its findings; "Changed since check" is computed from the
// revision and the job; a late reply is dropped unless its job and
// revision match and no newer run of the job started; a narrower check is
// kept apart from the full one; a failed run never restores an earlier
// success. A fake client stands for the engine: its document, its revision
// and the replies that move it.

import { describe, expect, test } from "bun:test";

import type {
  ElementId,
  PreflightFinding,
  WorkerToMain,
} from "@paged-media/client";

import {
  attachCheckResults,
  beginCheckRun,
  checkJob,
  failCheckRun,
  narrowerThan,
  nextIssueIndex,
  readCheckView,
  recordCheckRun,
  sameJob,
  setActiveCheckJob,
  wireCheckJob,
  type CheckClient,
  type CheckFinding,
} from "../../src/state/check-results";
import { createEditorScope } from "../../src/state/editor-scope";

function fakeClient(docId = "doc-1") {
  const listeners = new Set<(msg: WorkerToMain) => void>();
  const now = { docId, revision: 1 };
  const emit = (msg: unknown) => {
    for (const l of [...listeners]) l(msg as WorkerToMain);
  };
  const client: CheckClient = {
    get documentRevision() {
      return { ...now };
    },
    isCurrent(at) {
      return !!at && at.docId === now.docId && at.revision === now.revision;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as CheckClient;
  return {
    client,
    now,
    /** A reply that changes the document: the revision moves first, as
     *  the client notes it before its subscribers hear it. */
    edit() {
      now.revision += 1;
      emit({ kind: "mutationApplied", seq: 0, payload: {} });
    },
    load(next: string) {
      now.docId = next;
      now.revision = 0;
      emit({ kind: "documentLoaded", seq: 0, payload: { docId: next } });
    },
  };
}

const frame = (id: string) => ({ kind: "textFrame", id }) as ElementId;
const overset = (page: number, item = "u7f"): PreflightFinding =>
  ({
    code: "overset_text",
    severity: "warning",
    message: "Text does not fit",
    pageIndex: page,
    item: frame(item),
  }) as PreflightFinding;

const PRESS = checkJob("pdfx4", {
  name: "Press edition",
  profile: "PSO Coated v3",
});
const PROOF = checkJob("pdf17", { name: "Screen proof" });

function setup() {
  const scope = createEditorScope();
  const fake = fakeClient();
  attachCheckResults(scope, fake.client);
  setActiveCheckJob(scope, "pdf", PRESS);
  return { scope, fake };
}

describe("check results: jobs", () => {
  test("a job is its format, profile, pages and data set; its name is said, not compared", () => {
    expect(sameJob(PRESS, { ...PRESS, name: "Renamed" })).toBe(true);
    expect(sameJob(PRESS, { ...PRESS, profile: null })).toBe(false);
    expect(sameJob(PRESS, { ...PRESS, range: { from: 0, to: 3 } })).toBe(false);
    expect(narrowerThan({ ...PRESS, range: { from: 2, to: 4 } }, PRESS)).toBe(
      true,
    );
    expect(narrowerThan(PROOF, PRESS)).toBe(false);
    expect(
      wireCheckJob("pdf", { ...PRESS, range: { from: 5, to: 16 } }),
    ).toMatchObject({
      kind: "pdf",
      standard: "pdfx4",
      profile: "PSO Coated v3",
      pageFrom: 6,
      pageTo: 17,
    });
  });
});

describe("check results: a result and its revision", () => {
  test("a landed result is current for its job and revision; an edit retires it at once", () => {
    const { scope, fake } = setup();
    const run = beginCheckRun(scope, "pdf", PRESS);
    expect(readCheckView(scope, "pdf").running?.run).toBe(run.run);
    expect(recordCheckRun(scope, run, { findings: [] })).toBe(true);
    let view = readCheckView(scope, "pdf");
    expect(view.status).toBe("current");
    expect(view.result).toMatchObject({ revision: 1, docId: "doc-1" });
    expect(view.running).toBeNull();
    fake.edit();
    view = readCheckView(scope, "pdf");
    expect(view.status).toBe("changed");
    expect(view.changedBy).toBe("edit");
    // The previous result stays, with the revision it described.
    expect(view.result?.revision).toBe(1);
    expect(view.now?.revision).toBe(2);
  });

  test("findings keep their page and the item they are about", () => {
    const { scope } = setup();
    const run = beginCheckRun(scope, "pdf", PRESS);
    recordCheckRun(scope, run, { findings: [overset(6)] });
    const found = readCheckView(scope, "pdf").result!.findings;
    expect(found).toEqual([
      {
        code: "overset_text",
        severity: "warning",
        message: "Text does not fit",
        pageIndex: 6,
        item: frame("u7f"),
      },
    ]);
  });

  test("a load of another document drops every result", () => {
    const { scope, fake } = setup();
    const run = beginCheckRun(scope, "pdf", PRESS);
    recordCheckRun(scope, run, { findings: [] });
    fake.load("doc-2");
    expect(readCheckView(scope, "pdf").status).toBe("unchecked");
  });

  test("a reply for a document no longer open is dropped", () => {
    const { scope, fake } = setup();
    const run = beginCheckRun(scope, "pdf", PRESS);
    fake.load("doc-2");
    expect(recordCheckRun(scope, run, { findings: [] })).toBe(false);
    expect(readCheckView(scope, "pdf").result).toBeNull();
  });

  test("a reply echoing another revision or job than its run asked is dropped", () => {
    const { scope } = setup();
    const run = beginCheckRun(scope, "pdf", PRESS);
    expect(
      recordCheckRun(scope, run, {
        findings: [],
        revision: { docId: "doc-1", revision: 0 },
      }),
    ).toBe(false);
    const again = beginCheckRun(scope, "pdf", PRESS);
    expect(
      recordCheckRun(scope, again, {
        findings: [],
        job: wireCheckJob("pdf", PROOF),
      }),
    ).toBe(false);
    const third = beginCheckRun(scope, "pdf", PRESS);
    expect(
      recordCheckRun(scope, third, {
        findings: [],
        revision: { docId: "doc-1", revision: 1 },
        job: wireCheckJob("pdf", PRESS),
      }),
    ).toBe(true);
  });
});

describe("check results: late replies", () => {
  test("a late reply after a newer run started or landed is dropped", () => {
    const { scope } = setup();
    const first = beginCheckRun(scope, "pdf", PRESS);
    const second = beginCheckRun(scope, "pdf", PRESS);
    expect(recordCheckRun(scope, second, { findings: [overset(6)] })).toBe(
      true,
    );
    expect(recordCheckRun(scope, first, { findings: [] })).toBe(false);
    expect(readCheckView(scope, "pdf").result?.run).toBe(second.run);
  });

  test("a narrower check is kept apart and never replaces the full one", () => {
    const { scope } = setup();
    const full = beginCheckRun(scope, "pdf", PRESS);
    recordCheckRun(scope, full, { findings: [overset(6)] });
    const pages = beginCheckRun(scope, "pdf", {
      ...PRESS,
      range: { from: 2, to: 4 },
    });
    expect(recordCheckRun(scope, pages, { findings: [] })).toBe(true);
    const view = readCheckView(scope, "pdf");
    expect(view.result?.run).toBe(full.run);
    expect(view.result?.findings.length).toBe(1);
    expect(view.status).toBe("current");
    expect(view.partial?.job.range).toEqual({ from: 2, to: 4 });
    // A newer full check retires the partial note.
    const again = beginCheckRun(scope, "pdf", PRESS);
    recordCheckRun(scope, again, { findings: [] });
    expect(readCheckView(scope, "pdf").partial).toBeNull();
  });
});

describe("check results: the job", () => {
  test("another job: the result reads changed, as previous results; a failure is never covered by an earlier pass", () => {
    const { scope } = setup();
    const pass = beginCheckRun(scope, "pdf", PRESS);
    recordCheckRun(scope, pass, { findings: [] });
    expect(readCheckView(scope, "pdf").status).toBe("current");
    // The standard changes: the pass is no longer about this job.
    setActiveCheckJob(scope, "pdf", PROOF);
    let view = readCheckView(scope, "pdf");
    expect(view.status).toBe("changed");
    expect(view.changedBy).toBe("job");
    expect(view.result?.job.format).toBe("pdfx4");
    // The next check fails: failure, never the earlier pass as current.
    const failing = beginCheckRun(scope, "pdf", PROOF);
    expect(failCheckRun(scope, failing, "the export failed")).toBe(true);
    view = readCheckView(scope, "pdf");
    expect(view.status).toBe("failed");
    expect(view.failure?.reason).toBe("the export failed");
    // Back to the press job: its own result is there, still for rev 1.
    setActiveCheckJob(scope, "pdf", PRESS);
    expect(readCheckView(scope, "pdf").status).toBe("current");
  });

  test("a failure older than a newer run of the job is not shown", () => {
    const { scope } = setup();
    const old = beginCheckRun(scope, "pdf", PRESS);
    const newer = beginCheckRun(scope, "pdf", PRESS);
    recordCheckRun(scope, newer, { findings: [] });
    expect(failCheckRun(scope, old, "late failure")).toBe(false);
    expect(readCheckView(scope, "pdf").status).toBe("current");
  });
});

describe("check results: Next issue", () => {
  test("walks the findings that can be opened, wrapping round", () => {
    const f = (item: string | null, page: number | null): CheckFinding => ({
      code: "x",
      severity: "warning",
      message: "x",
      pageIndex: page,
      item: item ? frame(item) : null,
    });
    const list = [f(null, null), f("a", 2), f(null, 4), f(null, null)];
    expect(nextIssueIndex(list, -1)).toBe(1);
    expect(nextIssueIndex(list, 1)).toBe(2);
    expect(nextIssueIndex(list, 2)).toBe(1);
    expect(nextIssueIndex([f(null, null)], -1)).toBeNull();
  });
});
