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

// The Publication contract panel (editor ADR 1236): a contract made from
// the document is one undo step and reads ready; its checks show; an
// approval is a sign-off (editor ADR 1246): the dialog asks who, the engine
// signs in one undo step, the document is released in the library.

import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { initSync, Repository } from "@paged-media/canvas-wasm/repo";
import { Library, memoryFs, type LibraryClient } from "@paged-media/repository";
import { covers } from "@paged-media/test-kit";
import {
  currentLibraryDocument,
  publicationReadinessOf,
  setLibrary,
} from "@paged-media/shell";

import { contractOfMeta } from "../../src/contract/model";
import { SignOffDialog } from "../../src/contract/sign-off-dialog";
import { usePublicationContractSource } from "../../src/contract/source";
import { ContractPanel } from "../../src/panels/output/contract-panel";
import { mountPanel, unmountAll } from "./harness";

beforeAll(() => {
  initSync({
    module: readFileSync(
      new URL(
        import.meta
          .resolve("@paged-media/canvas-wasm/repo/paged_repo_wasm_bg.wasm"),
      ),
    ),
  });
});
afterEach(unmountAll);

function PanelWithSource() {
  usePublicationContractSource();
  return (
    <>
      <ContractPanel />
      <SignOffDialog />
    </>
  );
}

const undoLen = async (client: {
  undoLog(limit?: number): Promise<{ undoLen: number }>;
}) => (await client.undoLog(0)).undoLen;

async function until(h: { settle(): Promise<void> }, ok: () => boolean) {
  for (let i = 0; i < 60 && !ok(); i++) {
    await new Promise((r) => setTimeout(r, 50));
    await h.settle();
  }
}

describe("Publication contract [data.sign-off]", () => {
  const approval = (h: { root: HTMLElement }) =>
    h.root
      .querySelector("[data-contract-approval]")
      ?.getAttribute("data-contract-approval");
  // The dialog is portalled out of the panel's host.
  const inDialog = (part: string) =>
    document.querySelector<HTMLElement>(`[data-sign-off] [${part}]`);

  test("made from the document it reads ready; signing it off is one undo step and a release", async () => {
    covers("panel:paged.publication-contract");
    const h = await mountPanel(PanelWithSource, {
      id: "paged.publication-contract",
      document: "blank",
    });
    await h.settle();
    const before = await undoLen(h.client);
    await h.user.click(h.root.querySelector("[data-contract-create]")!);
    // The engine checks it (editor ADR 1244): ready once it has answered.
    await until(
      h,
      () =>
        h.root
          .querySelector("[data-contract-panel]")
          ?.getAttribute("data-contract-readiness") === "ready",
    );
    expect(await undoLen(h.client)).toBe(before + 1);
    const panel = h.root.querySelector("[data-contract-panel]")!;
    expect(panel.getAttribute("data-contract-readiness")).toBe("ready");
    expect(
      h.root
        .querySelector('[data-contract-check="page-size"]')
        ?.getAttribute("data-level"),
    ).toBe("ok");
    expect(publicationReadinessOf(h.scope)?.level).toBe("ready");

    const lib = new Library(memoryFs(), {
      createRepository: (owner) => new Repository(owner),
      now: () => 1_000_000,
      newId: () => "doc-1",
    });
    await h.act(() => setLibrary(h.scope, lib as unknown as LibraryClient));
    const approve = async () => {
      await h.user.click(h.root.querySelector("[data-contract-approve]")!);
      await until(h, () => inDialog("data-sign-off-by") !== null);
    };
    // Cancelled: nothing is signed.
    await approve();
    await h.user.click(inDialog("data-sign-off-cancel")!);
    await until(h, () => inDialog("data-sign-off-by") === null);
    expect(await undoLen(h.client)).toBe(before + 1);

    await approve();
    expect(inDialog("data-sign-off-sign")!.hasAttribute("disabled")).toBe(true);
    await h.user.type(inDialog("data-sign-off-by")!, "Ada Reader");
    await h.user.clear(inDialog("data-sign-off-release")!);
    await h.user.type(inDialog("data-sign-off-release")!, "spring 2027");
    await h.user.click(inDialog("data-sign-off-sign")!);
    await until(h, () => approval(h) === "approved");
    expect(await undoLen(h.client)).toBe(before + 2);
    expect(publicationReadinessOf(h.scope)?.level).toBe("approved");
    const contract = contractOfMeta(await h.client.documentMeta())!;
    expect(contract.approval).toMatchObject({
      status: "approved",
      by: "Ada Reader",
      signatures: [{ by: "Ada Reader", verified: false }],
    });
    await until(h, () => currentLibraryDocument(h.scope) !== null);
    for (let i = 0; i < 40; i++) {
      if ("releases/spring-2027" in (await lib.refs("doc-1"))) break;
      await h.settle();
    }
    expect(await lib.refs("doc-1")).toHaveProperty(["releases/spring-2027"]);
  });

  test("a contract for two people is in review after the first", async () => {
    covers("panel:paged.publication-contract");
    const h = await mountPanel(PanelWithSource, {
      id: "paged.publication-contract",
      document: "blank",
    });
    await h.settle();
    await h.user.click(h.root.querySelector("[data-contract-create]")!);
    await until(h, () => publicationReadinessOf(h.scope)?.level === "ready");
    await h.user.click(h.root.querySelector("[data-contract-second-person]")!);
    await h.settle();
    const sign = async (by: string) => {
      await h.user.click(h.root.querySelector("[data-contract-approve]")!);
      await until(h, () => inDialog("data-sign-off-by") !== null);
      const second = inDialog("data-sign-off-second")!.textContent;
      await h.user.type(inDialog("data-sign-off-by")!, by);
      await h.user.click(inDialog("data-sign-off-sign")!);
      await until(h, () => inDialog("data-sign-off-by") === null);
      return second;
    };
    await sign("Ada Reader");
    await until(h, () => approval(h) === "in-review");
    expect(approval(h)).toBe("in-review");
    expect(await sign("Bo Writer")).toContain("Signed so far: Ada Reader.");
    await until(h, () => approval(h) === "approved");
    expect(approval(h)).toBe("approved");
  });
});
