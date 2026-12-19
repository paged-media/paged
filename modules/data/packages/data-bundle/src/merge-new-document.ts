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

// Data Merge into a COPY of the document (D-26): export it, open the copy
// (the session follows and restores the copy's session), then merge there,
// consuming the template page. The merge removes that page, so it runs in
// the copy or not at all: what is exported and opened is the document on
// screen, and another may come on screen in each wait.

import type { BundleHost } from "@paged-media/plugin-api";
import { t as tr } from "@paged-media/strings";

import type { HeldDocument } from "@paged-media/helpers";
import { hasDocumentsDoors } from "./merge-command";
import { probeTemplate, type MergeResult } from "./merge";
import { BINDINGS, STATUS } from "./messages";
import type { SessionMergeOptions } from "./session";

/** How long the host may take to say that the copy is open. */
const ANNOUNCE_MS = 5000;

const errText = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/** What the merge needs of the session. */
export interface NewDocumentMergeContext {
  held: HeldDocument;
  /** The host with the documents doors, and the one that writes. */
  rawHost: BundleHost;
  host: BundleHost;
  startPage(): Promise<string | null>;
  flushPersist(): Promise<void>;
  /** Resolves when the session has restored the document that opens next. */
  nextOpened(): { done: Promise<void>; forget(): void };
  /** Follow a document the host did not announce. */
  follow(): Promise<void>;
  merge(options: SessionMergeOptions): Promise<MergeResult>;
  /** The user kept the current document: say so. */
  cancelled(message: string): void;
}

export async function mergeToNewDocument(
  ctx: NewDocumentMergeContext,
  options: SessionMergeOptions,
  fail: (message: string) => MergeResult,
): Promise<MergeResult> {
  const { held, host, rawHost } = ctx;
  if (!hasDocumentsDoors(rawHost)) return fail(tr(BINDINGS.noNewDocumentDoor));
  const docs = rawHost.documents;
  const onScreen = () => rawHost.document.activeId?.() ?? null;
  const from = onScreen();
  const left = () => fail(tr(BINDINGS.mergeCopyLeft));
  const pageId = options.pageId ?? (await ctx.startPage());
  if (!pageId) return fail("no template page");
  // The template must be readable here before the copy is made (the
  // engine reads it; a merge of no record writes nothing).
  const probe = await probeTemplate(host, {
    pageId,
    imageFields: options.imageFields,
  });
  if (!probe.ok)
    return fail(probe.diagnostics.join("; ") || "no template on the page");
  let name = options.documentName;
  if (!name) {
    try {
      const meta = await host.document.meta();
      name = `${meta.documentName || "Untitled"} (merged)`;
    } catch {
      name = "Merged document";
    }
  }
  await ctx.flushPersist();
  if (held.left() || onScreen() !== from) return left();
  let bytes: Uint8Array;
  try {
    bytes = await docs.exportPaged();
  } catch (err) {
    return fail(`the document could not be copied: ${errText(err)}`);
  }
  if (onScreen() !== from) return left();

  const opened = ctx.nextOpened();
  let copy: string | null = null;
  const heard =
    from === null
      ? null
      : rawHost.document.onDidOpen((e) => {
          if (!e.returning) copy ??= e.docId;
        });
  try {
    let result;
    try {
      result = await docs.open(bytes, { name });
    } catch (err) {
      return fail(`the merged document could not be opened: ${errText(err)}`);
    }
    if (!result.opened) {
      ctx.cancelled(tr(STATUS.mergeCancelled));
      return {
        ok: false,
        plan: null,
        pages: [],
        records: [],
        overset: [],
        mutateCalls: 0,
        diagnostics: ["merge: the user kept the current document"],
      };
    }
    // The host announces the new document; wait for the session to follow
    // (or follow it here when the host does not announce it).
    const announced = await Promise.race([
      opened.done.then(() => true),
      new Promise<boolean>((r) => setTimeout(() => r(false), ANNOUNCE_MS)),
    ]);
    if (!announced && from === null) await ctx.follow();
  } finally {
    opened.forget();
    heard?.dispose();
  }
  return held.enter(async () => {
    if (from !== null && (copy === null || onScreen() !== copy)) return left();
    return ctx.merge({
      ...options,
      destination: "current",
      template: "consume",
      pageId: pageId as string,
    });
  });
}
