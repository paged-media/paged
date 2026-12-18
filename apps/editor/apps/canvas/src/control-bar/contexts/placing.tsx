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

// The control bar while a picture is loaded for placing (CB-2a, study
// 09.25; the `paged.layout.loaded` context): the file held, where a click
// would put it, named as the pointer moves (the drop zone's hit test and
// intent, editor ADR 1205), the page, the verb (Place, or Replace over a
// frame that holds a picture, which asks first), the explicit New frame
// answer over a frame, and Cancel (Escape), which puts the load down and
// changes nothing. What is held and where it goes is the shell's pending
// placement (`placementLoad`); the bar only reads it and sets New frame.

import { useSyncExternalStore } from "react";

import {
  cancelPendingPlacement,
  onPlacementArmedChange,
  placementLoad,
  setPlacementNewFrame,
  useEditorScope,
  type ControlContribution,
  type ControlGroupContribution,
  type PlacementLoad,
} from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { t, useStrings, type Strings } from "@paged-media/strings";

import { BarButton, BarReadout } from "./kit";
import { HC, OB } from "./messages";
import { barContribution, type BarContribution } from "./types";

const LOADED = [BAR_CONTEXT.loaded] as const;

/** The armed placement's load, followed. */
function usePlacementLoad(): PlacementLoad | null {
  const scope = useEditorScope();
  return useSyncExternalStore(
    (listener) => onPlacementArmedChange(scope, listener),
    () => placementLoad(scope),
    () => null,
  );
}

/** What a click at the pointer does, in the bar's words (pure). */
export function placingWords(
  strings: Pick<Strings, "t">,
  load: PlacementLoad,
): {
  destination: string;
  kind: "frame" | "picture" | "page" | "pasteboard" | "none";
  verb: "place" | "replace";
  hint: string;
} {
  const intent = load.destination?.intent.intent ?? null;
  const target = load.destination?.target.kind ?? null;
  const kind =
    intent === "place-in-frame"
      ? "frame"
      : intent === "replace-frame-content"
        ? "picture"
        : target === "pasteboard"
          ? "pasteboard"
          : target === "page" || target === "frame"
            ? "page"
            : "none";
  const replace = kind === "picture" && !load.newFrame;
  const destination =
    kind === "frame"
      ? strings.t(OB.placeEmptyFrame)
      : kind === "picture"
        ? strings.t(OB.placePictureFrame)
        : kind === "pasteboard"
          ? strings.t(OB.placePasteboard)
          : kind === "page"
            ? strings.t(OB.placeNewFrame)
            : "—";
  const hint = replace
    ? strings.t(OB.placeHintReplace)
    : load.newFrame && (kind === "frame" || kind === "picture")
      ? strings.t(OB.placeHintNewFrame)
      : kind === "frame"
        ? strings.t(OB.placeHintFrame)
        : strings.t(HC.placingHint);
  return { destination, kind, verb: replace ? "replace" : "place", hint };
}

function PlacingFile() {
  const strings = useStrings();
  const load = usePlacementLoad();
  if (!load) return null;
  const [next, ...rest] = load.files;
  return (
    <BarReadout testId="place-file" title={load.files.join("\n")}>
      {next || "—"}
      {rest.length > 0
        ? ` ${strings.t(OB.placeMore, { count: rest.length })}`
        : null}
    </BarReadout>
  );
}

function PlacingDestination() {
  const strings = useStrings();
  const load = usePlacementLoad();
  if (!load) return null;
  const words = placingWords(strings, load);
  return (
    <span
      data-control-field="place-destination"
      data-place-destination={words.kind}
      data-place-verb={words.verb}
      role="status"
      aria-live="polite"
      style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
    >
      <BarReadout testId="place-where">{words.destination}</BarReadout>
      {load.destination?.page ? (
        <BarReadout testId="place-page">
          {strings.t(OB.placePage, { page: load.destination.page })}
        </BarReadout>
      ) : null}
    </span>
  );
}

function PlacingHint() {
  const strings = useStrings();
  const load = usePlacementLoad();
  if (!load) return null;
  const words = placingWords(strings, load);
  return <BarReadout testId="placing">{words.hint}</BarReadout>;
}

/** A new frame where the click lands, even over a frame: the explicit
 *  other answer to Replace (and to filling an empty frame). */
function PlacingNewFrame() {
  const strings = useStrings();
  const scope = useEditorScope();
  const load = usePlacementLoad();
  if (!load) return null;
  return (
    <BarButton
      testId="place-new-frame"
      title={strings.t(OB.placeNewFrameTitle)}
      pressed={load.newFrame}
      onClick={() => setPlacementNewFrame(scope, !load.newFrame)}
    >
      {strings.t(OB.placeNewFrame)}
    </BarButton>
  );
}

function CancelPlacing() {
  const strings = useStrings();
  const scope = useEditorScope();
  return (
    <BarButton
      testId="cancel-placing"
      keys="Escape"
      title={strings.t(OB.placeCancelTitle)}
      onClick={() => cancelPendingPlacement(scope)}
    >
      {strings.t(HC.cancel)}
    </BarButton>
  );
}

export function placingContribution(): BarContribution {
  const { g, c } = barContribution();
  const groups: ControlGroupContribution[] = [
    g("placing", t(HC.placing), LOADED, 5, {
      collapse: "never",
      priority: 100,
      // Narrow: the file, where it goes and the verb stay; the sentence
      // that says it at length goes to More.
      compact: { hides: ["paged.layout.placingHint"] },
    }),
  ];
  const controls: ControlContribution[] = [
    c("placeFile", "placing", t(OB.placeFile), LOADED, {
      type: "readout",
      minWidth: 96,
      render: PlacingFile,
    }),
    c("placeDestination", "placing", t(OB.placeDestination), LOADED, {
      type: "readout",
      minWidth: 120,
      render: PlacingDestination,
    }),
    c("placingHint", "placing", t(HC.placing), LOADED, {
      type: "readout",
      minWidth: 140,
      render: PlacingHint,
    }),
    c("placeNewFrame", "placing", t(OB.placeNewFrame), LOADED, {
      type: "toggle",
      minWidth: 80,
      render: PlacingNewFrame,
    }),
    c("cancelPlacing", "placing", t(HC.cancel), LOADED, {
      type: "action",
      minWidth: 64,
      render: CancelPlacing,
    }),
  ];
  return { groups, controls };
}
