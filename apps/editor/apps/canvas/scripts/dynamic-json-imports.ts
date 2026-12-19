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

// Dev only: a dynamic JSON import without its import attribute.
//
// `import("../locales/de.json", { with: { type: "json" } })` needs the
// attribute where Node loads it (Playwright's runner refuses a JSON module
// without one). Vite's dev server answers every `.json` import as a
// JavaScript module and drops the attribute of a static import, but leaves
// a dynamic one's in (8.3.7, `vite:import-analysis`); the browser then
// refuses the answer ("Expected a JSON module script"), and the editor
// started in German stayed English. A build bundles the JSON and is not
// affected.

import type { Plugin } from "vite";

const DYNAMIC_JSON_IMPORT =
  /(\bimport\(\s*(["'])[^"'\n]+\.json\2)\s*,\s*\{\s*with:\s*\{\s*type:\s*(["'])json\3\s*,?\s*\}\s*,?\s*\}\s*,?\s*\)/g;

/** `code` with each dynamic JSON import's attribute taken out, or null
 *  when it has none. */
export function withoutDynamicJsonAttributes(code: string): string | null {
  const out = code.replace(DYNAMIC_JSON_IMPORT, "$1)");
  return out === code ? null : out;
}

export function dynamicJsonImports(): Plugin {
  return {
    name: "paged-dynamic-json-imports",
    apply: "serve",
    enforce: "pre",
    transform(code, id) {
      if (!/\.[cm]?tsx?(\?|$)/.test(id)) return null;
      const out = withoutDynamicJsonAttributes(code);
      // Only characters inside one call go; the line numbers stay.
      return out === null ? null : { code: out, map: null };
    },
  };
}
