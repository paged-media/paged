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

// A panel's find or filter field, shown when its menu asks for it: it takes
// the focus, and Escape empties it, then puts it away.

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

import { isEscapeKey } from "@paged-media/shell";

export function PanelSearch({
  label,
  value,
  onChange,
  onClose,
  onEnter,
  data,
  children,
}: {
  /** Its name, and its words while it is empty. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
  onEnter?: () => void;
  /** `data-*` hooks of the field. */
  data?: Readonly<Record<`data-${string}`, string>>;
  /** What it found, below it. */
  children?: ReactNode;
}) {
  // Asked for from a menu: the field takes the focus once the menu has
  // given it back.
  const field = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => field.current?.focus());
    return () => clearTimeout(timer);
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && onEnter) {
      e.preventDefault();
      onEnter();
    }
    if (isEscapeKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      if (value !== "") onChange("");
      else onClose();
    }
  };
  return (
    <div className="pg-panel-find">
      <input
        ref={field}
        type="search"
        className="pg-panel-search"
        {...data}
        value={value}
        placeholder={label}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {children}
    </div>
  );
}
