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

// Ink on the text bar (study 09.17): the text's fill as its colour and
// its swatch, chosen from the document's swatches. The chip is the
// swatch's own colour (`colorPreview`, the chooser's paint), the select
// its name, its title the name and value ("Black · #161619"); its ↗ is
// the Swatches panel.

import type { SwatchSummary } from "@paged-media/client";
import {
  useChipPaint,
  useCollection,
  useContentSelection,
  useObjectProperty,
} from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";

import { TEXT } from "./messages";
import { readingOf, TextSelect } from "./select";

/** Swatches the bar offers for text: not gradients or patterns (the
 *  Swatches panel, its ↗, has those). */
const NOT_INK = new Set(["gradient", "pattern"]);

export function Ink() {
  const strings = useStrings();
  const field = useObjectProperty({
    path: "characterFillColor",
    scope: "content",
  });
  const swatches = (useCollection<SwatchSummary>("swatches") ?? []).filter(
    (s) => !NOT_INK.has(s.kind),
  );
  const { contentSelection } = useContentSelection();
  const reading = readingOf(field, !!contentSelection);
  const id = reading.kind === "value" ? reading.value : "";
  const { previews } = useChipPaint(id ? [id] : []);
  const hex = id ? (previews.get(id)?.rgbHex ?? null) : null;
  const swatch = swatches.find((s) => s.selfId === id);
  const name = (v: string) =>
    v === ""
      ? strings.t(TEXT.noInk)
      : (swatches.find((s) => s.selfId === v)?.name ?? v);
  const shownName = swatch?.name ?? (id ? id : strings.t(TEXT.noInk));
  return (
    <span
      data-ink=""
      data-ink-swatch={id || undefined}
      data-ink-hex={hex ?? undefined}
      style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
    >
      <TextSelect
        field={field}
        label={strings.t(TEXT.ink)}
        title={strings.t(TEXT.inkTitle, {
          name: hex ? `${shownName} · ${hex.toUpperCase()}` : shownName,
        })}
        testId="ink"
        options={swatches.map((s) => [s.selfId, s.name] as const)}
        nameOf={name}
        width={62}
        before={
          <span
            aria-hidden="true"
            data-ink-chip=""
            style={{
              width: 14,
              height: 14,
              borderRadius: 3,
              border: "1px solid var(--chrome-divider)",
              background: reading.kind === "value" && hex ? hex : "transparent",
              flexShrink: 0,
            }}
          />
        }
      />
    </span>
  );
}
