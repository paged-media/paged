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

// The Word documents of a Paged document as their Rust model sees them
// (`doc-model`, doc ADR 632): one implementation of the module's objects and
// commands, which the application host calls directly.

import { ModuleModel } from "@paged-media/helpers/module-model";
import { refusalText } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";
import type { Address, BundleHost, ElementId } from "@paged-media/plugin-api";
import type { LoweredDoc } from "@paged-media/doc-host-model";
import { parseAddress, toElementId } from "@paged-media/plugin-sdk";

import { documentHere } from "./document-here.js";
import { modelCall, type PlaceReport } from "./engine.js";
import { DOC, OUTLINE, REVIEW } from "./messages.js";

export const PLUGIN_ID = "media.paged.doc";
/** This plugin's label key (the host derives the same from the manifest id). */
export const LABEL_KEY = `x-paged:${PLUGIN_ID}`;
/** The frame a document opened from Word starts in (docx-skeleton). */
export const OPENED_FRAME = "docx_f0";

/** A Word document in the document on screen: the one it is, or one placed
 *  in it. */
export interface WordDocument {
  /** The id of the frame that names it. */
  frame: string;
  placed: boolean;
  /** Its Word file, among the plugin's parts. */
  part: string;
  fileName: string | null;
  /** The document carries the faces the Word file embeds (engine ADR 1535);
   *  false on documents opened before it did. */
  carriesFonts: boolean;
}

/** A Word file placed on a page. */
export interface PlacedDoc {
  document: Address;
  frame: Address;
  story: Address | "";
  report: PlaceReport;
}

export class WordModel extends ModuleModel {
  constructor(host: BundleHost) {
    super(host, {
      pluginId: PLUGIN_ID,
      call: modelCall,
      around: () => ({ reviewer: t(REVIEW.defaultAuthor) }),
      explain: refusalText,
      stepName: (command) => {
        if (command === "placeDoc") return t(OUTLINE.insertStep);
        if (command === "fillMergeFields") return t(DOC.fillMergeFields);
        return undefined;
      },
    });
  }

  /** The Word documents, in the order of their frames. */
  async documents(here = documentHere(this.host)): Promise<WordDocument[]> {
    if (!(await hasWord(here))) return [];
    return this.run<WordDocument[]>("documents", {}, here);
  }

  /** The stories the Word documents' texts are in, in order. */
  async stories(here = documentHere(this.host)): Promise<string[]> {
    return (await hasWord(here)) ? this.run<string[]>("stories", {}, here) : [];
  }

  /** What the Word document on `frame` says, whole. */
  lowered(frame: string, here = documentHere(this.host)): Promise<LoweredDoc> {
    return this.run<LoweredDoc>("lowered", { frame }, here);
  }

  override async list(kind: string, within: string | null): Promise<string[]> {
    return (await hasWord(this.host)) ? super.list(kind, within) : [];
  }

  /** Put a Word file on `page`, else on the one in view. */
  async place(
    fileName: string,
    bytes: Uint8Array,
    page: string | undefined,
    here = documentHere(this.host),
  ): Promise<PlacedDoc> {
    const { activePage } = await here.document.meta();
    page ??= activePage ? `page:${activePage}` : undefined;
    return this.run<PlacedDoc>("placeDoc", { fileName, page }, here, bytes);
  }
}

/** Whether a page item carries the module's label: a document without one is
 *  told so without the module's engine. */
async function hasWord(host: BundleHost): Promise<boolean> {
  type Node = {
    children?: Node[] | null;
    pluginMetadata?: { key: string }[] | null;
  };
  const has = (nodes: readonly Node[]): boolean =>
    nodes.some(
      (n) =>
        n.pluginMetadata?.some((m) => m.key === LABEL_KEY) ||
        has(n.children ?? []),
    );
  return has((await host.document.tree()) as readonly Node[]);
}

/** The page item `address` names, as the wire has it. */
export function itemOf(address: string): ElementId {
  const at = parseAddress(address);
  const id = at && toElementId(at);
  if (!id) throw new Error(`unknownAddress: ${address} is no page item`);
  return id;
}
