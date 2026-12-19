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

// The dev server's dynamic JSON imports: the browser refuses Vite's
// JavaScript answer to a request that says it wants JSON, so the German
// catalogues never loaded in dev.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { plainJsonImports } from "../../scripts/dynamic-json-imports";

test("a dynamic JSON import asks the dev server for a module, however it is laid out", () => {
  for (const source of [
    `import("../locales/de.json", { with: { type: "json" } })`,
    `import('../locales/de.json', { with: { type: 'json' } })`,
    `import(\n  "../locales/de.json",\n  { with: { type: "json" } },\n)`,
  ])
    expect(plainJsonImports(source).replace(/\s|'/g, "")).toMatch(
      /^import\("?\.\.\/locales\/de\.json"?\)$/,
    );
});

test("the catalogue loaders of the editor and the shared strings are all read", () => {
  for (const file of [
    "../../src/app/strings.ts",
    "../../../../../../platform/shared/strings/src/index.ts",
    "../../../../packages/shell/src/translations.ts",
    "../../../../packages/tools/src/translations.ts",
    "../../../../packages/ui/src/translations.ts",
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    const plain = plainJsonImports(source);
    expect(plain).not.toBe(source);
    expect(plain).toContain(`import("../locales/de.json")`);
    expect(plain).not.toMatch(/with:\s*\{\s*type/);
  }
});

test("other imports stay as they are", () => {
  for (const source of [
    `import de from "../locales/de.json" with { type: "json" };`,
    `import("./panel.tsx", { with: { type: "json" } })`,
    `import("./panel.tsx")`,
    `import("../locales/de.json")`,
  ])
    expect(plainJsonImports(source)).toBe(source);
});
