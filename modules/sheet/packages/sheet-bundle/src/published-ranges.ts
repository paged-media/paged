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

// The ranges of the workbook published as datasets (ADR 323 phase 2). They
// are the document's: withdrawn while another one is on screen, and
// published again when it is back with its workbook.

import type {
  BundleHost,
  DataProviderHandle,
  ProviderRecordSet,
} from "@paged-media/plugin-api";

import { PLUGIN_ID } from "./object-model";

/** A published range, as the author named it. */
export interface PublishedRange {
  name: string;
  range: string;
  header: boolean;
}

export interface PublishedRanges {
  /** Publish `range`; a range published under `name` before gives way.
   *  Answers the dataset's id. */
  publish(r: PublishedRange): string;
  /** The workbook changed: consumers hear of the new revision. */
  changed(): void;
  /** Withdraw the one published under `name`, or all; answers what they
   *  were. */
  withdraw(name?: string): PublishedRange[];
}

export function publishRanges(
  host: BundleHost,
  snapshot: (range: string, header: boolean) => ProviderRecordSet,
  revisionNow: () => string,
): PublishedRanges {
  const published = new Map<
    string,
    { of: PublishedRange; handle: DataProviderHandle; revision: string }
  >();
  return {
    publish(of) {
      if (!host.dataProviders)
        throw new Error("no data-provider registry is wired");
      const { name, range, header } = of;
      const id = `${PLUGIN_ID}.dataset.${name}`;
      published.get(id)?.handle.dispose();
      const first = snapshot(range, header);
      const revision = revisionNow();
      const handle = host.dataProviders.register({
        id,
        category: "dataset",
        schema: first.schema,
        revision,
        getSnapshot: () => snapshot(range, header),
      });
      published.set(id, { of, handle, revision });
      return id;
    },
    changed() {
      if (published.size === 0) return;
      const revision = revisionNow();
      for (const p of published.values()) {
        if (p.revision === revision) continue;
        p.revision = revision;
        p.handle.update(revision);
      }
    },
    withdraw(name) {
      const were: PublishedRange[] = [];
      for (const [id, p] of [...published]) {
        if (name !== undefined && p.of.name !== name) continue;
        published.delete(id);
        p.handle.dispose();
        were.push(p.of);
      }
      return were;
    },
  };
}
