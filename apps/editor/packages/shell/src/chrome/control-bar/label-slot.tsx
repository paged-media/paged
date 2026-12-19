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

// A control's word beside its own label (editor ADR 1254, amendment of
// 2026-12-19): "Leading · Local". The bar draws a field's label row, the
// control draws itself under it; what the control has to say about its
// value goes into that row through this slot, so every control keeps the
// one line it shares with the others. Drawn anywhere else (a panel, a
// test of the field alone) it stands where it is written.

import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The label row's place for a control's own word; null outside a field. */
export const BarLabelSlot = createContext<HTMLElement | null>(null);

/** `children` in the field's label row. */
export function InLabelRow({ children }: { children: ReactNode }) {
  const slot = useContext(BarLabelSlot);
  return slot ? createPortal(children, slot) : <>{children}</>;
}
