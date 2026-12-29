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

// The Image panel's BRUSH PRESETS section: the one brush library the
// Brush Presets panel browses, never a second reader. Import adds an
// `.abr` (or a paged JSON file) to that library; Brush Presets opens the
// panel, where presets are previewed, applied, renamed and exported.

import { defineMessages, t } from "@paged-media/strings";

import type { UserBrushPreset } from "../../brush-presets";
import { note, sectionTitle } from "./styles";

const M = defineMessages("image.brushLibrary", {
  title: "Brush presets",
  count:
    "{count, plural, one {# preset in the library} other {# presets in the library}}",
  active: "Active · {name}",
  noneActive: "No preset active",
  import: "Import…",
  open: "Open brush presets",
  format:
    "Photoshop `.abr` files carry brush parameters, not pixels: importing " +
    "adds their presets to the brush presets library, beside your own.",
});

export function BrushLibrarySection({
  presets,
  active,
  onImport,
  onOpen,
}: {
  presets: readonly UserBrushPreset[];
  active: string | null;
  onImport: () => void;
  onOpen: () => void;
}) {
  const current = presets.find((p) => p.id === active) ?? null;
  return (
    <div data-image-brush-library>
      <div style={sectionTitle}>{t(M.title)}</div>
      <div className="pg-row" data-image-brush-library-summary>
        <span style={{ flex: 1 }}>{t(M.count, { count: presets.length })}</span>
        <span>
          {current ? t(M.active, { name: current.name }) : t(M.noneActive)}
        </span>
      </div>
      <div className="pg-row">
        <button type="button" data-image-abr-load onClick={onImport}>
          {t(M.import)}
        </button>
        <button type="button" data-image-open-brush-presets onClick={onOpen}>
          {t(M.open)}
        </button>
      </div>
      <div style={note}>{t(M.format)}</div>
    </div>
  );
}
