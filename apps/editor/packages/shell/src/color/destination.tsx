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

// Where a colour goes (Direct Layout 19.01, 19.10): the first line of the
// Swatches browser and the Fill and stroke picker. It names the target
// before any colour is shown: the text's fill or stroke, the frame's fill
// or stroke, or what the next object gets.
//
// Fill or Stroke is the rail's well (`formatting-affects-context`), so the
// rail, the picker and the browser agree. With text selected the target
// is the text, as InDesign's Formatting affects text turns on with the
// Type tool; Frame retargets it, and the rail's J key is followed. With
// nothing selected nothing is written until New object default is chosen,
// and that choice lapses as soon as something is selected again. Both
// choices belong to the panel that shows the line. Text stroke is the
// text's own (`characterStrokeColor`, engine ADR 1398): the text's fill,
// the frame's paint and the defaults stay as they are.
//
// Every write goes through the object model (`host.objects`): one batch
// over a multi-selection, one undo step.

import { useState, type CSSProperties } from "react";
import { Segment } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import type { Value } from "@paged-media/client";

import { useObjectBinding } from "../catalog/object-field";
import { useContentSelection } from "../state/content-selection-context";
import { useFormattingAffects } from "../state/formatting-affects-context";
import { useSelection } from "../state/selection-context";
import { Icon } from "../icons";
import { COLOR } from "./messages";
import { NO_PAINT, useNewObjectPaint } from "./new-object-paint";

export type ColorTarget =
  | "textFill"
  | "textStroke"
  | "frameFill"
  | "frameStroke"
  | "defaultFill"
  | "defaultStroke";

const DOC = ["doc"] as const;
const NOWHERE: readonly string[] = [];

/** No target: a binding that reads and writes nothing. */
const NO_TARGET = { path: "characterFillColor", targets: NOWHERE } as const;

/** The object-model path each target reads and writes. */
const SPECS = {
  textFill: { path: "characterFillColor", scope: "content" },
  textStroke: { path: "characterStrokeColor", scope: "content" },
  frameFill: { path: "frameFillColor", scope: "element" },
  frameStroke: { path: "frameStrokeColor", scope: "element" },
  defaultFill: { path: "defaultFillColor", targets: DOC },
  defaultStroke: { path: "defaultStrokeColor", targets: DOC },
} as const satisfies Record<
  ColorTarget,
  {
    path: string;
    scope?: "element" | "content";
    targets?: readonly string[];
  }
>;

export interface ColorDestination {
  /** The target a pick goes to; `null` when there is none (nothing
   *  selected and no default chosen). */
  target: ColorTarget | null;
  /** Why a pick changes nothing here, or `null` when it applies. */
  blocked: string | null;
  /** The ref the target holds (`null`: None, or nothing to read). */
  value: string | null;
  /** The selection's values differ. */
  mixed: boolean;
  /** Apply a swatch or gradient ref (`null`: None) to the target. */
  apply: ((ref: string | null) => void) | null;
  /** What is selected: text, objects, or nothing. */
  context: "text" | "object" | "none";
  /** With text selected: the text, or its frame. */
  inText: "text" | "frame";
  setInText: (to: "text" | "frame") => void;
  /** With nothing selected: whether a pick sets the new-object default. */
  editDefaults: boolean;
  setEditDefaults: (on: boolean) => void;
}

/** The colour destination the selection and the user's choice name. */
export function useColorDestination(): ColorDestination {
  const strings = useStrings();
  const { activeWell, affects, setAffects } = useFormattingAffects();
  const { elementSelection } = useSelection();
  const { contentSelection } = useContentSelection();
  const context: ColorDestination["context"] =
    contentSelection !== null
      ? "text"
      : elementSelection.length > 0
        ? "object"
        : "none";
  const [inText, setInTextState] = useState<"text" | "frame">("text");
  const [editDefaults, setEditDefaults] = useState(false);
  // A new selection starts over: the text again, and no default (set
  // while rendering: React's "storing information from previous
  // renders"). The rail's J key retargets as Text or Frame does.
  const [seen, setSeen] = useState({ context, affects });
  if (seen.context !== context || seen.affects !== affects) {
    setSeen({ context, affects });
    if (seen.context !== context) {
      setInTextState("text");
      if (context !== "none") setEditDefaults(false);
    } else {
      setInTextState(affects === "text" ? "text" : "frame");
    }
  }
  const setInText = (to: "text" | "frame") => {
    setInTextState(to);
    setAffects(to === "text" ? "text" : "container");
  };
  const stroke = activeWell === "stroke";
  const target: ColorTarget | null =
    context === "text" && inText === "text"
      ? stroke
        ? "textStroke"
        : "textFill"
      : context !== "none"
        ? stroke
          ? "frameStroke"
          : "frameFill"
        : editDefaults
          ? stroke
            ? "defaultStroke"
            : "defaultFill"
          : null;
  const field = useObjectBinding(target ? SPECS[target] : NO_TARGET);
  const blocked = target === null ? strings.t(COLOR.defaultsHint) : null;
  const raw = (field.value as { value?: unknown } | null)?.value;
  const commit = field.onCommit;
  // A default shows what the next object wears, which an unset one does
  // not say; None there is a choice, and is written as one.
  const newObject = useNewObjectPaint();
  const isDefault = target === "defaultFill" || target === "defaultStroke";
  const shown = isDefault
    ? newObject?.[target === "defaultFill" ? "fill" : "stroke"]
    : raw;
  return {
    target,
    blocked,
    value: typeof shown === "string" ? shown : null,
    mixed: field.bindingState === "mixed",
    apply:
      blocked === null && commit
        ? (ref) =>
            commit({
              type: "colorRef",
              value: isDefault ? (ref ?? NO_PAINT) : ref,
            } as Value)
        : null,
    context,
    inText,
    setInText,
    editDefaults,
    setEditDefaults,
  };
}

