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

// The name of an artboard (engine ADR 1011): a label on its page, so it goes
// where the page goes, into `.paged` and through IDML. The engine's
// `nameArtboard` writes it.

import { decodeEnvelope, labelKey } from "./label.ts";

export const ARTBOARD_LABEL = labelKey("paged.artboard");

/** The name of the artboard the page with these labels is, or null. */
export function artboardNameOf(page: {
  pluginMetadata?: ReadonlyArray<{ key: string; value: string }> | null;
}): string | null {
  const label = page.pluginMetadata?.find((e) => e.key === ARTBOARD_LABEL);
  const name = decodeEnvelope<{ name?: unknown }>(label?.value)?.data?.name;
  return typeof name === "string" && name.trim() ? name : null;
}
