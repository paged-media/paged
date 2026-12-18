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

// The sign-off (editor ADR 1246): every answer a plug-in or the contract
// panel can get, over an engine that answers `paged.signOff` as scripted.

import { describe, expect, test } from "bun:test";

import type { DocumentEntry } from "@paged-media/repository";
import {
  createEditorScope,
  operationFeedbackOf,
  setCurrentLibraryDocument,
  setLibrary,
  type PagedEditor,
} from "@paged-media/shell";

import {
  approvePublication,
  askSignOff,
  currentPagesDigest,
  signaturesOn,
} from "../../../src/contract/sign-off";
import {
  attachSignOffSurface,
  editorPublication,
  pendingSignOff,
  releaseName,
  subscribeSignOff,
  type SignOffAnswer,
} from "../../../src/contract/sign-off-state";
import { CONTRACT_LABEL } from "../../../src/contract/model";

const ENTRY: DocumentEntry = {
  id: "doc-1",
  name: "Annual",
  createdAt: 0,
  updatedAt: 0,
  head: "a".repeat(64),
};
const HEAD = "b".repeat(64);
const SIGNED = {
  status: "approved",
  by: "Ada Reader",
  reasons: [],
  unchecked: ["complete data"],
  otherErrors: ["fonts.missing: Inter"],
  digest: "d",
};

interface Setup {
  contract?: object | null;
  findings?: object[];
  signed?: object;
  library?: boolean;
  releaseFails?: boolean;
  surface?: boolean;
}

function setup(o: Setup = {}) {
  const scope = createEditorScope();
  const calls: string[] = [];
  const scripts: string[] = [];
  if (o.library !== false) {
    setLibrary(scope, {
      save: async (id: string) => {
        calls.push(`save ${id}`);
        return { head: HEAD, changed: true };
      },
      release: async (id: string, name: string, commit: string) => {
        if (o.releaseFails) throw new Error(`a release "${name}" exists`);
        calls.push(`release ${id} ${name} ${commit === HEAD}`);
      },
      checkpoint: async (_: string, __: Uint8Array, meta: object) => {
        calls.push(`checkpoint ${(meta as { name: string }).name}`);
        return meta;
      },
    } as never);
    setCurrentLibraryDocument(scope, ENTRY);
  }
  const contract =
    o.contract === undefined
      ? { approval: { status: "in-review" } }
      : o.contract;
  const paged = {
    scope,
    client: {
      documentMeta: async () => ({
        pluginMetadata: contract
          ? [
              {
                key: CONTRACT_LABEL,
                value: JSON.stringify({ v: 1, data: contract }),
              },
            ]
          : [],
      }),
      exportPaged: async () => new Uint8Array([1]),
      executeScript: async (source: string) => {
        scripts.push(source);
        return {
          output: [
            JSON.stringify(
              source.startsWith("paged.signOff(")
                ? (o.signed ?? SIGNED)
                : { findings: o.findings ?? [] },
            ),
          ],
        };
      },
    },
    document: { handle: { pageCount: 1 } },
  } as unknown as PagedEditor;
  if (o.surface !== false) attachSignOffSurface(scope);
  const answerWith = (answer: SignOffAnswer | null) => {
    const off = subscribeSignOff(scope, () => {
      const pending = pendingSignOff(scope);
      if (!pending) return;
      off();
      pending.answer(answer);
    });
  };
  return { scope, paged, calls, scripts, answerWith };
}

const ANSWER: SignOffAnswer = {
  by: "Ada Reader",
  note: " checked the prices ",
  release: "spring 2027",
};