/** The destination line: Text or Frame (with text selected), Fill or
 *  Stroke, and New object default with nothing selected. */
export function ColorDestinationBar({
  destination,
  quiet = false,
}: {
  destination: ColorDestination;
  /** One line of words under what the target holds (the Swatches panel),
   *  not boxed segments over it. */
  quiet?: boolean;
}) {
  const strings = useStrings();
  const t = strings.t;
  const { activeWell, setActiveWell } = useFormattingAffects();
  const { context } = destination;
  // The kit's segment (its pressed mark), with a check before the caption
  // of the one that is on (Direct Layout 11.26: a check marks Fill as the
  // active property while the focus ring, the keyboard's, may be on
  // Stroke). Every segment keeps the check's slot, so choosing moves no
  // caption.
  const segment = (
    pressed: boolean,
    label: string,
    attr: string,
    onClick: () => void,
  ) => (
    <Segment
      pressed={pressed}
      data-color-destination={attr}
      onClick={onClick}
      className={quiet ? "pg-quiet-segment" : undefined}
      style={
        quiet
          ? QUIET_SEGMENT
          : {
              ...segmentStyle,
              background: pressed ? "var(--pg-selected-ref)" : "transparent",
              color: pressed
                ? "var(--pg-selected-ref-fg)"
                : "var(--pg-text-primary)",
            }
      }
    >
      <span
        aria-hidden
        data-destination-check={pressed ? "" : undefined}
        style={{
          display: "inline-flex",
          width: 12,
          marginRight: 4,
          verticalAlign: "-2px",
          visibility: pressed ? "visible" : "hidden",
        }}
      >
        <Icon name="ui-check" size={12} />
      </span>
      {label}
    </Segment>
  );
  return (
    <div
      role="group"
      aria-label={t(COLOR.destination)}
      data-color-destination-bar={destination.target ?? "none"}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: quiet ? 2 : 6,
      }}
    >
      <div
        className={quiet ? "pg-quiet-choices" : undefined}
        style={
          quiet ? undefined : { display: "flex", flexWrap: "wrap", gap: 6 }
        }
      >
        {context === "text" && (
          <span style={quiet ? undefined : groupStyle}>
            {segment(destination.inText === "text", t(COLOR.text), "text", () =>
              destination.setInText("text"),
            )}
            {segment(
              destination.inText === "frame",
              t(COLOR.frame),
              "frame",
              () => destination.setInText("frame"),
            )}
          </span>
        )}
        {context === "none" && (
          <span style={quiet ? undefined : groupStyle}>
            {segment(
              destination.editDefaults,
              t(COLOR.newObjectDefault),
              "default",
              () => destination.setEditDefaults(!destination.editDefaults),
            )}
          </span>
        )}
        <span style={quiet ? undefined : groupStyle}>
          {segment(activeWell === "fill", t(COLOR.fill), "fill", () =>
            setActiveWell("fill"),
          )}
          {segment(activeWell === "stroke", t(COLOR.stroke), "stroke", () =>
            setActiveWell("stroke"),
          )}
        </span>
      </div>
      {destination.blocked !== null && (
        <div
          data-color-destination-blocked=""
          role="note"
          className="pg-panel-note"
        >
          {destination.blocked}
        </div>
      )}
    </div>
  );
}

const groupStyle: CSSProperties = {
  display: "inline-flex",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  overflow: "hidden",
};

/** The words say which is on (and the check before them): no mark under
 *  them. */
const QUIET_SEGMENT: CSSProperties = { boxShadow: "none" };

const segmentStyle: CSSProperties = {
  height: 26,
  padding: "0 10px",
  border: "none",
  fontSize: "var(--dock-text)",
  cursor: "pointer",
  whiteSpace: "nowrap",
};
