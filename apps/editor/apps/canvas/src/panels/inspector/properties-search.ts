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

// The Properties panel's search over rendered sections: which labels
// match, and the control a match's Enter goes to.

import { matchesQuery } from "@paged-media/shell";

/** The form control nearest a matching label: the field a search's Enter
 *  goes to. */
export function controlNear(el: Element): HTMLElement | null {
  let at: Element | null = el;
  for (let i = 0; at && i < 5; i++, at = at.parentElement) {
    const control = at.querySelector<HTMLElement>(
      "input:not([disabled]), select:not([disabled]), textarea:not([disabled])",
    );
    if (control) return control;
  }
  return null;
}

/** Elements inside `root` whose own text matches (labels, not values):
 *  leaf elements with text and no form control inside. */
export function textHits(root: HTMLElement, query: string): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of root.querySelectorAll<HTMLElement>("*")) {
    if (el.children.length > 0) continue;
    if (/^(INPUT|SELECT|TEXTAREA|OPTION|BUTTON|svg)$/i.test(el.tagName))
      continue;
    const text = el.textContent ?? "";
    if (text.trim() !== "" && matchesQuery(query, [text])) out.push(el);
  }
  return out;
}
