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

// The publication contract's rules (the brief's 21.10, "Check → Rules"),
// over the real engine: proposing rules from a document drafts a contract
// whose groups are reviewed one by one, with what the document is beside
// what each group requires; Changes compares with the confirmed draft; a
// defect passes only by an exception someone records.

import { afterEach, describe, expect, test } from "bun:test";
import { publicationReadinessOf } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { contractOfMeta } from "../../src/contract/model";
import { usePublicationContractSource } from "../../src/contract/source";
import { ContractPanel } from "../../src/panels/output/contract-panel";
import { bytesToBase64 } from "@paged-media/helpers";
import { buildFixtureIdml, rect } from "@paged-media/test-kit";

import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

function PanelWithSource() {
  usePublicationContractSource();
  return <ContractPanel />;
}

/** A 2 × 2 RGBA PNG. */
const PNG_2X2 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x72, 0xb6, 0x0d, 0x24, 0x00, 0x00, 0x00, 0x11, 0x49, 0x44,
  0x41, 0x54, 0x78, 0xda, 0x63, 0x50, 0x3a, 0x1a, 0xf7, 0x1f, 0x84, 0x19, 0x60,
  0x0c, 0x00, 0x4d, 0x42, 0x09, 0x11, 0x4f, 0x30, 0xb7, 0xb3, 0x00, 0x00, 0x00,
  0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

/** A rectangle holding a placed image, as InDesign writes it; with
 *  `pixels`, the picture is embedded in the file. */
function imageFrame(
  self: string,
  box: readonly [number, number, number, number],
  uri: string,
  ppi: number,
  pixels?: Uint8Array,
): string {
  const contents = pixels
    ? `<Properties><Contents><![CDATA[${bytesToBase64(pixels)}]]></Contents></Properties>`
    : "";
  return rect(self, box, { fill: "Swatch/None" }).replace(
    "</Rectangle>",
    `<Image Self="${self}i" Space="$ID/CMYK" ActualPpi="(${ppi} ${ppi})" ` +
      `EffectivePpi="(${ppi} ${ppi})" LinkResourceURI="${uri}">${contents}</Image></Rectangle>`,
  );
}

/** Issue 04: a logo whose file is missing, and the paper-fold picture
 *  placed at 212 ppi, embedded. */
function issueDocument(): Uint8Array {
  return buildFixtureIdml({
    name: "issue-04",
    pages: [
      {
        id: "p1",
        items: [
          imageFrame(
            "ulogo",
            [36, 36, 108, 180],
            "file:///press/logo.eps",
            300,
          ),
          imageFrame(
            "ufold",
            [200, 72, 400, 300],
            "file:///press/paper-fold.png",
            212,
            PNG_2X2,
          ),
        ],
      },
    ],
  });
}

async function until(h: PanelHarness<unknown>, ok: () => boolean) {
  for (let i = 0; i < 60 && !ok(); i++) {
    await new Promise((r) => setTimeout(r, 50));
    await h.settle();
  }
}

const q = (h: PanelHarness<unknown>, sel: string) =>
  h.root.querySelector<HTMLElement>(sel);
const level = (h: PanelHarness<unknown>, id: string) =>
  q(h, `[data-contract-check="${id}"]`)?.getAttribute("data-level");

