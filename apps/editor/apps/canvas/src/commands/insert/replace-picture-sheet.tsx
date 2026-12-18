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

// The Place image sheet's body (Direct Layout 13.09), loaded the first
// time a dropped picture would replace a frame's (`replace-picture.tsx`).

import type { CSSProperties } from "react";

import {
  ModalDialog,
  ModalDialogTitle,
  useEscapeHandler,
} from "@paged-media/shell";
import { color, radius } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import type {
  ReplacePictureAnswer,
  ReplacePictureFacts,
} from "./replace-picture";

const M = defineMessages("app.replacePicture", {
  title: "Place image",
  replace: "Replace picture",
  newFrame: "New frame",
  incoming: "Incoming",
  current: "Current",
  embedded: "Embedded picture",
  frameSize: "Frame size",
  sizeMm: "{w} × {h} mm",
  effects: "Frame effects",
  effectsKept: "Kept",
  only: "Only the picture inside {frame} will change.",
  cancel: "Cancel",
});

const MM_PER_PT = 25.4 / 72;
const mm = (pt: number) => (Math.round(pt * MM_PER_PT * 10) / 10).toString();

export function ReplacePictureBody({
  facts,
  answer,
}: {
  facts: ReplacePictureFacts;
  answer: (a: ReplacePictureAnswer) => void;
}) {
  const strings = useStrings();
  useEscapeHandler({
    id: "paged.replacePicture",
    tier: "modal",
    isActive: () => true,
    resolve: () => answer("cancel"),
  });
  const rows: Array<[string, string, string]> = [
    ["incoming", strings.t(M.incoming), facts.incoming],
    ["current", strings.t(M.current), facts.current ?? strings.t(M.embedded)],
    ...(facts.sizePt
      ? ([
          [
            "size",
            strings.t(M.frameSize),
            strings.t(M.sizeMm, {
              w: mm(facts.sizePt[0]),
              h: mm(facts.sizePt[1]),
            }),
          ],
        ] as Array<[string, string, string]>)
      : []),
    ["effects", strings.t(M.effects), strings.t(M.effectsKept)],
  ];
  return (
    <ModalDialog
      onClose={() => answer("cancel")}
      data-replace-picture=""
      style={dialogStyle}
    >
      <ModalDialogTitle id="replace-picture-title" style={titleStyle}>
        {strings.t(M.title)}
      </ModalDialogTitle>
      <dl style={factsStyle}>
        {rows.map(([id, label, value]) => (
          <div
            key={id}
            data-replace-picture-fact={id}
            style={{ display: "contents" }}
          >
            <dt style={{ color: color.mutedFg }}>{label}</dt>
            <dd style={{ margin: 0 }}>{value}</dd>
          </div>
        ))}
      </dl>
      <p style={{ margin: "0 0 12px" }}>
        {strings.t(M.only, { frame: facts.frame })}
      </p>
      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button"
          data-replace-picture-answer="new-frame"
          onClick={() => answer("new-frame")}
          style={buttonStyle}
        >
          {strings.t(M.newFrame)}
        </button>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          data-replace-picture-answer="cancel"
          onClick={() => answer("cancel")}
          style={buttonStyle}
        >
          {strings.t(M.cancel)}
        </button>
        <button
          type="button"
          data-replace-picture-answer="replace"
          autoFocus
          onClick={() => answer("replace")}
          style={{ ...buttonStyle, fontWeight: 600 }}
        >
          {strings.t(M.replace)}
        </button>
      </div>
    </ModalDialog>
  );
}

const dialogStyle: CSSProperties = {
  width: "min(420px, 92vw)",
  padding: 16,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
  boxShadow: "0 16px 48px rgba(0,0,0,0.5)",
  fontSize: 12,
};

const titleStyle: CSSProperties = {
  margin: "0 0 12px",
  fontSize: 14,
  fontWeight: 600,
};

const factsStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "120px 1fr",
  gap: "4px 8px",
  margin: "0 0 12px",
};

const buttonStyle: CSSProperties = {
  padding: "4px 12px",
  borderRadius: radius.sm,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
  fontSize: 12,
  cursor: "pointer",
};
