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

// What one open document started and the engine answers late, behind
// another (editor ADR 1250, decision 3; stop-releases R05 and R07 across
// documents): the result is the first document's, the second shows nothing
// of it, and the first has it when the user comes back. And documents that
// open and close leave nothing behind.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { listDocuments } from "@paged-media/client";
import {
  documentRecordOf,
  documentSessionsOf,
  PAGED_FILE_OPEN_IDML,
  PerDocument,
  readCheckView,
} from "@paged-media/shell";
import { headlessEngineModule } from "@paged-media/test-kit/headless";

import { PreflightPanel } from "../../src/panels/output/preflight-panel";
import { action } from "../panels/support/cockpit";
import { checksDocument, interBytes, OVERSET } from "../panels/support/checks";
import {
  countingHandle,
  disposeFileShell,
  mountFileShell,
  settle,
  type FileShell,
} from "./support/file-shell";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  disposeFileShell();
});

const tab = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-dl-document-tab]")].find(
    (t) => t.textContent === name,
  )!;

async function show(name: string) {
  await act(async () => {
    fireEvent.click(tab(name));
  });
  await settle();
}

const sessionOf = (s: FileShell, name: string) =>
  documentSessionsOf(s.scope).byKey(tab(name).dataset.dlDocumentTab!)!;

/** Hold back what is sent to the engine of the kinds `late` names, until
 *  the function it answers is called: those requests are answered late. */
function holdBack(s: FileShell, late: RegExp): () => Promise<void> {
  const { engine } = s;
  const post = engine.postMessage.bind(engine);
  const held: unknown[] = [];
  engine.postMessage = (data: unknown) => {
    const { kind, msg } = data as { kind: string; msg?: { kind: string } };
    if (late.test(msg?.kind ?? kind)) held.push(data);
    else post(data);
  };
  return async () => {
    expect(held.length).toBeGreaterThan(0);
    engine.postMessage = post;
    await act(async () => {
      for (const data of held) post(data);
    });
    for (let i = 0; i < 4; i++) await settle();
  };
}

function Preflight() {
  return (
    <PerDocument>
      <PreflightPanel />
    </PerDocument>
  );
}

const status = () =>
  document
    .querySelector("[data-check-header]")
    ?.getAttribute("data-check-status");
const findings = () =>
  document.querySelectorAll("[data-preflight-finding]").length;

describe("a late answer is its own document's", () => {
  test("DL-R05 across documents: a check begun in A ends behind B, B shows none of it, and A has its findings", async () => {
    const s = await mountFileShell({ several: true, children: <Preflight /> });
    const checks = countingHandle("Checks.idml", checksDocument());
    await s.open(s.b);
    await s.open(checks);
    await act(async () => {
      await s.live().client.registerFont("Inter", interBytes());
      await s.live().client.mutate(OVERSET);
    });
    await settle();
    expect(findings()).toBe(0);

    const release = holdBack(s, /^exportPdf/);
    await act(async () => action(document.body, "run-validation").click());
    await show("B");
    expect(status()).toBe("unchecked");
    await release();
    expect(status()).toBe("unchecked");
    expect(findings()).toBe(0);

    const a = sessionOf(s, "Checks");
    expect(readCheckView(a.scope, "pdf").status).toBe("current");
    await show("Checks");
    expect(status()).toBe("current");
    expect(findings()).toBeGreaterThan(0);
  });

  test("pictures of A's pages that come after B is on screen are A's", async () => {
    const s = await mountFileShell({ several: true });
    const release = holdBack(s, /^requestSnapshot/);
    // An open ends with its last picture, so neither is waited for.
    const opening: Promise<unknown>[] = [];
    for (const file of [s.a, s.b]) {
      s.answerOpenPicker(file);
      await act(async () => {
        opening.push(s.registries.commands.invoke(PAGED_FILE_OPEN_IDML));
      });
      await settle();
    }
    const pictures = (name: string) => {
      let count = 0;
      documentRecordOf(sessionOf(s, name).scope).setSnapshots((held) => {
        count = held.size;
        return held;
      });
      return count;
    };
    expect([pictures("A"), pictures("B")]).toEqual([0, 0]);
    await release();
    await act(async () => void (await Promise.all(opening)));
    expect([pictures("A"), pictures("B")]).toEqual([1, 2]);
  });
});

describe("documents that open and close", () => {
  test("leave the engine with the document that stays, and its memory does not grow", async () => {
    const s = await mountFileShell({ several: true });
    await s.open(s.a);
    const engine = await headlessEngineModule();
    const cycle = async () => {
      await s.open(s.b);
      const sessions = documentSessionsOf(s.scope);
      await act(() => sessions.drop(sessions.snapshot().active.key));
      await settle();
    };
    for (let i = 0; i < 5; i++) await cycle();
    const before = engine.memoryBytes();
    for (let i = 0; i < 20; i++) await cycle();
    expect(engine.memoryBytes() - before).toBeLessThan(4 * 1024 * 1024);
    expect((await listDocuments(s.client)).docs).toHaveLength(1);
    expect(documentSessionsOf(s.scope).snapshot().open).toHaveLength(1);
    expect(await s.pageCount()).toBe(1);
    // Twenty-five documents opened and closed: more than the default
    // thirty seconds on a loaded runner.
  }, 120_000);
});