describe("Publication contract: proposed rules", () => {
  test("DL-21.10 — a contract derived from a file with a missing logo and a 212 ppi image, its print requirements confirmed, keeps both defects open and neither is an approved exception", async () => {
    covers("panel:paged.publication-contract");
    const h = await mountPanel(PanelWithSource, {
      id: "paged.publication-contract",
      document: issueDocument(),
    });
    await h.settle();
    await h.user.click(q(h, "[data-contract-create]")!);
    await until(h, () => level(h, "image-ppi") === "blocker");
    // Proposed: every group to review, the document beside the rules.
    expect(q(h, "[data-contract-derived]")!.textContent).toMatch(
      /^Derived from .*Review each group before approval\.$/,
    );
    expect(q(h, "[data-contract-to-review]")!.textContent).toBe(
      "4 groups to review",
    );
    const images = q(h, '[data-contract-group="images"]')!;
    expect(images.getAttribute("data-contract-group-state")).toBe("to-review");
    const detected = [
      ...images.querySelectorAll("[data-contract-detected] li"),
    ].map((li) => li.textContent);
    expect(detected).toContain("Least resolution 300 · Found 212 ppi");
    expect(detected).toContain("Missing links · Found 1");
    // The defect is never made the rule: the requirement stays 300 ppi.
    const proposed = contractOfMeta(await h.client.documentMeta())!;
    expect(proposed.minImagePpi).toBe(300);
    // Approval waits for the review.
    expect(q(h, "[data-contract-approve]")!.hasAttribute("disabled")).toBe(
      true,
    );

    // Confirm the paper requirements.
    await h.user.click(q(h, '[data-contract-confirm="print"]')!);
    await until(
      h,
      () =>
        q(h, '[data-contract-group="print"]')?.getAttribute(
          "data-contract-group-state",
        ) === "confirmed",
    );
    expect(q(h, "[data-contract-to-review]")!.textContent).toBe(
      "3 groups to review",
    );
    expect(q(h, '[data-contract-confirm="print"]')).toBeNull();

    // Both defects stay open, against the images group and in readiness.
    expect(level(h, "image-ppi")).toBe("blocker");
    expect(level(h, "export-links")).toBe("warning");
    const open = q(
      h,
      '[data-contract-group="images"] [data-contract-group-open]',
    )!.textContent!;
    expect(open).toContain("below 300 ppi");
    expect(open).toMatch(/missing/i);
    expect(
      q(h, "[data-contract-panel]")!.getAttribute("data-contract-readiness"),
    ).toBe("blocked");
    expect(publicationReadinessOf(h.scope)?.level).toBe("blocked");
    // Neither is an approved exception.
    expect(q(h, "[data-contract-exceptions-title]")!.textContent).toBe(
      "Exceptions · None approved",
    );
    expect(h.root.querySelectorAll("[data-contract-exception]")).toHaveLength(
      0,
    );
    const stored = contractOfMeta(await h.client.documentMeta())!;
    expect(stored.exceptions).toBeUndefined();
    expect(Object.keys(stored.review!.confirmed)).toEqual(["print"]);
    expect(stored.approval.status).toBe("draft");
  });

  test("Changes compares with the confirmed draft; an exception is recorded by name, for the finding as it stood", async () => {
    covers("panel:paged.publication-contract");
    const h = await mountPanel(PanelWithSource, {
      id: "paged.publication-contract",
      document: issueDocument(),
    });
    await h.settle();
    await h.user.click(q(h, "[data-contract-create]")!);
    await until(h, () => level(h, "image-ppi") === "blocker");
    await h.user.click(q(h, '[data-contract-view="changes"]')!);
    expect(q(h, "[data-contract-changes]")!.textContent).toBe(
      "No group is confirmed yet, so there is no earlier draft to compare with.",
    );
    await h.user.click(q(h, '[data-contract-view="rules"]')!);
    await h.user.click(q(h, '[data-contract-confirm="images"]')!);
    await until(
      h,
      () =>
        q(h, '[data-contract-group="images"]')?.getAttribute(
          "data-contract-group-state",
        ) === "confirmed",
    );
    // Lower the floor: the group is changed since it was confirmed.
    const ppi = q(h, "[data-contract-ppi] input")! as HTMLInputElement;
    await h.user.clear(ppi);
    await h.user.type(ppi, "200{Enter}");
    await until(
      h,
      () =>
        q(h, '[data-contract-group="images"]')?.getAttribute(
          "data-contract-group-state",
        ) === "changed",
    );
    await h.user.click(q(h, '[data-contract-view="changes"]')!);
    expect(q(h, '[data-contract-change="minImagePpi"]')!.textContent).toBe(
      "Images · Least resolution: 300 → 200",
    );
    await h.user.click(q(h, '[data-contract-view="rules"]')!);

    // An exception needs a finding, a reason and a name.
    const record = () => q(h, "[data-contract-exception-record]")!;
    const select = q(
      h,
      "[data-contract-exception-check]",
    )! as HTMLSelectElement;
    await h.user.selectOptions(select, "export-links");
    await h.user.type(
      q(h, "[data-contract-exception-reason]")!,
      "Placed at press",
    );
    expect(record().hasAttribute("disabled")).toBe(true);
    await h.user.type(q(h, "[data-contract-by]")!, "Production editor");
    expect(record().hasAttribute("disabled")).toBe(false);
    await h.user.click(record());
    await until(h, () => level(h, "export-links") === "info");
    expect(q(h, "[data-contract-exceptions-title]")!.textContent).toBe(
      "Exceptions · 1 approved",
    );
    const stored = contractOfMeta(await h.client.documentMeta())!;
    expect(stored.exceptions).toMatchObject([
      {
        check: "export-links",
        by: "Production editor",
        reason: "Placed at press",
      },
    ]);
    // One undo takes it back.
    await h.act(() => h.client.undo());
    await until(h, () => level(h, "export-links") === "warning");
    expect(q(h, "[data-contract-exceptions-title]")!.textContent).toBe(
      "Exceptions · None approved",
    );
  });
});
