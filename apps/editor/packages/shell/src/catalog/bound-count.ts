/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// How many values a schema section holds that are bound to data (renderer
// v2): every property field reports whether its value is bound, and the
// section counts them, so a CLOSED section still says "1 bound value" and
// the Changed view keeps a section whose only change is a binding. The
// fields stay mounted while their section is closed or hidden, so the
// count is the current one. Outside a counting section a report is a
// no-op.

import { createContext, useContext, useEffect, useId } from "react";

/** The bound fields of one section. */
export class BoundCount {
  private readonly bound = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private n = 0;

  set(key: string, isBound: boolean): void {
    const had = this.bound.has(key);
    if (had === isBound) return;
    if (isBound) this.bound.add(key);
    else this.bound.delete(key);
    this.changed();
  }

  delete(key: string): void {
    if (this.bound.delete(key)) this.changed();
  }

  count = (): number => this.n;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private changed(): void {
    this.n = this.bound.size;
    for (const l of [...this.listeners]) l();
  }
}

export const BoundCountContext = createContext<BoundCount | null>(null);

/** Report this field's bound state to the section it is in. */
export function useReportBound(isBound: boolean): void {
  const counter = useContext(BoundCountContext);
  const key = useId();
  useEffect(() => {
    counter?.set(key, isBound);
  }, [counter, key, isBound]);
  useEffect(() => {
    if (!counter) return;
    return () => counter.delete(key);
  }, [counter, key]);
}
