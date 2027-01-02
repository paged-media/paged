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

// A dropdown picked from with the pointer hands focus back to where the user
// was, when that was the canvas or the text (editor ADR 1262, as ADR 234
// decision 2 has it for a rail tool and a menu): the next letters go on in
// the text, and the next arrow moves the object. Reached or changed with the
// keyboard, a dropdown keeps focus. One rule for every native select of the
// editor, listening at its root.

import { useEffect } from "react";

import { useEditorRoot } from "../state/editor-root";
import { focusCanvasViewport } from "./canvas-surface";
import { canvasFocusTarget } from "./focus-return";
import { isCanvasSurface } from "./key-ownership";

const selectOf = (target: EventTarget | null): HTMLSelectElement | null =>
  (target as Element | null)?.closest?.("select") ?? null;

/** Follow `root`'s dropdowns; returns the release. */
export function handDropdownsBack(root: HTMLElement): () => void {
  const doc = root.ownerDocument;
  /** The dropdown the pointer opened from the canvas. */
  let opened: HTMLSelectElement | null = null;
  const onPointerDown = (e: Event) => {
    const select = selectOf(e.target);
    // A second press on the same dropdown (its list was closed without a
    // choice) still came from the canvas.
    if (select && select === opened && selectOf(doc.activeElement) === select)
      return;
    const from = doc.activeElement;
    const working =
      isCanvasSurface(from) || from?.matches("[data-document-field]");
    opened = select && working ? select : null;
  };
  const onKeyDown = (e: Event) => {
    if (opened && selectOf(e.target) === opened) opened = null;
  };
  const onChange = (e: Event) => {
    const select = opened;
    if (!select || selectOf(e.target) !== select) return;
    opened = null;
    // A dialog's or a popover's own fields keep the keyboard in it.
    if (select.closest('[role="dialog"]')) return;
    // After the change is applied. Focus that the choice moved on (it opened
    // a dialog, a field) stays there.
    setTimeout(() => {
      const now = doc.activeElement;
      const stayed =
        !now || now === doc.body || now === root || selectOf(now) === select;
      if (!stayed) return;
      const target = canvasFocusTarget(root);
      if (target?.tagName === "TEXTAREA") target.focus({ preventScroll: true });
      else if (target) focusCanvasViewport({ engaged: true, root });
    }, 0);
  };
  root.addEventListener("pointerdown", onPointerDown, true);
  root.addEventListener("keydown", onKeyDown, true);
  root.addEventListener("change", onChange);
  return () => {
    root.removeEventListener("pointerdown", onPointerDown, true);
    root.removeEventListener("keydown", onKeyDown, true);
    root.removeEventListener("change", onChange);
  };
}

/** Mounted once per editor (`ShellServices`). */
export function useDropdownsHandBack(): void {
  const root = useEditorRoot();
  useEffect(() => (root ? handDropdownsBack(root) : undefined), [root]);
}
