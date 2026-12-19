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

// The dev server's dynamic JSON imports (scripts/dynamic-json-imports.ts):
// every catalogue the editor loads on demand is rewritten, so a window in
// German is German under `vite dev` as in a build.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { withoutDynamicJsonAttributes } from "../../../scripts/dynamic-json-imports";

const REPO = resolve(import.meta.dir, "../../../../../../..");

describe("a dynamic JSON import in the dev server", () => {
  test("loses its attribute, whatever its spacing; nothing else changes", () => {
    expect(
      withoutDynamicJsonAttributes(
        'x(() => import("../locales/de.json", { with: { type: "json" } }));',
      ),
    ).toBe('x(() => import("../locales/de.json"));');
    expect(
      withoutDynamicJsonAttributes(
        "import(\n  './a.json',\n  { with: { type: 'json' } },\n)",
      ),
    ).toBe("import(\n  './a.json')");
    for (const kept of [
      'import de from "./de.json" with { type: "json" };',
      'import("./de.json")',
      'import("./mod.js", { with: { type: "css" } })',
    ])
      expect(withoutDynamicJsonAttributes(kept)).toBeNull();
  });

  test("each package's German loader is one the rewrite knows", () => {
    for (const file of [
      "platform/shared/strings/src/index.ts",
      "apps/editor/packages/shell/src/translations.ts",
      "apps/editor/packages/tools/src/translations.ts",
      "apps/editor/packages/ui/src/translations.ts",
      "apps/editor/apps/canvas/src/app/strings.ts",
    ]) {
      const source = readFileSync(resolve(REPO, file), "utf8");
      expect({ file, loads: source.includes("de.json") }).toEqual({
        file,
        loads: true,
      });
      const served = withoutDynamicJsonAttributes(source) ?? "";
      const code = served.replace(/^\s*(\*|\/\/).*$/gm, "");
      expect({ file, left: code.includes("with:") }).toEqual({
        file,
        left: false,
      });
    }
  });
});
