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

// DOM lookups within one editor (plan task E1): a page may hold two, so
// "the viewport" is the one inside this editor's root. React-free, so the
// focus helpers can use it.

import { isFormField } from "../focus/key-ownership";

/** The first element inside `root` matching `selector` (the page's when
 *  the editor has no root): the editor's own viewport, never another
 *  editor's. */
export function queryEditor<E extends Element = Element>(
  root: ParentNode | null,
  selector: string,
): E | null {
  if (root) return root.querySelector<E>(selector);
  return typeof document === "undefined"
    ? null
    : document.querySelector<E>(selector);
}

/** Every element inside `root` matching `selector`, as `queryEditor`. */
export function queryAllEditor<E extends Element = Element>(
  root: ParentNode | null,
  selector: string,
): E[] {
  const within = root ?? (typeof document === "undefined" ? null : document);
  return within ? [...within.querySelectorAll<E>(selector)] : [];
}

/**
 * Let the field the user types in, inside `root`, write what was typed: it
 * loses the focus, as it would to a click. A field that writes on blur says
 * nothing when its view is merely taken away, so this runs while its
 * document is still the one on screen. The canvas's own text surface is not
 * a field. Returns what gives the focus back to a field that is still there.
 */
export function commitTypedField(root: ParentNode | null): () => void {
  const field = typeof document === "undefined" ? null : document.activeElement;
  if (!field || !isFormField(field) || (root && !root.contains(field)))
    return () => {};
  (field as HTMLElement).blur();
  return () => {
    if (field.isConnected && document.activeElement === document.body)
      (field as HTMLElement).focus({ preventScroll: true });
  };
}

/** The canvas viewport the canvas column tags. */
const VIEWPORT = "[data-paged-viewport]";

/** Chrome a press can land on INSIDE the viewport: a control drawn over
 *  the canvas (the Proof badge's button, a surface's input, a scrollbar)
 *  is not the canvas. */
const CHROME_OVER_CANVAS = [
  "button",
  "a[href]",
  "input",
  "select",
  "textarea",
  '[contenteditable="true"]',
  '[role="button"]',
  '[role="link"]',
  '[role="menu"]',
  '[role="menuitem"]',
  '[role="toolbar"]',
  '[role="dialog"]',
  '[role="scrollbar"]',
  '[role="slider"]',
  '[role="tab"]',
].join(",");

/**
 * Did a press at `target` land on the document canvas of the editor whose
 * root is `root` (the page's when null): its pages and pasteboard, not
 * chrome? A press outside the viewport (a panel, the filmstrip, a
 * scrollbar, the host page, another editor) did not, nor did one on a
 * control drawn over the canvas. A loaded thread and an armed placement
 * act only on a canvas press; any other press passes through and leaves
 * them loaded (Direct Layout R02).
 */
export function pressOnCanvas(
  root: ParentNode | null,
  target: EventTarget | null,
): boolean {
  const viewport = queryEditor(root, VIEWPORT);
  const node =
    target && typeof (target as Node).nodeType === "number"
      ? (target as Node)
      : null;
  if (!viewport || !node || !viewport.contains(node)) return false;
  // An element, or the element a text node sits in.
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  const control = element?.closest(CHROME_OVER_CANVAS);
  return !control || !viewport.contains(control);
}
