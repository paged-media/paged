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

// The document's controls of the control bar (the brief's 09.03): the page
// steps, the page's size, and the two view switches, Bleed and Preview.

import { defineMessages, useStrings } from "@paged-media/strings";
import { formatLengthPair, useDocumentUnit } from "@paged-media/ui";
import {
  currentPageIndex,
  useCamera,
  useDocument,
  usePageNavigation,
  useScreenMode,
} from "@paged-media/shell";

import { layoutPages } from "../ui/layout";
import { valueText } from "./fields";
import { Chip, ToolPill } from "./pills";

const M = defineMessages("app.barPages", {
  previousPage: "Previous page",
  nextPage: "Next page",
  pageSize: "Page size",
  normalView: "Back to normal view",
  showBleed: "Show the bleed area",
  bleed: "Bleed",
  normalViewW: "Back to normal view (W)",
  previewW: "Proof view (W)",
  preview: "Proof",
});

/** The pages: ‹ n / N ›, the current page from the camera (the shell's
 *  `currentPageIndex`, UXI-CAM-015). Shared with the Direct Layout bar. */
export function usePageReadout() {
  const navigateToPages = usePageNavigation();
  const { handle } = useDocument();
  const { camera, viewportSize } = useCamera();
  const sizes = handle?.pageSizesPt ?? [];
  if (!handle || sizes.length === 0) return null;
  // The page at the viewport's centre, else the nearest, rotation
  // included — the page Fit page fits and an insert lands on.
  const rects = layoutPages(sizes, handle.pageOriginsPt);
  const at = currentPageIndex(rects, camera, viewportSize);
  const current = at < 0 ? 0 : at;
  const go = (i: number) =>
    navigateToPages([Math.max(0, Math.min(sizes.length - 1, i))]);
  return { current, count: sizes.length, size: sizes[current]!, go };
}

/** ‹ n / N ›. */
export function PageNavigator() {
  const strings = useStrings();
  const pages = usePageReadout();
  if (!pages) return null;
  const { current, count, go } = pages;
  return (
    // One row: the Direct Layout bar sets a control under its label in a
    // column, where three loose parts would stack.
    <span style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
      <ToolPill
        icon="ui-chevron-left"
        title={strings.t(M.previousPage)}
        disabled={current === 0}
        onClick={() => go(current - 1)}
        testId="page-prev"
      />
      <span
        className="pg-value"
        data-control-page
        style={{ minWidth: 64, cursor: "default" }}
      >
        {current + 1} / {count}
      </span>
      <ToolPill
        icon="ui-chevron-right"
        title={strings.t(M.nextPage)}
        disabled={current >= count - 1}
        onClick={() => go(current + 1)}
        testId="page-next"
      />
    </span>
  );
}

/** The current page's size, in the document unit; with `onOpen`, a
 *  button that opens page setup. */
export function PageSizeReadout({ onOpen }: { onOpen?: () => void } = {}) {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const pages = usePageReadout();
  if (!pages) return null;
  const [w, h] = pages.size;
  const text = formatLengthPair(w, h, unit);
  if (onOpen)
    return (
      <button
        type="button"
        className="pg-bar-button"
        data-control-field="page-size"
        title={strings.t(M.pageSize)}
        onClick={onOpen}
      >
        {text}
      </button>
    );
  return (
    <span
      className="pg-value"
      title={strings.t(M.pageSize)}
      style={{ ...valueText, color: "var(--pg-muted-fg)" }}
    >
      {text}
    </span>
  );
}

/** Bleed shown or not (the screen mode). */
export function BleedChip() {
  const strings = useStrings();
  const screenMode = useScreenMode();
  const bleedOn = screenMode.screenMode === "bleed";
  return (
    <Chip
      icon="ui-page"
      on={bleedOn}
      testId="design-bleed"
      title={bleedOn ? strings.t(M.normalView) : strings.t(M.showBleed)}
      onClick={() => screenMode.setScreenMode(bleedOn ? "normal" : "bleed")}
    >
      {strings.t(M.bleed)}
    </Chip>
  );
}

export function PreviewChip() {
  const strings = useStrings();
  const screenMode = useScreenMode();
  const previewOn = screenMode.screenMode === "preview";
  return (
    <Chip
      icon={previewOn ? "ui-eye-off" : "ui-eye"}
      on={previewOn}
      testId="preview-toggle"
      title={previewOn ? strings.t(M.normalViewW) : strings.t(M.previewW)}
      onClick={() => screenMode.togglePreview()}
    >
      {strings.t(M.preview)}
    </Chip>
  );
}