describe("the sign-off [data.sign-off]", () => {
  test("approved: the engine signs, then the release, then the checkpoint", async () => {
    const s = setup();
    s.answerWith(ANSWER);
    expect(await askSignOff(s.paged, { dataErrors: 0 })).toEqual({
      signedOff: true,
      status: "approved",
      by: "Ada Reader",
      release: { name: "spring-2027", commit: HEAD },
      unchecked: ["complete data"],
      otherErrors: ["fonts.missing: Inter"],
    });
    expect(s.calls).toEqual([
      "save doc-1",
      "release doc-1 spring-2027 true",
      "checkpoint Approved",
    ]);
    const sent = s.scripts.at(-1)!;
    const options = JSON.parse(sent.slice("paged.signOff(".length, -1));
    expect(options).toEqual({
      by: "Ada Reader",
      at: expect.any(Number),
      note: "checked the prices",
      dataErrors: 0,
    });
  });

  test("the question names who asks, the suggestion, who has signed, and the other errors", async () => {
    const s = setup({
      contract: {
        approval: {
          status: "in-review",
          secondPerson: true,
          signatures: [{ by: "Bo", at: 1, digest: "d", verified: false }],
        },
      },
      findings: [
        { rule: "fonts.missing", severity: "error", message: "Inter" },
        { rule: "contract.bleed", severity: "info", message: "fine" },
      ],
    });
    let seen: unknown;
    const off = subscribeSignOff(s.scope, () => {
      const p = pendingSignOff(s.scope);
      if (!p) return;
      off();
      seen = { ...p };
      p.answer(null);
    });
    const door = editorPublication(() => s.paged);
    const r = await door.signOff({ release: "my release", note: "n" }, {
      id: "x.y",
      name: "Data",
    } as never);
    expect(r).toEqual({ signedOff: false, reason: "declined", reasons: [] });
    expect(seen).toMatchObject({
      requester: "Data",
      note: "n",
      release: "my-release",
      secondPerson: true,
      signedBy: ["Bo"],
      otherErrors: ["Inter"],
    });
    expect(s.scripts.some((x) => x.startsWith("paged.signOff("))).toBe(false);
  });

  test("no contract, or a contract the document does not meet: nobody is asked", async () => {
    const none = setup({ contract: null });
    expect(await askSignOff(none.paged)).toEqual({
      signedOff: false,
      reason: "noContract",
      reasons: [],
    });
    const broken = setup({
      findings: [
        { rule: "contract.page", severity: "error", message: "wrong size" },
        { rule: "fonts.missing", severity: "error", message: "Inter" },
      ],
    });
    expect(await askSignOff(broken.paged)).toEqual({
      signedOff: false,
      reason: "blocked",
      reasons: ["wrong size"],
    });
    expect(pendingSignOff(broken.scope)).toBeNull();
  });

  test("the engine has the last word: blocked there signs nothing", async () => {
    const s = setup({
      signed: { ...SIGNED, status: "blocked", reasons: ["contract.page: x"] },
    });
    s.answerWith(ANSWER);
    expect(await askSignOff(s.paged)).toEqual({
      signedOff: false,
      reason: "blocked",
      reasons: ["contract.page: x"],
    });
    expect(s.calls).toEqual([]);
  });

  test("the first of two people: no release, no checkpoint", async () => {
    const s = setup({ signed: { ...SIGNED, status: "awaitingSecond" } });
    s.answerWith(ANSWER);
    expect(await askSignOff(s.paged)).toMatchObject({
      signedOff: true,
      status: "awaitingSecond",
      release: null,
    });
    expect(s.calls).toEqual([]);
  });

  test("a release that cannot be made is said; the approval stands", async () => {
    const s = setup({ releaseFails: true });
    const said: string[] = [];
    const feedback = operationFeedbackOf(s.scope);
    const report = feedback.report.bind(feedback);
    feedback.report = ((r: { outcome: string; reason?: string }) => {
      said.push(`${r.outcome}: ${r.reason ?? ""}`);
      return report(r as never);
    }) as never;
    s.answerWith(ANSWER);
    expect(await askSignOff(s.paged)).toMatchObject({
      signedOff: true,
      status: "approved",
      release: null,
    });
    expect(said).toEqual([
      'blocked: a release "spring-2027" exists',
      "success: ",
    ]);
  });

  test("without a library there is no release to name", async () => {
    const s = setup({ library: false });
    let release: string | null | undefined;
    const off = subscribeSignOff(s.scope, () => {
      const p = pendingSignOff(s.scope);
      if (!p) return;
      off();
      release = p.release;
      p.answer({ ...ANSWER, release: null });
    });
    expect(await askSignOff(s.paged)).toMatchObject({ release: null });
    expect(release).toBeNull();
  });

  test("no dialog: it rejects; a dialog that goes away declines; one question at a time", async () => {
    const bare = setup({ surface: false });
    await expect(askSignOff(bare.paged)).rejects.toThrow("no dialog");
    const detach = attachSignOffSurface(bare.scope);
    const first = askSignOff(bare.paged);
    // Asked in the same breath, before the first question is even up.
    await expect(askSignOff(bare.paged)).rejects.toThrow("another sign-off");
    for (let i = 0; i < 50 && !pendingSignOff(bare.scope); i++)
      await new Promise((r) => setTimeout(r, 0));
    expect(pendingSignOff(bare.scope)).not.toBeNull();
    await expect(askSignOff(bare.paged)).rejects.toThrow("another sign-off");
    detach();
    expect(await first).toMatchObject({ reason: "declined" });
    await expect(
      editorPublication(() => null).signOff({}, {
        id: "a",
        name: "A",
      } as never),
    ).rejects.toThrow("no document");
  });

  test("the panel's Approve says why it did not sign", async () => {
    const said: string[] = [];
    const listen = (s: ReturnType<typeof setup>) => {
      const feedback = operationFeedbackOf(s.scope);
      feedback.report = ((r: { outcome: string; reason?: string }) => {
        said.push(`${r.outcome}: ${r.reason}`);
      }) as never;
    };
    const blocked = setup({
      signed: { ...SIGNED, status: "blocked", reasons: ["contract.page: x"] },
    });
    listen(blocked);
    blocked.answerWith(ANSWER);
    await approvePublication(blocked.paged);
    const broken = setup({ surface: false });
    listen(broken);
    await approvePublication(broken.paged);
    const declined = setup();
    listen(declined);
    declined.answerWith(null);
    await approvePublication(declined.paged);
    expect(said).toEqual([
      "blocked: contract.page: x",
      "blocked: this editor has no dialog to ask for a sign-off",
    ]);
  });

  test("the pages' digest is read whole, as the engine writes a signature's", async () => {
    // 2^64 - 59: past what a JavaScript number holds exactly.
    const client = {
      executeScript: async () => ({
        output: [
          '{"pageDigests":{"p1":7},"combined":18446744073709551557,"stateHash":"ab"}',
        ],
        error: null,
      }),
    };
    expect(await currentPagesDigest(client)).toBe("ffffffffffffffc5");
    expect(
      await currentPagesDigest({
        executeScript: async () => ({
          output: ['{"pageDigests":{},"combined":5,"stateHash":""}'],
          error: null,
        }),
      }),
    ).toBe("0000000000000005");
    expect(
      await currentPagesDigest({
        executeScript: async () => ({ output: [], error: "no document" }),
      }),
    ).toBeNull();
  });

  test("a signature on pages that changed since is retired, once per name", () => {
    const sig = (by: string, digest: string) => ({ by, digest });
    expect(
      signaturesOn(
        [sig("Ada Reader", "a"), sig("Bo", "b"), sig("ada  reader", "a")],
        "b",
      ),
    ).toEqual({ current: ["Bo"], retired: ["Ada Reader"] });
    // Signed again on these pages: not retired.
    expect(signaturesOn([sig("Ada", "a"), sig("Ada", "b")], "b")).toEqual({
      current: ["Ada"],
      retired: [],
    });
    // No digest to compare with: every signature is shown as it stands.
    expect(signaturesOn([sig("Ada", "a")], null)).toEqual({
      current: ["Ada"],
      retired: [],
    });
  });

  test("a release's name has no spaces", () => {
    expect(releaseName("  spring  2027 ")).toBe("spring-2027");
  });
});
