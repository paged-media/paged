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

// The image panel's first row: take the selected frame's picture in, Live,
// Apply and Reset. Where the picture is the document itself there is no frame
// to take or to show it in, so Apply is there only while Live is off.

import { Checkbox, space } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { ownPicture } from "../own-picture";
import type { ImageSession } from "../session";

const P = defineMessages("image.panel", {
  ingestFrame: "Use selected frame",
  ingestFrameTitle: "Load the selected image frame into the panel",
  liveTitle:
    "Sliders update the frame as they move; full resolution follows when " +
    "they rest",
  liveOwnTitle:
    "Sliders change the picture as they move; full resolution follows when " +
    "they rest",
  live: "Live",
  working: "Working…",
  loadFirst: "Load an image first",
  applyTitle:
    "Show the adjusted image in its frame (the placed file is unchanged)",
  applyOwnTitle: "Show the picture with its adjustments",
  apply: "Apply",
  resetTitle: "Return every adjustment to its starting value",
  reset: "Reset",
});

export function CommitButtons({
  session,
  busy,
  disabled,
  live,
  onReset,
}: {
  session: ImageSession;
  busy: boolean;
  disabled: boolean;
  live: boolean;
  /** The panel's own pickers go back with the adjustments. */
  onReset(): void;
}) {
  const { t } = useStrings();
  const own = ownPicture(session);
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: space[2],
      }}
    >
      {own ? null : (
        <button
          type="button"
          disabled={busy}
          onClick={() => void session.ingestSelection()}
          title={t(P.ingestFrameTitle)}
        >
          {t(P.ingestFrame)}
        </button>
      )}
      <Checkbox
        label={t(P.live)}
        checked={live}
        onChange={(on) => session.setLivePreview(on)}
        labelProps={{ title: t(own ? P.liveOwnTitle : P.liveTitle) }}
        inputProps={{ "data-image-live-preview": true }}
      />
      {own && live ? null : (
        <button
          type="button"
          disabled={disabled}
          title={
            disabled
              ? t(busy ? P.working : P.loadFirst)
              : t(own ? P.applyOwnTitle : P.applyTitle)
          }
          onClick={() => void session.apply()}
        >
          {t(P.apply)}
        </button>
      )}
      <button
        type="button"
        data-image-reset
        disabled={busy}
        title={t(P.resetTitle)}
        onClick={() => {
          // Every stage back to identity, the extended ones included.
          void session.reset();
          onReset();
        }}
      >
        {t(P.reset)}
      </button>
    </div>
  );
}
