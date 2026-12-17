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

// The Preflight check's runs (the Direct Layout plan, track PP, R05
// interim): every run is stamped with its token, the document and its
// revision, so a late reply cannot overwrite the current result, an edit
// after a check reads "Changed since check" at once, and an export of a
// page range or another standard never replaces a check of the whole
// document. A fake client stands for the engine: what is judged is the
// client's document id, its edit mark and its replies.

import { describe, expect, test } from "bun:test";

import type {
  CanvasClient,
  PreflightFinding,
  WorkerToMain,
} from "@paged-media/client";
import { createEditorScope, type PdfExportJob } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  beginCheck,
  readPreflightFindings,
  recordCheck,
  recordExportResult,
} from "../../../src/panels/cockpit/preflight-findings";

interface FakeClient {
  client: CanvasClient;
  /** A reply that changes the document: the edit mark moves first, as
   *  the client counts it before its subscribers hear it. */
  edit(): void;
  /** Another document loads. */
  load(docId: string): void;
}

function fakeClient(docId = "doc-1"): FakeClient {
  const listeners = new Set<(msg: WorkerToMain) => void>();
  const state = { docId, editMark: 0 };
  const emit = (msg: unknown) => {
    for (const l of [...listeners]) l(msg as WorkerToMain);
  };
  const client = {
    get openDocument() {
      return state.docId;
    },
    get editMark() {
      return state.editMark;
    },
    subscribe(listener: (msg: WorkerToMain) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as CanvasClient;
  return {
    client,
    edit() {
      state.editMark += 1;
      emit({ kind: "mutationApplied", seq: 0, payload: {} });
    },
    load(next) {
      state.docId = next;
      emit({ kind: "documentLoaded", seq: 0, payload: { docId: next } });
    },
  };
}

const finding = (code: string, pageIndex = 0): PreflightFinding =>
  ({
    code,
    severity: "warning",
    message: code,
    pageIndex,
  }) as PreflightFinding;

const codes = (scope: ReturnType<typeof createEditorScope>) =>
  (readPreflightFindings(scope).findings ?? []).map((f) => f.code);

/** A dialog export's event, stamped as the dialog stamps it. */
function dialogExport(
  scope: ReturnType<typeof createEditorScope>,
  fake: FakeClient,
  run: number,
  job: Pick<PdfExportJob, "standard" | "pageFrom" | "pageTo">,
  findings: PreflightFinding[],
): void {
  const stamp = {
    docId: fake.client.openDocument,
    editMark: fake.client.editMark,
  };
  recordExportResult(scope, {
    findings,
    diagnostics: [],
    job: { run, ...stamp, ...job, settled: stamp },
  });
}

describe("Preflight check runs: a late reply", () => {
  test("a late result after a newer run landed is dropped", () => {
    covers("panel:paged.preflight");
    const scope = createEditorScope();
    const fake = fakeClient();
    const first = beginCheck(scope, fake.client);
    const second = beginCheck(scope, fake.client);
    expect(second.run).toBeGreaterThan(first.run);
    expect(recordCheck(scope, second, { findings: [finding("newer")] })).toBe(
      true,
    );
    // The first run's reply arrives last: it cannot overwrite the newer one.
    expect(
      recordCheck(scope, first, {
        findings: [finding("older"), finding("older")],
      }),
    ).toBe(false);
    expect(codes(scope)).toEqual(["newer"]);
    expect(readPreflightFindings(scope).checked?.run).toBe(second.run);
  });

  test("a result is dropped while a newer run of the same check is in flight", () => {
    covers("panel:paged.preflight");
    const scope = createEditorScope();
    const fake = fakeClient();
    const first = beginCheck(scope, fake.client);
    beginCheck(scope, fake.client);
    expect(recordCheck(scope, first, { findings: [finding("older")] })).toBe(
      false,
    );
    expect(readPreflightFindings(scope).findings).toBeNull();
    expect(readPreflightFindings(scope).runCount).toBe(0);
  });

  test("a result for a document that is no longer open is dropped", () => {
    covers("panel:paged.preflight");
    const scope = createEditorScope();
    const fake = fakeClient("doc-1");
    const run = beginCheck(scope, fake.client);
    fake.load("doc-2");
    expect(recordCheck(scope, run, { findings: [finding("doc-1")] })).toBe(
      false,
    );
    expect(readPreflightFindings(scope).findings).toBeNull();
  });

  test("a document load drops the kept results", () => {
    covers("panel:paged.preflight");
    const scope = createEditorScope();
    const fake = fakeClient("doc-1");
    recordCheck(scope, beginCheck(scope, fake.client), {
      findings: [finding("a")],
    });
    expect(codes(scope)).toEqual(["a"]);
    fake.load("doc-2");
    expect(readPreflightFindings(scope)).toMatchObject({
      findings: null,
      runCount: 0,
      checked: null,
      stale: false,
    });
  });
});

describe("Preflight check runs: Changed since check", () => {
  test("an edit after a clean check marks it stale at once, with the revision it checked", () => {
    covers("panel:paged.preflight");
    const scope = createEditorScope();
    const fake = fakeClient();
    fake.edit();
    const run = beginCheck(scope, fake.client);
    recordCheck(scope, run, { findings: [] });
    expect(readPreflightFindings(scope)).toMatchObject({
      findings: [],
      stale: false,
      runCount: 1,
    });
    expect(readPreflightFindings(scope).checked?.editMark).toBe(1);
    // One edit, no new run: the clean result no longer holds.
    fake.edit();
    expect(readPreflightFindings(scope)).toMatchObject({
      findings: [],
      stale: true,
    });
    expect(readPreflightFindings(scope).checked?.editMark).toBe(1);
    // A recheck against the current revision is current again.
    recordCheck(scope, beginCheck(scope, fake.client), { findings: [] });
    expect(readPreflightFindings(scope).stale).toBe(false);
    expect(readPreflightFindings(scope).checked?.editMark).toBe(2);
  });

  test("an edit while the check runs makes its result stale when it lands", () => {
    covers("panel:paged.preflight");
    const scope = createEditorScope();
    const fake = fakeClient();
    const run = beginCheck(scope, fake.client);
    fake.edit();
    expect(recordCheck(scope, run, { findings: [] })).toBe(true);
    expect(readPreflightFindings(scope).stale).toBe(true);
  });
});

describe("Preflight check runs: an export of part of the document", () => {
  test("a partial export does not clear a full check's findings", () => {
    covers("panel:paged.preflight");
    const scope = createEditorScope();
    const fake = fakeClient();
    recordCheck(scope, beginCheck(scope, fake.client), {
      findings: [finding("missing-link", 0), finding("low-res", 3)],
    });
    // File ▸ Export PDF… of page 2 alone finds nothing: the whole
    // document's findings stay, the range's result is kept beside them.
    dialogExport(
      scope,
      fake,
      100,
      {
        standard: "pdf17",
        pageFrom: 1,
        pageTo: 1,
      },
      [],
    );
    expect(codes(scope)).toEqual(["missing-link", "low-res"]);
    const partial = readPreflightFindings(scope).partial;
    expect(partial?.findings).toEqual([]);
    expect(partial?.run).toMatchObject({ pageFrom: 1, pageTo: 1 });
    // Another standard over every page is not the check either.
    dialogExport(
      scope,
      fake,
      101,
      {
        standard: "pdfx4",
        pageFrom: null,
        pageTo: null,
      },
      [finding("x4-only")],
    );
    expect(codes(scope)).toEqual(["missing-link", "low-res"]);
    expect(readPreflightFindings(scope).partial?.run.standard).toBe("pdfx4");
  });

  test("an export of the whole document at the check's standard is a check", () => {
    covers("panel:paged.preflight");
    const scope = createEditorScope();
    const fake = fakeClient();
    recordCheck(scope, beginCheck(scope, fake.client), {
      findings: [finding("old")],
    });
    dialogExport(
      scope,
      fake,
      200,
      {
        standard: "pdf17",
        pageFrom: null,
        pageTo: null,
      },
      [],
    );
    expect(codes(scope)).toEqual([]);
    expect(readPreflightFindings(scope).partial).toBeNull();
  });

  test("with no full check, a partial export's findings show, with their scope", () => {
    covers("panel:paged.preflight");
    const scope = createEditorScope();
    const fake = fakeClient();
    beginCheck(scope, fake.client); // wires the client; its reply never comes
    dialogExport(
      scope,
      fake,
      300,
      {
        standard: "pdf17",
        pageFrom: 2,
        pageTo: 4,
      },
      [finding("range")],
    );
    expect(codes(scope)).toEqual(["range"]);
    expect(readPreflightFindings(scope).checked).toMatchObject({
      pageFrom: 2,
      pageTo: 4,
    });
  });
});
