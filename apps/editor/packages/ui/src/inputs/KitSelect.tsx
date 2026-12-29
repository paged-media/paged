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

// The dropdown of the field catalog: a native <select> in the one look of
// every dropdown (`.pg-select`, editor ADR 1251), named by its row. `soft`
// renders the value muted (a placeholder-like choice).

import type { ReactNode, SelectHTMLAttributes } from "react";
import { useFieldName } from "@paged-media/panel-kit";

export interface KitSelectProps extends Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  "className"
> {
  /** Muted value text (the kit's `soft` variant). */
  soft?: boolean;
  /** Extra classes on the wrapper. */
  className?: string;
  children: ReactNode;
}

export function KitSelect({
  soft,
  className = "",
  children,
  disabled,
  ...rest
}: KitSelectProps) {
  // Named by its row's label when the caller gives it no name.
  const named = useFieldName(rest);
  return (
    <span className={`inline-flex w-full min-w-0 ${className}`}>
      <select
        {...rest}
        {...named}
        disabled={disabled}
        className="pg-select w-full min-w-0"
        style={soft ? { color: "var(--pg-text-secondary)" } : undefined}
      >
        {children}
      </select>
    </span>
  );
}
