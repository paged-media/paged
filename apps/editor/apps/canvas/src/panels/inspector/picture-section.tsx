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

// Direct Layout 15.07 (ADR 1248) — the Properties inspector's Picture
// section, the one a placed picture leads with: Adjust crop first (it
// enters the frame's content level, as the toolbar's level control does,
// D-05), then the fitting rows. Leading with it keeps the crop in reach
// at a narrow dock without scrolling past the frame's own settings.

import {
  CompositionRenderer,
  useEditContextEntry,
  useSelection,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import { frameFittingComposition } from "../geometry/frame-fitting.composition";

const M = defineMessages("app.pictureSection", {
  adjustCrop: "Adjust crop",
  adjustCropHint: "Move and scale the picture inside its frame",
});

export function PictureSection() {
  const strings = useStrings();
  const { elementSelection } = useSelection();
  const { enterFrameLevel } = useEditContextEntry();
  const one = elementSelection.length === 1 ? elementSelection[0]! : null;
  return (
    <div className="flex flex-col gap-2" data-picture-section="">
      <button
        type="button"
        data-adjust-crop=""
        disabled={one === null}
        title={strings.t(M.adjustCropHint)}
        className="h-[28px] rounded-[6px] border border-input text-xs font-semibold disabled:opacity-50"
        onClick={() => {
          if (one) void enterFrameLevel(one, "content");
        }}
      >
        {strings.t(M.adjustCrop)}
      </button>
      <CompositionRenderer composition={frameFittingComposition(strings)} />
    </div>
  );
}
