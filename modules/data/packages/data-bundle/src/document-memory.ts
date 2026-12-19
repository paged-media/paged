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

// What the session keeps in memory of each open document, so that a document
// come back to is as it was left: what its session part does not save (data
// ADR 572, editor ADR 1245), and the engine with the rows its queries
// delivered and its remote sources fetched. The rest of the session is
// dropped with each document and comes back from the part.

import type { DataProviderRegistration } from "@paged-media/plugin-api";

import type { DataEngineLike } from "./engine";
import type { TextTarget } from "./issues";
import type { MergeTemplate } from "./merge";
import type { PropertyDraft } from "./property-session";
import type { QueryHandle } from "./query/store";
import type { RemoteSourceState } from "./remote";
import type { RecordsInUse } from "./result-ref";

/** The outcome of a query's or a transform's last run. */
export type LastRun = { rowCount?: number; error?: string };

/** A map of the session's, whatever it notes. */
export type Notes = Map<string, unknown>;

/** An engine set aside with its document. It serves the document again only
 *  while the document names the session version it holds. */
export interface SetAside {
  version: string;
  engine: DataEngineLike;
  store: QueryHandle | null;
  /** Copies of what the session noted of its runs and its placements. */
  notes: readonly Notes[];
  mergeFrames: TextTarget[];
  remote: ReadonlyMap<string, RemoteSourceState>;
  providers: ReadonlyMap<string, DataProviderRegistration>;
}

export interface DocumentMemory {
  engine: SetAside | null;
  records: RecordsInUse;
  /** The query the output reads, where one was chosen. */
  output: string | null;
  /** "Bind to data…": the property waiting for its data. */
  draft: PropertyDraft | null;
  /** The formatting locale: the session part has it once the engine ran. */
  locale: string;
  /** The template each merge read last: a consumed template is gone from its
   *  page, and a re-merge reuses it. */
  mergeTemplates: Map<string, MergeTemplate>;
  /** Asset reference → the content hash of what it gave in this document:
   *  another document's same reference may be another picture. */
  assetHashes: Map<string, string>;
  /** The session version that was live while the document's label named
   *  none, when a host.objects write labelled the document from there: an
   *  undo that takes the label away again reloads it. */
  unlabelledBase: string | null;
}

export const documentMemory = (): DocumentMemory => ({
  engine: null,
  records: { used: null, ranSql: new Map() },
  output: null,
  draft: null,
  locale: "en",
  mergeTemplates: new Map(),
  assetHashes: new Map(),
  unlabelledBase: null,
});
