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

// Editor ADR 1244: the publication contract is checked by the engine the
// worker runs (`paged.preflight`, profile `contract`, engine ADR 1384), and
// the editor words its findings: the check a production run makes is the
// one the contract panel shows.

import { afterEach, describe, expect, test } from "bun:test";

import { gestureFixture } from "@paged-media/test-kit";

import { assessContract } from "../../src/contract/assess";
import { preflightOnEngine } from "../../src/contract/engine-check";
import {
  contractMutation,
  type PublicationContract,
} from "../../src/contract/model";
import { createHeadlessEditor, type HeadlessEditor } from "./harness";

let ed: HeadlessEditor | null = null;
afterEach(async () => {
  await ed?.dispose();
  ed = null;
});

describe("the contract is checked by the engine", () => {
  test("the worker's engine answers the contract's findings, worded by the editor", async () => {
    ed = await createHeadlessEditor({ idml: gestureFixture("targets") });
    const client = ed.client;
    const pages = (await client.collection("pages")) as Array<{
      selfId: string;
      sizePt: [number, number];
    }>;
    const [w, h] = pages[0]!.sizePt;
    const contract: PublicationContract = {
      standard: "pdfx4",
      page: { widthPt: w, heightPt: h },
      bleedPt: 9,
      approval: { status: "draft", reviewers: [] },
    };
    await client.mutate(contractMutation(contract) as never);
    const met = await preflightOnEngine(client);
    if ("error" in met) throw new Error(met.error);
    expect(met.findings.map((f) => f.rule)).not.toContain("contract.page");
    // The fixture has no bleed: the engine says so, with its numbers.
    const bleed = met.findings.find((f) => f.rule === "contract.bleed");
    expect(bleed?.detail).toMatchObject({ wantPt: 9 });

    // A page no longer the contract's size: the engine names it.
    await client.mutate({
      op: "resizePage",
      args: { pageId: pages[0]!.selfId, bounds: [0, 0, w + 100, h] },
    } as never);
    const off = await preflightOnEngine(client);
    if ("error" in off) throw new Error(off.error);
    expect(
      off.findings.find((f) => f.rule === "contract.page")?.detail,
    ).toMatchObject({ pages: [1] });
    const a = assessContract(
      contract,
      {
        loaded: true,
        print: {
          profileName: null,
          profileActive: false,
          documentIntent: null,
          intentActive: false,
          outputIntent: null,
          standard: "pdf17",
        },
        pages: null,
        fonts: [],
        links: [],
        oversetStories: 0,
        emptyRequiredFields: 0,
        dataIssues: 0,
        documentName: "Targets",
      },
      off,
    );
    expect(a.checks.find((c) => c.id === "page-size")).toMatchObject({
      level: "blocker",
      pages: [0],
    });
    expect(a.readiness).toBe("blocked");

    // An exception names the finding by what the engine measured, and the
    // engine lets it pass; another size is another finding (engine ADR 1519).
    const size = off.findings.find((f) => f.rule === "contract.page")!;
    const passing: PublicationContract = {
      ...contract,
      exceptions: [
        {
          check: "page-size",
          text: size.message,
          findings: [size.key!],
          reason: "The insert is larger.",
          by: "Production",
          at: 0,
        },
      ],
    };
    await client.mutate(contractMutation(passing) as never);
    const pageFinding = async () => {
      const checked = await preflightOnEngine(client);
      if ("error" in checked) throw new Error(checked.error);
      return checked.findings.find((f) => f.rule === "contract.page");
    };
    expect(await pageFinding()).toMatchObject({
      severity: "info",
      exception: { by: "Production", reason: "The insert is larger." },
    });
    await client.mutate({
      op: "resizePage",
      args: { pageId: pages[0]!.selfId, bounds: [0, 0, w + 200, h] },
    } as never);
    expect((await pageFinding())?.severity).toBe("error");
  });
});
