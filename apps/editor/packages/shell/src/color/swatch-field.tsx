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

// A colour in a panel's row (Direct Layout 19.10): the swatch by its name
// with its chip, and under it, once pressed, the one swatch chooser. A
// panel never shows or asks for a swatch's id.

import { useFieldName } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import type { GradientSummary, SwatchSummary } from "@paged-media/client";
import { useId, useRef, useState } from "react";

import { useCollection } from "../catalog/use-collection";
import { useEscapeHandler } from "../interaction/escape-arbiter";
import { COLOR } from "./messages";
import { isNonePaint, paintName } from "./paint-name";
import { SwatchChooser, useChipPaint } from "./swatch-chooser";

/** So many swatches are found by looking; more get a search field. */
const SEARCH_FROM = 12;

export interface SwatchFieldProps {
  /** The swatch or gradient reference held; `null` is none. */
  value: string | null;
  /** A swatch was chosen; `null` for None. */
  onCommit: (value: string | null) => void;
  disabled?: boolean;
}

export function SwatchField({ value, onCommit, disabled }: SwatchFieldProps) {
  const strings = useStrings();
  const swatches = useCollection<SwatchSummary>("swatches") ?? [];
  const gradients = useCollection<GradientSummary>("gradients") ?? [];
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const face = useRef<HTMLButtonElement>(null);
  const id = useId();
  const row = useFieldName();
  const ref = isNonePaint(value) ? null : value;
  const { previews, ramps } = useChipPaint(
    ref && !ref.startsWith("Gradient/") ? [ref] : [],
    ref?.startsWith("Gradient/") ? [ref] : [],
  );
  const name = ref
    ? paintName(ref, [...swatches, ...gradients], strings.t(COLOR.gradient))
    : strings.t(COLOR.none);
  const paint = ref ? (ramps.get(ref) ?? previews.get(ref)?.rgbHex) : null;
  const shown = open && !disabled;
  const close = () => {
    setOpen(false);
    setQuery("");
    face.current?.focus();
  };
  useEscapeHandler({
    id: `paged.swatchField.${id}`,
    tier: "layer",
    isActive: () => shown,
    resolve: close,
  });
  return (
    <div data-swatch-field data-value={ref ?? ""}>
      <button
        ref={face}
        type="button"
        id={id}
        disabled={disabled}
        data-swatch-field-face
        aria-expanded={shown}
        aria-label={
          row["aria-label"] ? `${row["aria-label"]}: ${name}` : undefined
        }
        aria-labelledby={
          row["aria-labelledby"] ? `${row["aria-labelledby"]} ${id}` : undefined
        }
        title={name}
        onClick={() => (open ? close() : setOpen(true))}
        className="pg-select pg-select-face w-full"
      >
        <span
          aria-hidden="true"
          className="h-4 w-4 shrink-0 rounded border border-input"
          style={{
            background: ref
              ? (paint ?? "var(--pg-muted)")
              : "linear-gradient(135deg, transparent 45%, var(--status-error) 45% 55%, transparent 55%)",
          }}
        />
        <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-left">
          {name}
        </span>
      </button>
      {shown && (
        <div className="mt-2 flex flex-col gap-2" data-swatch-field-choices>
          {swatches.length > SEARCH_FROM && (
            <input
              type="search"
              className="pg-input w-full"
              value={query}
              placeholder={strings.t(COLOR.find)}
              aria-label={strings.t(COLOR.find)}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          <div style={{ maxHeight: 240, overflowY: "auto" }}>
            <SwatchChooser
              view="list"
              none
              swatches={swatches}
              current={ref}
              query={query}
              onPick={(next) => {
                close();
                onCommit(next);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
