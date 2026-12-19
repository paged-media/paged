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
// Editor ADR 1245 — the query the output reads (Data Merge, Repeat with
// data, the batch plan, the record navigator): a query or a view of one
// (data ADR 568), chosen in the data workspace's Choose records, the
// Bindings panel's "Records from" or the Dataset panel's query; else the
// first query. Kept in memory, like the stepper's record: a production run
// names its own.

export interface OutputState {
  /** The query the output reads, where one was chosen and is defined. */
  output?: string;
}

export interface OutputMethods {
  /** Choose the query the output reads; null: the first query. */
  setOutput?(query: string | null): void;
  /** The chosen query while it is defined, else the first, else null. */
  outputQuery?(): string | null;
}

export function outputChoice(
  queries: ReadonlyMap<string, unknown>,
  emit: () => void,
  /** Where the choice is kept: with its document. */
  memory: () => { output: string | null },
) {
  const chosen = () => {
    const { output } = memory();
    return output !== null && queries.has(output) ? output : null;
  };
  return {
    state(): OutputState {
      const q = chosen();
      return q === null ? {} : { output: q };
    },
    methods: {
      setOutput(query: string | null): void {
        memory().output = query;
        emit();
      },
      outputQuery(): string | null {
        return chosen() ?? queries.keys().next().value ?? null;
      },
    } satisfies Required<OutputMethods>,
  };
}
