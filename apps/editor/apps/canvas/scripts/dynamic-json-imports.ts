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

// The dev server and `import("./de.json", { with: { type: "json" } })`.
//
// Vite answers a JSON file as a JavaScript module and takes the import
// attributes off a static import, but leaves them on a dynamic one: the
// browser then asks for JSON, gets JavaScript and refuses it. The German
// catalogues load that way, so the dev server had no German. A build
// bundles the file and never asks.

import type { Plugin } from "vite";

const JSON_IMPORT =
  /(\bimport\(\s*(["'])[^"'\n]+\.json\2)\s*,\s*\{\s*with:\s*\{\s*type:\s*(["'])json\3\s*,?\s*\}\s*,?\s*\}\s*,?\s*\)/g;

/** `code` with every dynamic JSON import asking for a plain module. */
export function plainJsonImports(code: string): string {
  return code.replace(JSON_IMPORT, "$1)");
}

/** Serve-only: see above. */
export function dynamicJsonImports(): Plugin {
  return {
    name: "paged-dynamic-json-imports",
    apply: "serve",
    enforce: "pre",
    transform: {
      filter: { id: /\.[cm]?[jt]sx?(?:\?|$)/, code: /\.json["']\s*,\s*\{/ },
      handler(code) {
        const plain = plainJsonImports(code);
        return plain === code ? null : { code: plain, map: null };
      },
    },
  };
}
