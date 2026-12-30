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

// The tokens a host sets on the editor (`EditorHandle.setTheme`): inline on
// the editor's root element, where they win over theme.css in every theme.
// With a brand colour among them (`--paged-primary`) the interface's other
// accent tokens are derived from it (styles/brand.ts) and set beside it,
// again when the theme or the contrast changes; a token the host sets
// itself stays the host's.

import { useLayoutEffect } from "react";
import { hexToRgb } from "@paged-media/helpers";

import {
  BRAND_TOKEN,
  brandTokens,
  colourChannels,
  DERIVED_TOKENS,
  parseTokenColour,
} from "../styles/brand";
import { scoped, useEditorScope, type EditorScope } from "./editor-scope";

/** The names the host set. */
const HOST_TOKENS = scoped("hostTokens", () => new Set<string>());

/** A `--paged-*` colour is a triple of channels; hex is read as one. */
function tokenValue(name: string, value: string): string {
  if (name === BRAND_TOKEN) {
    const brand = parseTokenColour(value);
    return brand ? colourChannels(brand) : value;
  }
  const hex = name.startsWith("--paged-") ? hexToRgb(value) : null;
  return hex ? colourChannels(hex) : value;
}

/** Derive the accent tokens from the host's brand for the theme `root` is
 *  in; without a brand, take the derived ones away. */
function deriveAccent(root: HTMLElement, host: ReadonlySet<string>): void {
  // As it resolves: a host may set `var(--its-own)`.
  const brand = host.has(BRAND_TOKEN)
    ? parseTokenColour(
        root.ownerDocument.defaultView
          ?.getComputedStyle(root)
          .getPropertyValue(BRAND_TOKEN) ||
          root.style.getPropertyValue(BRAND_TOKEN),
      )
    : null;
  const derived = brand
    ? brandTokens(brand, {
        dark: root.classList.contains("dark"),
        more: root.dataset.contrast === "more",
      })
    : null;
  for (const name of DERIVED_TOKENS) {
    if (host.has(name)) continue;
    if (derived) root.style.setProperty(name, derived[name]);
    else root.style.removeProperty(name);
  }
}

/** Set the host's tokens on the editor's root; null returns one to the
 *  editor's own value. */
export function setHostTokens(
  scope: EditorScope,
  root: HTMLElement,
  tokens: Readonly<Record<string, string | null>>,
): void {
  const host = scope.get(HOST_TOKENS);
  for (const [name, value] of Object.entries(tokens)) {
    if (value === null) {
      root.style.removeProperty(name);
      host.delete(name);
    } else {
      root.style.setProperty(name, tokenValue(name, value));
      host.add(name);
    }
  }
  deriveAccent(root, host);
}

/** The root follows the theme and the contrast it is drawn in: the derived
 *  tokens are set again before the change is painted. */
export function useHostTokens(
  root: HTMLElement | null,
  dark: boolean,
  contrast: string,
): void {
  const host = useEditorScope().get(HOST_TOKENS);
  useLayoutEffect(() => {
    if (root && host.has(BRAND_TOKEN)) deriveAccent(root, host);
  }, [root, host, dark, contrast]);
}
