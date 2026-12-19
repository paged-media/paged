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

// The control bar for a text frame selected as an object (09.27; editor
// ADR 1254, as amended): which paint a colour change acts on, said before
// the paints. "Apply to" names the target the fill and stroke cluster's J
// switches between, the text inside the frame or the frame itself; the
// text's fill (`frameTextFillColor`, all the text the frame shows, engine
// ADR 1397), the frame's fill and the frame's stroke each have a chip of
// their own, so the frame's stroke is never the text's; Swap trades the
// frame's fill and stroke in one step, never the text's. In raster editing
// J stays the Healing tool's (the frame tool's key outranks the host's,
// IMG-3).

import {
  useObjectModel,
  useObjectProperty,
  useOptionalFormattingAffects,
  useSelection,
  type ControlContribution,
  type ControlGroupContribution,
} from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";

import { BarButton, BarReadout, PaintControl } from "./kit";
import { OB } from "./messages";
import { barContribution, type BarContribution } from "./types";

const TEXT_FRAME = [BAR_CONTEXT.textFrame] as const;

/** The paint a colour change acts on now: the text's or the frame's. */
function useTarget(): { text: boolean; toggle: (() => void) | null } {
  const affects = useOptionalFormattingAffects();
  return {
    text: affects?.affects === "text",
    toggle: affects ? affects.toggleAffects : null,
  };
}

function ApplyTo() {
  const strings = useStrings();
  const { text } = useTarget();
  return (
    <BarReadout testId="apply-to" title={strings.t(OB.applyToTitle)}>
      {strings.t(text ? OB.textFill : OB.frameFill)}
    </BarReadout>
  );
}

function TextFill() {
  const strings = useStrings();
  const field = useObjectProperty({ path: "frameTextFillColor" });
  return (
    <PaintControl
      field={field}
      testId="text-fill"
      label={strings.t(OB.textFill)}
    />
  );
}

function FrameFill() {
  const strings = useStrings();
  const field = useObjectProperty({ path: "frameFillColor" });
  return (
    <PaintControl
      field={field}
      testId="frame-fill"
      label={strings.t(OB.frameFill)}
    />
  );
}

function FrameStroke() {
  const strings = useStrings();
  const field = useObjectProperty({ path: "frameStrokeColor" });
  return (
    <PaintControl
      field={field}
      testId="frame-stroke"
      label={strings.t(OB.frameStroke)}
    />
  );
}

/** J: the other target, named on the button. */
function SwitchTarget() {
  const strings = useStrings();
  const { text, toggle } = useTarget();
  const other = strings.t(text ? OB.frameFill : OB.textFill);
  return (
    <BarButton
      testId="switch-target"
      title={strings.t(OB.switchTitle, { target: other })}
      keys="J"
      disabled={!toggle}
      onClick={() => toggle?.()}
    >
      {strings.t(OB.switchTarget, { target: other })}
    </BarButton>
  );
}

/** Swap the frame's fill and stroke in one step. Only the frame's: the
 *  text has no stroke here, so with the text as the target Swap says to
 *  switch to the frame first. */
function SwapFramePaints() {
  const strings = useStrings();
  const { text } = useTarget();
  const model = useObjectModel();
  const { elementSelection } = useSelection();
  const fill = useObjectProperty({ path: "frameFillColor" });
  const stroke = useObjectProperty({ path: "frameStrokeColor" });
  const read = (f: typeof fill) =>
    f.state.state === "value" ? f.state.value : null;
  const ready =
    !text &&
    model !== null &&
    elementSelection.length === 1 &&
    fill.state.state === "value" &&
    stroke.state.state === "value";
  return (
    <BarButton
      testId="swap-frame-paints"
      title={strings.t(text ? OB.swapNeedsFrame : OB.swapTitle)}
      keys="X"
      disabled={!ready}
      onClick={() => {
        if (!ready || !model) return;
        const address = model.addressOf(elementSelection[0]!);
        void model.objects.batch(
          [
            {
              op: "set",
              address,
              path: "frameFillColor",
              value: read(stroke),
            },
            {
              op: "set",
              address,
              path: "frameStrokeColor",
              value: read(fill),
            },
          ],
          { label: strings.t(OB.swap) },
        );
      }}
    >
      {strings.t(OB.swap)}
    </BarButton>
  );
}

export function textFrameContribution(): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    g("fillTarget", t(OB.fillTarget), TEXT_FRAME, 7, {
      // Under the frame's own group (75): a narrow bar keeps Edit text,
      // columns and the thread, and this shrinks to its label first.
      priority: 72,
      collapse: "label",
      compact: { hides: ["paged.layout.frameStroke"] },
    }),
  ];
  const controls: ControlContribution[] = [
    c("applyTo", "fillTarget", t(OB.applyTo), TEXT_FRAME, {
      type: "readout",
      minWidth: 60,
      render: ApplyTo,
    }),
    c("frameTextFill", "fillTarget", t(OB.textFill), TEXT_FRAME, {
      type: "swatch",
      property: "frameTextFillColor",
      minWidth: 112,
      aliases: ["text colour", "text color", "type colour"],
      render: TextFill,
    }),
    c("frameFill", "fillTarget", t(OB.frameFill), TEXT_FRAME, {
      type: "swatch",
      property: "frameFillColor",
      minWidth: 112,
      render: FrameFill,
    }),
    c("frameStroke", "fillTarget", t(OB.frameStroke), TEXT_FRAME, {
      type: "swatch",
      property: "frameStrokeColor",
      minWidth: 112,
      render: FrameStroke,
    }),
    c("swapFramePaints", "fillTarget", t(OB.swap), TEXT_FRAME, {
      type: "action",
      minWidth: 50,
      render: SwapFramePaints,
    }),
    c("switchTarget", "fillTarget", t(OB.applyTo), TEXT_FRAME, {
      type: "action",
      command: "paged.fillStroke.toggleAffects",
      minWidth: 92,
      render: SwitchTarget,
    }),
  ];
  return { groups, controls };
}
