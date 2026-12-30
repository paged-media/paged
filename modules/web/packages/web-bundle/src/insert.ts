/*
 * This file is part of paged (https://paged.media).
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

// "Insert web frame" — ONE undoable batch: insertFrame + the source label
// written as DOCUMENT METADATA on the batch-created element (the protocol
// v34 `$created` sentinel; metadata round-trips IDML since v33). A source
// too large for a label (the .html importer can hand in any size) is first
// written to a content-addressed container part and the label carries the
// pointer (source-part.ts). The new frame is selected and the source panel
// opened. A refusal is published as a diagnostic, not only logged.
// The frame itself is an ordinary rectangle (the manifest's declared
// baked fallback); what makes it a webFrame is the metadata attached
// to it — the §5 model. A single undo removes frame AND source.

import type {
  BundleHost,
  ElementId,
  MutationInput,
  PageId,
} from "@paged-media/plugin-api";
import manifest from "../manifest.json";
import {
  asFrameTarget,
  DEFAULT_SOURCE,
  type WebFrameSource,
} from "../../web-model/src";

import { labelKey } from "@paged-media/helpers";
import { escapeLabelValue } from "@paged-media/plugin-sdk";
import { defineMessages, t } from "@paged-media/strings";

import { hostHere, onScreen } from "./open-document";
import { describeRefusal, prepareSourceLabel } from "./source-part";

const M = defineMessages("web.insert", {
  notInserted: "Web frame not inserted: {reason}",
  noPage: "there is no page to insert into",
  noFrame: "the document created no frame",
  notAFrame: "the created element is not a frame",
});

/** Diagnostics key for insert/import refusals. */
export const INSERT_DIAG_KEY = "media.paged.web#insert";

/** Default frame bounds, page-local pt: [top, left, bottom, right]. */
const DEFAULT_BOUNDS: [number, number, number, number] = [60, 60, 240, 300];

/** This plugin's metadata namespace. */
const METADATA_KEY = labelKey(manifest.id);

interface PageSummaryLike {
  selfId: string;
}

async function activePageId(host: BundleHost): Promise<PageId | null> {
  const meta = await host.document.meta();
  if (meta.activePage) return meta.activePage;
  const pages = await host.document.collection<PageSummaryLike>("pages");
  return pages.length > 0 ? pages[0].selfId : null;
}

/** The batch that puts a frame on `page` and `source` on its label, or why
 *  there is none. The part of a large source is written here, ahead of the
 *  commit: content-addressed, harmless if the commit is refused. */
export async function webFrameInsertion(
  host: BundleHost,
  made: { page: PageId; bounds: number[]; source: WebFrameSource },
): Promise<{ ops: MutationInput[] } | { refused: string }> {
  const prepared = await prepareSourceLabel(host, made.source);
  if ("refused" in prepared) return prepared;
  // The v34 batch-created sentinel: the frame the insert mints.
  const elementId = { kind: "rectangle", id: "$created" } as ElementId;
  const value = escapeLabelValue(JSON.stringify(prepared.label));
  return {
    ops: [
      {
        op: "insertFrame",
        args: { pageId: made.page, bounds: made.bounds },
      } as MutationInput,
      {
        op: "setPluginMetadata",
        args: { elementId, key: METADATA_KEY, value, caller: manifest.id },
      },
    ],
  };
}

export async function insertWebFrame(
  host: BundleHost,
  panelId: string,
  // The importer hands in a file-derived source; the command keeps the
  // starter default.
  source: WebFrameSource = DEFAULT_SOURCE,
): Promise<string | null> {
  const here = hostHere(host);
  // Resolves to null on success, or the refusal (also published to the
  // Problems lane) so a panel can show it inline.
  const refuse = (message: string, detail?: unknown): string => {
    host.log.warn(`insertWebFrame: ${message}`, detail);
    const text = t(M.notInserted, { reason: message });
    if (onScreen(here))
      host.diagnostics.set(INSERT_DIAG_KEY, [
        { severity: "error", message: text, source: "insert" },
      ]);
    return text;
  };
  const pageId = await activePageId(here);
  if (!pageId) {
    return refuse(t(M.noPage));
  }
  const insertion = await webFrameInsertion(here, {
    page: pageId,
    bounds: DEFAULT_BOUNDS,
    source,
  });
  if ("refused" in insertion) return refuse(insertion.refused);
  const outcome = await here.document.mutate({ op: "batch", args: insertion });
  if (!outcome.applied || !outcome.createdId) {
    return refuse(
      outcome.applied ? t(M.noFrame) : describeRefusal(outcome.error),
      outcome,
    );
  }
  if (!asFrameTarget(outcome.createdId)) {
    return refuse(t(M.notAFrame));
  }
  if (onScreen(here)) host.diagnostics.set(INSERT_DIAG_KEY, []);
  await here.selection.set([outcome.createdId]);
  if (onScreen(here)) host.shell.openPanel(panelId);
  return null;
}
