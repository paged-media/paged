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

// E2E — the resource policy (docs/design/resource-policy.md). The servers
// send it under the header its one switch names (src/boot/network-policy.ts
// `RESOURCE_POLICY_ENFORCED`): always once it is enforced; while it is
// report-only, only in a run that collects reports (`PAGED_CSP_REPORT_LOG`).
// An element may load the editor's own origin, `blob:` and `data:` only;
// another origin's picture is refused (or, report-only, reported). Booting,
// opening a document and the web plugin's sandboxed preview trip nothing.

import { expect, test, type Page } from "@playwright/test";

import {
  RESOURCE_POLICY_ENFORCED,
  RESOURCE_POLICY_HEADER,
} from "../../src/boot/network-policy";
import { openCanvas } from "../fidelity/canvas-driver";
import { fixturePath } from "./harness/fixtures";

const SENT =
  RESOURCE_POLICY_ENFORCED || Boolean(process.env.PAGED_CSP_REPORT_LOG);
const DISPOSITION = RESOURCE_POLICY_ENFORCED ? "enforce" : "report";
const UNSENT =
  "the resource policy is report-only and this run collects no reports, so the servers do not send it (vite.config.ts)";

interface Violation {
  directive: string;
  disposition: string;
  blocked: string;
  source: string;
}

/** Every resource-policy violation the page fires (Trusted Types have
 *  their own spec, trusted-types.spec.ts). */
async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: Violation[] = [];
    (globalThis as unknown as { __rpViolations: Violation[] }).__rpViolations =
      seen;
    document.addEventListener("securitypolicyviolation", (e) => {
      seen.push({
        directive: e.effectiveDirective || e.violatedDirective,
        disposition: e.disposition,
        blocked: e.blockedURI,
        source: `${e.sourceFile}:${e.lineNumber}`,
      });
    });
  });
  return async () =>
    (
      await page.evaluate(
        () =>
          (globalThis as unknown as { __rpViolations: Violation[] })
            .__rpViolations,
      )
    )
      .filter((v) => !/trusted-types/.test(v.directive))
      .map((v) => `${v.disposition} ${v.directive} ${v.blocked} ${v.source}`);
}

test.describe("E2E resource policy", () => {
  test("AC-RP-1 — the page carries the policy under its switch's header, and another origin's picture is refused @level:smoke", async ({
    page,
  }) => {
    test.skip(!SENT, UNSENT);
    const response = await page.request.get("/");
    const policies = response
      .headersArray()
      .filter(
        (h) => h.name.toLowerCase() === RESOURCE_POLICY_HEADER.toLowerCase(),
      )
      .map((h) => h.value)
      .filter((v) => v.startsWith("default-src "));
    expect(policies).toHaveLength(1);
    expect(policies[0]).toContain("; img-src 'self' blob: data:;");
    expect(policies[0]).toContain("; media-src 'self' blob: data:;");
    expect(policies[0]).toContain("; report-uri /api/csp-report");

    // No request leaves the runner, whatever the policy lets through.
    await page.route("https://elsewhere.example/**", (r) => r.abort());
    await openCanvas(page);
    const seen = await page.evaluate(
      () =>
        new Promise<{ disposition: string; blocked: string }>((resolve) => {
          document.addEventListener("securitypolicyviolation", (e) => {
            if (e.effectiveDirective === "img-src")
              resolve({ disposition: e.disposition, blocked: e.blockedURI });
          });
          new Image().src = "https://elsewhere.example/picture.png";
        }),
    );
    expect(seen).toEqual({
      disposition: DISPOSITION,
      blocked: "https://elsewhere.example/picture.png",
    });
  });

  test("AC-RP-2 — boot, a document and the web plugin's preview trip no violation @level:smoke", async ({
    page,
  }) => {
    test.skip(!SENT, UNSENT);
    const violations = await watchViolations(page);
    await openCanvas(page);
    await page.setInputFiles('input[type="file"]', fixturePath("geometry"));
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (globalThis as unknown as { __canvas?: { ready: boolean } })
                .__canvas?.ready ?? false,
          ),
        { timeout: 30_000 },
      )
      .toBe(true);
    // The web plugin's sandboxed preview: a srcdoc frame, which inherits
    // the page's policy beside its own.
    await page.evaluate(async () => {
      await (
        globalThis as unknown as {
          __canvas: {
            registries: {
              commands: { invoke: (id: string) => Promise<unknown> };
            };
          };
        }
      ).__canvas.registries.commands.invoke(
        "media.paged.web.command.insertWebFrame",
      );
    });
    const html = page.locator("[data-web-html] [data-code-input]");
    await expect(html).toBeVisible({ timeout: 10_000 });
    await html.fill("<h1>Framed</h1><p>under the resource policy</p>");
    await expect(
      page.frameLocator("[data-web-preview]").locator("h1"),
    ).toHaveText("Framed", { timeout: 10_000 });

    expect(await violations()).toEqual([]);
  });
});
