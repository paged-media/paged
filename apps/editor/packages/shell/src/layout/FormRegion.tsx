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

// The form region of a fill shape (editor ADR 294), for both bodies: a
// column beside the canvas; below the compact breakpoint `form-first`
// puts the form first and folds the preview away, and `field-sheet` keeps
// the canvas and shows the form as a sheet under it (CanvasColumn's
// `sheetFormId`; the form panel then shows the active field).

import { Activity, useId, type CSSProperties, type ReactNode } from "react";

import { useStrings } from "@paged-media/strings";

import { DockSplitter } from "../cockpit/DockSplitter";
import { COCKPIT } from "../cockpit/messages";
import { PanelHost } from "../cockpit/PanelHost";
import { Icon } from "../icons";
import type { ResolvedRegion } from "../profile/types";
import { useChromeRegions } from "../state/chrome-regions";
import { TOUCH_TARGET_PX, useCompactLayout } from "../state/compact";

/** The template form, unless the form region names another panel. */
const DEFAULT_FORM_PANEL = "paged.template.form";

/** The panel the form region shows: its first id. */
function formPanelOf(region: ResolvedRegion | null): string | null {
  if (!region) return null;
  const items = region.kind === "list" ? region.items : region.append;
  const first = items.find((item) => typeof item === "string");
  return typeof first === "string" ? first : DEFAULT_FORM_PANEL;
}

/** Where the form is now. */
export type FormPlacement = "before" | "after" | "first" | "sheet";

export interface FormRegion {
  readonly panelId: string;
  /** `before` or `after` the canvas as a column: before it for a
   *  form-first shape, after it for one that fills on the canvas. `first`
   *  and `sheet` are the compact ones. */
  readonly placement: FormPlacement;
}

/** The profile's form region at the editor's width now; null without one. */
export function useFormRegion(): FormRegion | null {
  const chrome = useChromeRegions();
  const compact = useCompactLayout();
  const panelId = formPanelOf(chrome.region("form"));
  if (panelId === null) return null;
  if (compact === "form-first") return { panelId, placement: "first" };
  if (compact === "field-sheet") return { panelId, placement: "sheet" };
  return {
    panelId,
    placement: chrome.compact === "form-first" ? "before" : "after",
  };
}

export interface FormColumnProps {
  panelId: string;
  placement: "before" | "after";
  /** CSS px, now, at most and after a double-click on the divider. */
  width: number;
  max: number;
  defaultWidth?: number;
  onResize: (px: number) => void;
  /** Hidden with the docks in the Focus workspace; its panel keeps its
   *  state. */
  hidden?: boolean;
}

/** The form as a column beside the canvas, with its divider toward it. */
export function FormColumn({
  panelId,
  placement,
  width,
  max,
  defaultWidth,
  onResize,
  hidden = false,
}: FormColumnProps) {
  const strings = useStrings();
  const domId = `${useId()}-form-column`;
  const before = placement === "before";
  const splitter = !hidden && (
    <DockSplitter
      dock="form"
      side={before ? "start" : "end"}
      width={width}
      max={max}
      defaultWidth={defaultWidth}
      label={strings.t(COCKPIT.resizeFields)}
      controls={domId}
      onResize={onResize}
    />
  );
  const column = (
    <Activity mode={hidden ? "hidden" : "visible"} name="form column">
      <FormPane
        id={domId}
        panelId={panelId}
        style={{
          width,
          flexShrink: 0,
          ...(before
            ? { borderRight: "1px solid var(--chrome-border)" }
            : { borderLeft: "1px solid var(--chrome-border)" }),
        }}
      />
    </Activity>
  );
  return before ? (
    <>
      {column}
      {splitter}
    </>
  ) : (
    <>
      {splitter}
      {column}
    </>
  );
}

/** The form itself, a landmark: a column, or what is first on a phone. */
export function FormPane({
  id,
  panelId,
  style,
}: {
  id?: string;
  panelId: string;
  style: CSSProperties;
}) {
  const strings = useStrings();
  return (
    <div
      id={id}
      data-form-column
      role="complementary"
      aria-label={strings.t(COCKPIT.fields)}
      style={{
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        overflow: "auto",
        background: "var(--pg-bg)",
        ...style,
      }}
    >
      <PanelHost id={panelId} />
    </div>
  );
}

/** Show preview / Hide preview, above a form that comes first. */
export function PreviewToggle({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  const strings = useStrings();
  return (
    <button
      type="button"
      data-preview-toggle
      aria-expanded={open}
      onClick={onToggle}
      style={toggleStyle}
    >
      <Icon name={open ? "ui-eye-off" : "ui-eye"} size={18} />
      {strings.t(open ? COCKPIT.hidePreview : COCKPIT.showPreview)}
    </button>
  );
}

/** The canvas above a form that comes first: folded away until Show
 *  preview. The same element where nothing folds (`folds` false), so the
 *  canvas stays mounted while the editor's width crosses the breakpoint. */
export function PreviewPane({
  folds,
  open,
  children,
}: {
  folds: boolean;
  open: boolean;
  children: ReactNode;
}) {
  return (
    <Activity mode={!folds || open ? "visible" : "hidden"} name="preview">
      <div
        data-preview-pane={folds ? "" : undefined}
        style={folds ? previewStyle : unfoldedStyle}
      >
        {children}
      </div>
    </Activity>
  );
}

/** What the form takes when it comes first. */
export const FORM_FIRST_STYLE: CSSProperties = { flex: 1 };

const toggleStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-2)",
  flexShrink: 0,
  minHeight: TOUCH_TARGET_PX,
  padding: "0 var(--space-4)",
  border: "none",
  borderBottom: "1px solid var(--chrome-border)",
  background: "var(--chrome-panel-bg)",
  color: "var(--pg-fg)",
  font: "inherit",
  fontSize: 14,
  cursor: "pointer",
};

const previewStyle: CSSProperties = {
  flex: "0 0 45%",
  minHeight: 0,
  display: "flex",
  borderBottom: "1px solid var(--chrome-border)",
};

const unfoldedStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  display: "flex",
};
