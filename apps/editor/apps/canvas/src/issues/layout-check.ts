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
// output", and 07.11): after every change the engine preflights the
// document under its `basic` profile, as `paged preflight` does, and the
// findings are recorded in the check-result store as a LAYOUT result,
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
  type ElementId,
  type PreflightFinding,
} from "@paged-media/client";
import {
  attachCheckResults,
  beginCheckRun,
  checkJob,
  elementOfItem,
  failCheckRun,
  preflightOnEngine,
  recordCheckRun,
  setActiveCheckJob,
  useCanvasClient,
  useDocument,
  useEditorScope,
  type EditorScope,
  type EngineFinding,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("app.layoutCheck", {
  overset: "Overset text",
  missingLink: "Missing link: {name}",
  lowRes: "Low-resolution picture: {name} ({ppi} ppi)",
  missingFont: "Missing font: {family}",
  undecodable: "Picture that cannot be drawn: {name}",
  unrenderable: "Picture not drawn in full: {name}",
  fromPreview: "Picture drawn from its preview: {name}",
  footnote: "A footnote does not fit its page",
});

/** The layout check's job: the whole document, as laid out. */
export const LAYOUT_JOB = checkJob("layout");

const fileName = (uri: string) => uri.slice(uri.lastIndexOf("/") + 1) || uri;

/** Preflight the publication and record the findings as a layout result.
 *  Resolves to whether the result landed (false: a newer run overtook it,
 *  or another document was opened). */
export async function runLayoutCheck(
  scope: EditorScope,
  client: CanvasClient,
  pageIds: readonly string[],
): Promise<boolean> {
  const run = beginCheckRun(scope, "layout", LAYOUT_JOB);
  try {
    const check = await preflightOnEngine(client, { profile: "basic" });
    if ("error" in check) throw new Error(check.error);
    const findings: PreflightFinding[] = [];
    for (const f of check.findings) {
      if (f.severity === "info") continue;
      // Overset text is found at the frame its story runs out of.
      const item =
        f.rule === "text.overset" && f.story
          ? await lastFrameOf(client, f.story)
          : elementOfItem(f.item);
      findings.push({
        code: f.rule,
        severity: f.severity,
        message: wordsOf(f),
        ...(item ? { item } : {}),
        ...(f.page ? { pageIndex: f.page - 1 } : {}),
      } as PreflightFinding);
    }
    await pageOfItems(client, pageIds, findings);
    return recordCheckRun(scope, run, { findings });
  } catch (err) {
    failCheckRun(scope, run, err instanceof Error ? err.message : String(err));
    return false;
  }
}

async function lastFrameOf(
  client: CanvasClient,
  story: string,
): Promise<ElementId | null> {
  const chain = await client.frameChain(story).catch(() => []);
  const tail = chain.find((l) => l.overflow) ?? chain.at(-1);
  return tail ? { kind: "textFrame", id: tail.frameId } : null;
}

/** A finding in the editor's language, or as the engine words it. */
function wordsOf(f: EngineFinding): string {
  const name = fileName(f.subject ?? "");
  switch (f.rule) {
    case "text.overset":
      return t(M.overset);
    case "links.missing":
      return t(M.missingLink, { name });
    case "images.resolution":
      return t(M.lowRes, { name, ppi: Number(f.detail?.["ppi"] ?? 0) });
    case "fonts.missing":
      return t(M.missingFont, { family: f.subject ?? "" });
    case "images.undecodable":
      return t(M.undecodable, { name });
    case "images.unrenderable":
      return t(M.unrenderable, { name });
    case "images.preview":
      return t(M.fromPreview, { name });
    case "footnotes.overflow":
      return t(M.footnote);
    default:
      return f.message;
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
