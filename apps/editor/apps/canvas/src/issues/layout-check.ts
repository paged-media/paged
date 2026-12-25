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

// The layout check (the brief's chapter 02, "Approve a publication for
// output", and 07.11): after every change the publication's own reads —
// overset text, missing links and fonts, low-resolution pictures — are
// taken again and recorded in the check-result store as a LAYOUT result,
// stamped with the revision they read. It claims nothing about a PDF: a
// PDF is checked by exporting it (Preflight).
//
// Between an edit and the reads that follow it the last result reads
// "Changed since check" (the store computes it from the revision), so a
// clean result never outlives the edit that may have broken it. A newer run
// supersedes an older one.

import { useEffect } from "react";

import {
  onDocumentChange,
  type CanvasClient,
  type FontSummary,
  type LinkSummary,
  type PreflightFinding,
  type StorySummary,
} from "@paged-media/client";
import {
  LOW_RES_PPI,
  attachCheckResults,
  beginCheckRun,
  checkJob,
  failCheckRun,
  recordCheckRun,
  setActiveCheckJob,
  useCanvasClient,
  useDocument,
  useEditorScope,
  type EditorScope,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import { hostElement } from "./publication-issues";

const M = defineMessages("app.layoutCheck", {
  overset: "Overset text",
  missingLink: "Missing link: {name}",
  lowRes: "Low-resolution picture: {name} ({ppi} ppi)",
  missingFont: "Missing font: {family}",
});

/** The layout check's job: the whole document, as laid out. */
export const LAYOUT_JOB = checkJob("layout");

const fileName = (uri: string) => uri.slice(uri.lastIndexOf("/") + 1) || uri;

/** Take the publication's reads and record them as a layout result.
 *  Resolves to whether the result landed (false: a newer run overtook it,
 *  or another document was opened). */
export async function runLayoutCheck(
  scope: EditorScope,
  client: CanvasClient,
  pageIds: readonly string[],
): Promise<boolean> {
  const run = beginCheckRun(scope, "layout", LAYOUT_JOB);
  try {
    const [stories, links, fonts] = await Promise.all([
      client.collection<StorySummary>("stories"),
      client.collection<LinkSummary>("links"),
      client.collection<FontSummary>("fonts"),
    ]);
    const findings: PreflightFinding[] = [];
    for (const s of stories) {
      if (!s.overset) continue;
      const chain = await client.frameChain(s.selfId).catch(() => []);
      const tail = chain.find((l) => l.overflow) ?? chain.at(-1);
      findings.push({
        code: "overset_text",
        severity: "warning",
        message: t(M.overset),
        ...(tail ? { item: { kind: "textFrame", id: tail.frameId } } : {}),
      } as PreflightFinding);
    }
    for (const l of links) {
      const item = hostElement(l) ?? undefined;
      if (l.status === "missing")
        findings.push({
          code: "missing_link",
          severity: "error",
          message: t(M.missingLink, { name: fileName(l.uri) }),
          ...(item ? { item } : {}),
        } as PreflightFinding);
      else if (l.effectivePpi != null && l.effectivePpi < LOW_RES_PPI)
        findings.push({
          code: "low_resolution",
          severity: "warning",
          message: t(M.lowRes, {
            name: fileName(l.uri),
            ppi: Math.round(l.effectivePpi),
          }),
          ...(item ? { item } : {}),
        } as PreflightFinding);
    }
    for (const f of fonts)
      if (f.isMissing)
        findings.push({
          code: "missing_font",
          severity: "error",
          message: t(M.missingFont, { family: f.family }),
        } as PreflightFinding);
    await pageOfItems(client, pageIds, findings);
    return recordCheckRun(scope, run, { findings });
  } catch (err) {
    failCheckRun(scope, run, err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** Each finding with an item stands on its item's page. */
async function pageOfItems(
  client: CanvasClient,
  pageIds: readonly string[],
  findings: PreflightFinding[],
): Promise<void> {
  const withItem = findings.filter((f) => f.item);
  if (withItem.length === 0) return;
  const geometry = await client
    .elementGeometry(withItem.map((f) => f.item!))
    .catch(() => []);
  withItem.forEach((f, i) => {
    const page = geometry[i]?.pageId;
    const index = page ? pageIds.indexOf(page) : -1;
    if (index >= 0) f.pageIndex = index;
  });
}

/** Run the layout check after every change of the open document (a burst
 *  of changes runs it once, after the last). Mounted once, by the canvas
 *  app. */
export function useLayoutChecks(): void {
  const scope = useEditorScope();
  const client = useCanvasClient();
  const { handle } = useDocument();
  // The pages as data: a new document (or new pages) runs the check again.
  const pages = JSON.stringify((handle?.pageIds ?? []).map(String));
  useEffect(() => {
    const pageIds = JSON.parse(pages) as string[];
    attachCheckResults(scope, client);
    setActiveCheckJob(scope, "layout", LAYOUT_JOB);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (!client.documentRevision) return;
        void runLayoutCheck(scope, client, pageIds);
      }, LAYOUT_CHECK_DELAY_MS);
    };
    schedule();
    const off = onDocumentChange(client, schedule);
    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
    };
  }, [scope, client, pages]);
}

/** How long a burst of changes waits before the reads are taken again. */
export const LAYOUT_CHECK_DELAY_MS = 150;
