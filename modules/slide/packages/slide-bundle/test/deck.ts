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
// A deck without the document engine: its slides and its label as the
// host's doors answer them, what is asked of the engine (the labels are
// written, nothing else is done), and the deck's model (the real slide
// wasm) over that host.

import type { BundleHost } from "@paged-media/plugin-api";

import { slideEngine } from "../src/engine";
import { DeckModel } from "../src/model";
import { SLIDE_KEY } from "../src/slides-model";

export interface Mutation {
  op: string;
  args: Record<string, any>;
}

export interface FakeDeck {
  /** The document label's data; none where it is left out. */
  label?: object;
  /** Each slide's own label data, by page id. */
  slides?: Record<string, object>;
  collections?: Record<string, object[]>;
  tree?: object[];
  activePage?: string;
  /** More of the host. */
  host?: object;
  /** More of `host.document`. */
  document?: object;
}

const envelope = (data: object) => ({ v: 1, data });

export function fakeDeck(deck: FakeDeck = {}) {
  const sent: Mutation[] = [];
  let label: object | null = deck.label ? envelope(deck.label) : null;
  const pages = Object.entries(deck.slides ?? { p1: {} }).map(
    ([selfId, data]) => ({
      selfId,
      pluginMetadata: [
        { key: SLIDE_KEY, value: JSON.stringify(envelope(data)) },
      ],
    }),
  );
  const collections: Record<string, object[]> = { pages, ...deck.collections };
  const write = ({ op, args }: Mutation) => {
    if (op === "batch") for (const m of args.ops as Mutation[]) write(m);
    if (op === "setDocumentMetadata") label = JSON.parse(args.value);
    if (op !== "setPageMetadata") return;
    const page = pages.find((p) => p.selfId === args.page)!;
    page.pluginMetadata[0]!.value = args.value;
  };
  const host = {
    supports: (door: string) => door !== "document.keep@1",
    parts: { read: async () => null },
    storage: { get: () => undefined },
    log: { info() {}, warn() {}, debug() {}, error() {} },
    document: {
      onDidOpen: () => ({ dispose() {} }),
      onDidChange: () => ({ dispose() {} }),
      getDocumentMetadata: async () => label,
      collection: async (name: string) => collections[name] ?? [],
      tree: async () => deck.tree ?? [],
      mutate: async (m: Mutation) => {
        sent.push(m);
        write(m);
        return { applied: true, createdId: null, pageIds: [] };
      },
      ...deck.document,
    },
    ...deck.host,
  } as unknown as BundleHost;
  const model = new DeckModel(host, {
    engine: slideEngine,
    activePage: () => deck.activePage ?? null,
  });
  /** The operations of the last batch. */
  const ops = () => (sent.at(-1)?.args.ops ?? sent.slice(-1)) as Mutation[];
  return { host, sent, ops, model };
}
