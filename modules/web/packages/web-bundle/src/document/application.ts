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

// The bundle as an application of web documents (ADR 422): its source beside
// the pages, and four actions that are not the same thing. The pages are
// drawn by themselves as the source changes, so "Draw the pages again" is for
// what changed outside it (a face, a picture). "Browser preview" shows the
// page without pages. Two files leave: the HTML with its CSS, and a copy of
// the document as page objects. The PDF is the host's.

import type {
  BundleHost,
  EditContextContribution,
} from "@paged-media/plugin-api";
import {
  contributeEditContext,
  contributePanel,
} from "@paged-media/plugin-sdk";
import { defineMessages, t } from "@paged-media/strings";

import { ask } from "../../../web-model/src/rust";
import { autoRendererFor } from "../auto-render";
import { WEB_FRAME_TYPE } from "../edit-context";
import { loadWebEngine } from "../engine-loader";
import {
  documentTabs,
  DOCUMENT_TABS,
  DOCUMENT_TEXT,
  makeDocumentPanel,
  type DocumentTab,
} from "./document-panel";
import { flattenedCopy } from "./flattened-copy";
import type { WebEditor } from "./web-kind";

const M = defineMessages("web.application", {
  context: "HTML source",
  redraw: "Draw the pages again",
  preview: "Show the browser preview",
  exportHtml: "Export the HTML page…",
  flatten: "Save a flattened copy…",
  exportingHtml: "Export the HTML page",
  flattening: "Save a flattened copy",
  flattenNote:
    "The copy holds page objects in place of the HTML. This document keeps its source.",
  untitled: "Untitled",
});

const COMMANDS = {
  redrawPages: M.redraw,
  browserPreview: M.preview,
  exportHtml: M.exportHtml,
  saveFlattenedCopy: M.flatten,
} as const;

/** The application's commands. In a publication they are there and decline,
 *  as those of the other applications do. */
export function contributeDocumentCommands(
  host: BundleHost,
  runs?: Record<keyof typeof COMMANDS, () => unknown>,
): void {
  for (const name of Object.keys(COMMANDS) as (keyof typeof COMMANDS)[])
    host.contribute.command({
      id: `media.paged.web.command.${name}`,
      title: t(COMMANDS[name]),
      category: "Web",
      when: () => runs !== undefined,
      handler: async () => void (await runs?.[name]()),
    });
}

/** The document's context: it stays as long as the document is open. What is
 *  typed is the document, so undo is the document's own. */
const documentContext = (panelId: string): EditContextContribution => ({
  type: WEB_FRAME_TYPE,
  entry: "doubleClick",
  label: t(M.context),
  exitPolicy: "commit-if-safe",
  toolIds: ["paged.tool.hand", "paged.tool.zoom"],
  panelIds: [panelId],
});

export function contributeWebApplication(
  host: BundleHost,
  { document: web, file }: Pick<WebEditor, "document" | "file">,
  panelId: string,
): { openSource(tab: unknown): void } {
  const tabs = documentTabs();
  contributePanel(host, {
    id: panelId,
    title: t(DOCUMENT_TEXT.title),
    icon: "panel-script-editor",
    component: makeDocumentPanel(host, web, tabs),
    defaultDock: "left",
  });
  contributeEditContext(host, documentContext(panelId));

  const show = (tab: DocumentTab) => {
    tabs.show(tab);
    try {
      host.shell.openPanel(panelId);
    } catch {
      // a host without panels: the tab waits for one
    }
  };
  /** A file leaves, with what was typed in it, or the person hears why not. */
  const deliver = async (
    action: string,
    extension: string,
    make: () => Promise<Uint8Array>,
    note?: string,
  ): Promise<void> => {
    try {
      await web.flush();
      const saved = await host.shell.saveFile({
        suggestedName: `${file.name || t(M.untitled)}${extension}`,
        bytes: await make(),
      });
      if (saved && note)
        host.notify({
          action,
          outcome: "success",
          title: note,
          documentChanged: false,
        });
    } catch (err) {
      host.notify({
        action,
        outcome: "recoverable-failure",
        reason: err instanceof Error ? err.message : String(err),
        documentChanged: false,
      });
    }
  };

  contributeDocumentCommands(host, {
    redrawPages: () => autoRendererFor(host)?.redraw(),
    browserPreview: () => show("preview"),
    exportHtml: () =>
      deliver(t(M.exportingHtml), ".html", async () => {
        const { html, css } = web.get();
        return new TextEncoder().encode(
          ask<string>("exportHtml", file.name || t(M.untitled), html, css),
        );
      }),
    saveFlattenedCopy: () =>
      deliver(
        t(M.flattening),
        ".paged",
        async () => {
          const { bytes, diagnostics } = await flattenedCopy(
            host,
            await loadWebEngine(host),
          );
          for (const { message } of diagnostics) host.log.info(message);
          return bytes;
        },
        t(M.flattenNote),
      ),
  });
  return {
    openSource: (tab) =>
      show(DOCUMENT_TABS.find((known) => known === tab) ?? "html"),
  };
}
