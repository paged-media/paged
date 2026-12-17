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

// Values are set in the interface face with tabular figures, never the
// mono (the Direct Layout brief, §04; editor ADR 1248 DL-D3): the value
// token, the `.pg-value` class, the inputs that draw their value inline,
// and the readouts. Plex Mono stays for code. Plex Sans's fallback face
// carries its metrics (the brief: "a localized fallback with matching
// metrics"). Read from the stylesheets and sources as text.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dir, "..", "..", "src");
const read = (...path: string[]) => readFileSync(join(...path), "utf8");
const theme = read(SRC, "styles", "theme.css");
const globals = read(SRC, "styles", "globals.css");

/** A rule's declarations, by the exact selector text that opens it. */
function rule(css: string, head: string): string {
  const at = css.indexOf(head);
  if (at < 0) throw new Error(`no ${head} rule`);
  return css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
}

describe("the value face", () => {
  test("--font-value is the interface face; --font-mono stays Plex Mono", () => {
    expect(theme).toMatch(/--font-value:\s*var\(--font-sans\);/);
    expect(theme).toMatch(/--font-sans:\s*"IBM Plex Sans",/);
    expect(theme).toMatch(/--font-mono:\s*"IBM Plex Mono",/);
  });

  test(".pg-value sets the value face with tabular figures", () => {
    const body = rule(globals, ".pg-value {");
    expect(body).toContain("font-family: var(--font-value);");
    expect(body).toContain("font-variant-numeric: tabular-nums;");
  });

  test("the numeric field and the smart dial set their value in the value face", () => {
    const body = rule(globals, "[data-numeric-field],\n  [data-smart-dial] {");
    expect(body).toContain("--font-mono: var(--font-value);");
    expect(body).toContain("font-variant-numeric: tabular-nums;");
    // The hooks the rule keys on are still the inputs' roots.
    const inputs = join(SRC, "..", "..", "ui", "src", "inputs");
    expect(read(inputs, "NumericField.tsx")).toContain(
      '"data-numeric-field": variant',
    );
    expect(read(inputs, "SmartDialMicro.tsx")).toContain("data-smart-dial=");
  });

  test("the readouts use the value face, not the mono", () => {
    const readouts = [
      ["cockpit", "canvas-frame", "Rulers.tsx"],
      ["overlays", "precision-magnifier.tsx"],
      ["chrome", "NewDocumentDialog.tsx"],
      ["components", "cockpit", "list-rows.tsx"],
      ["..", "..", "ui", "src", "color", "ColorWheel.tsx"],
      ["..", "..", "ui", "src", "color", "ColorMixer.tsx"],
    ];
    for (const path of readouts) {
      const src = read(SRC, ...path);
      expect({
        path: path.join("/"),
        mono: src.includes("--font-mono"),
      }).toEqual({
        path: path.join("/"),
        mono: false,
      });
      expect(src).toContain("var(--font-value");
    }
  });

  test("Plex Sans falls back to a metric-matched face", () => {
    expect(theme).toMatch(
      /--font-sans:\s*"IBM Plex Sans",\s*"IBM Plex Sans Fallback",/,
    );
    const body = rule(
      globals,
      '@font-face {\n  font-family: "IBM Plex Sans Fallback";',
    );
    for (const descriptor of [
      "size-adjust",
      "ascent-override",
      "descent-override",
      "line-gap-override",
    ])
      expect(body).toMatch(new RegExp(`${descriptor}: [\\d.]+%;`));
    expect(body).toContain('local("Arial")');
  });
});
