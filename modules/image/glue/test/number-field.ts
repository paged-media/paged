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

// The image panel's numbers are the host's numeric field; a test renders a
// section without a host, so the field is plugin-sdk's plain one, which
// commits on Enter or blur. The test hook sits on the span around it.

import { fireEvent } from "@testing-library/react";

/** The text box of the numeric field at (or inside) `hook`. */
export function numberInput(hook: Element | null): HTMLInputElement {
  const input = hook?.matches("input")
    ? hook
    : hook?.querySelector('input:not([type="range"])');
  if (!input) throw new Error("no numeric field there");
  return input as HTMLInputElement;
}

/** Type `value` into the numeric field and commit it with Enter. */
export function typeNumber(hook: Element | null, value: string): void {
  const input = numberInput(hook);
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: "Enter" });
}
