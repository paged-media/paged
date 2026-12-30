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
// The deck as its Rust model sees it (`slide-model`, slide ADR 729): one
// implementation of the module's objects and commands, which the application
// host calls directly.

import { bytesToBase64, hostHere } from "@paged-media/helpers";
import { ModuleModel, type ModelCall } from "@paged-media/helpers/module-model";
import { refusalText } from "@paged-media/panel-kit";
import type {
  BundleHost,
  ElementId,
  MutationInput,
} from "@paged-media/plugin-api";
import { parseAddress, toElementId } from "@paged-media/plugin-sdk";

import { changed, edit } from "./edit.js";
import type { GalleryTheme } from "./engine.js";

const PLUGIN_ID = "media.paged.slide";
const REPORT_PART = "import/report.json";

export interface DeckModelOptions {
  engine(): Promise<{ call(): ModelCall }>;
  /** The active slide's page id, or null. */
  activePage(): string | null;
  /** The themes read from files in this session. */
  themes?(): readonly GalleryTheme[];
}

export class DeckModel extends ModuleModel {
  constructor(host: BundleHost, options: DeckModelOptions) {
    super(host, {
      pluginId: PLUGIN_ID,
      call: async () => (await options.engine()).call(),
      around: () => ({
        active: options.activePage(),
        themes: options.themes?.() ?? [],
      }),
      explain: refusalText,
    });
  }

  /** The ids of a kind's objects. */
  override async list(kind: string, within: string | null): Promise<string[]> {
    return (await this.maybeDeck()) ? super.list(kind, within) : [];
  }

  /** Set properties of slides, in one undo step. Whether anything changed. */
  async write(
    sets: readonly { slide: string; path: string; value: unknown }[],
    here = hostHere(this.host),
  ): Promise<boolean> {
    if (sets.length === 0) return false;
    const ops = sets.map(({ slide, path, value }) => ({
      op: "set",
      address: `plugin:${PLUGIN_ID}/slide/${slide}`,
      path,
      value,
    }));
    const batch = await this.plan(ops, here);
    if (batch.length === 0) return false;
    const mutation = { op: "batch", args: { ops: batch } } as MutationInput;
    return changed(await edit(here, batch.length === 1 ? batch[0]! : mutation));
  }

  /** Whether the document can be a deck at all: every other one is told so
   *  without the module's engine. */
  private async maybeDeck(): Promise<boolean> {
    const { document, parts } = this.host;
    if (await document.getDocumentMetadata().catch(() => null)) return true;
    type Row = { pluginMetadata?: { key: string }[] };
    const pages = await document.collection<Row>("pages");
    const own = `x-paged:${PLUGIN_ID}`;
    if (pages.some((p) => p.pluginMetadata?.some((m) => m.key === own)))
      return true;
    if (!this.host.supports("storage.parts@1")) return false;
    return (await parts.read(REPORT_PART).catch(() => null)) !== null;
  }
}

/** What of a picture file the model needs to know its format and size. */
export const pictureHead = (bytes: Uint8Array): string =>
  bytesToBase64(bytes.subarray(0, 64 * 1024));

/** The page item `address` names. */
export function itemOf(address: string): ElementId {
  const at = parseAddress(address);
  const id = at && toElementId(at);
  if (!id) throw new Error(`unknownAddress: ${address} is no page item`);
  return id;
}

/** The page the slide `address` is. */
export const pageOfSlide = (address: string): string =>
  address.slice(address.lastIndexOf("/") + 1);
