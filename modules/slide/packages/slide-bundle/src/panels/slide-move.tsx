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

// Move to… (Direct Layout 28.01): the Slides panel's keyboard destination
// picker. The position is typed into the host's numeric field (1 to the
// slide count); Enter or Move moves the slide there in one undo step, and
// Escape or Cancel closes the picker without a write. What the move did is
// said by the panel's status line, and the moved slide stays the active
// one, its thumbnail focused.

import type { BundleHost } from "@paged-media/plugin-api";
import { color } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import * as React from "react";

import { SLIDES } from "../messages.js";

export interface MovePickerProps {
  host: BundleHost;
  /** The 1-based number of the slide that moves. */
  number: number;
  count: number;
  /** Move the slide to `position` (1-based). */
  onMove(position: number): void;
  onCancel(): void;
}

export function MovePicker(props: MovePickerProps): React.ReactElement {
  const { t } = useStrings();
  const NumericField = props.host.widgets.NumericField;
  const [position, setPosition] = React.useState(props.number);
  // The value the field committed last, read by the Enter that commits it
  // (the field commits in its own key handler, before this one runs).
  const typed = React.useRef(props.number);
  const box = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    box.current?.querySelector<HTMLElement>("input")?.focus();
  }, []);
  const valid = (p: number) =>
    Number.isInteger(p) && p >= 1 && p <= props.count;
  return (
    <div
      ref={box}
      data-slide-move-picker={props.number}
      role="group"
      aria-label={t(SLIDES.moveToTitle, { number: props.number })}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          // The position as typed: a refused entry (outside the deck)
          // moves nothing and the picker stays.
          const raw = (e.target as HTMLInputElement).value ?? "";
          const typedNow = Number(raw.trim().replace(",", "."));
          const p =
            raw.trim() === "" || !Number.isFinite(typedNow)
              ? typed.current
              : typedNow;
          if (valid(p) && p !== props.number) props.onMove(p);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onCancel();
        }
      }}
      style={{
        display: "grid",
        gap: 6,
        padding: 6,
        marginTop: 4,
        border: `1px solid ${color.border}`,
        borderRadius: 4,
        fontSize: "var(--dock-text-2, 13px)",
      }}
    >
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <span>{t(SLIDES.position)}</span>
        <NumericField
          value={position}
          min={1}
          max={props.count}
          step={1}
          precision={0}
          ariaLabel={t(SLIDES.position)}
          onCommit={(v) => {
            const p = Math.round(v);
            typed.current = p;
            setPosition(p);
          }}
        />
        <span style={{ opacity: 0.7 }}>
          {t(SLIDES.positionRange, { count: props.count })}
        </span>
      </div>
      <div style={{ opacity: 0.7 }}>
        {t(SLIDES.moveKeeps, { number: props.number })}
      </div>
      <div style={{ display: "flex", gap: 4, justifyContent: "flex-end" }}>
        <button type="button" data-slide-move-cancel onClick={props.onCancel}>
          {t(SLIDES.cancel)}
        </button>
        <button
          type="button"
          data-slide-move-commit
          disabled={!valid(position) || position === props.number}
          onClick={() => props.onMove(position)}
        >
          {t(SLIDES.move)}
        </button>
      </div>
    </div>
  );
}
