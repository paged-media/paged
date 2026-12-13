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

// A §10 batch's types (data ADR 555): how a run partitions a dataset, the plan,
// the chain it paginates over and what each unit gives.

import type { LiveFrameCapacity } from "./live-chain";

/** How a §10 batch run partitions a dataset into generation units: one document
 *  per record, per group, or one paginated catalog. */
export type BatchMode =
  | { mode: "perRecord"; key?: string }
  | { mode: "perGroup"; by: string[] }
  | { mode: "oneCatalog" };

/** A §10 batch plan: the deterministic sequence of generation units (which
 *  records feed which output document). The executor lowers each unit through
 *  the normal pipeline — nothing renders at plan time. */
export interface BatchPlan {
  mode: "perRecord" | "perGroup" | "oneCatalog";
  units: { label: string; recordIndices: number[] }[];
  totalRecords: number;
}

/** A frame's content-box capacity in a chain: the live chain's shape. */
export type FrameCapacity = LiveFrameCapacity;

/** One executed §10 batch unit: a label + the paginated flow IR for that
 *  document (the same IR the live lower produces). */
export interface BatchRun {
  label: string;
  flow: unknown;
}
