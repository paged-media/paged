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

// `EditorHandle.setTheme({ tokens })` on the editor's root element
// (state/host-tokens.ts): one brand colour, `--paged-primary`, colours the
// interface, in the theme and the contrast it is drawn in; a token the host
// sets itself stays the host's; null takes everything back.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "bun:test";

import { setContrastPreference } from "../../src/state/contrast";
import { EditorRoot } from "../../src/state/editor-root";
import {
  createEditorScope,
  EditorScopeProvider,
  type EditorScope,
} from "../../src/state/editor-scope";
import { setHostTokens } from "../../src/state/host-tokens";
import { setEditorStorage } from "../../src/state/storage";
import {
  setThemePreference,
  ThemeProvider,
} from "../../src/state/theme-context";

let scope: EditorScope;
beforeEach(() => {
  localStorage.clear();
  scope = createEditorScope();
  setEditorStorage(scope, localStorage);
  setThemePreference(scope, "light");
  render(
    <EditorScopeProvider scope={scope}>
      <ThemeProvider>
        <EditorRoot>
          <span />
        </EditorRoot>
      </ThemeProvider>
    </EditorScopeProvider>,
  );
});
afterEach(cleanup);

const root = () => document.querySelector<HTMLElement>("[data-paged-editor]")!;
const token = (name: string) => root().style.getPropertyValue(name);
const set = (tokens: Record<string, string | null>) =>
  setHostTokens(scope, root(), tokens);

test("one brand colour, as hex or as channels, colours the interface", () => {
  set({ "--paged-primary": "#15803d" });
  // Tailwind composes `hsl(var(--token) / alpha)`: channels, not hex.
  expect(token("--paged-primary")).toBe("142.43 71.81% 29.22%");
  expect(token("--pg-tool-active")).toBe("#15803d");
  expect(token("--pg-tool-active-fg")).toBe("#ffffff");
  const link = token("--pg-link");
  expect(link).not.toBe("");
  expect(token("--pg-focus")).toBe(link);

  // Channels stay as the host wrote them.
  set({ "--paged-primary": "160 84% 30%" });
  expect(token("--paged-primary")).toBe("160 84% 30%");
  set({ "--paged-primary": "142.43 71.81% 29.22%" });
  expect(token("--pg-tool-active")).toBe("#15803d");
});

test("the dark theme and high contrast derive it again", () => {
  set({ "--paged-primary": "#15803d" });
  const light = token("--pg-link");
  act(() => setThemePreference(scope, "dark"));
  const dark = token("--pg-link");
  expect(dark).not.toBe(light);
  act(() => setContrastPreference(scope, "more"));
  expect(token("--pg-link")).not.toBe(dark);
  act(() => {
    setContrastPreference(scope, "standard");
    setThemePreference(scope, "light");
  });
  expect(token("--pg-link")).toBe(light);
});

test("a token the host sets itself stays the host's; null gives it back to the brand, then to the editor", () => {
  set({ "--pg-link": "#123456" });
  set({ "--paged-primary": "#15803d" });
  expect(token("--pg-link")).toBe("#123456");
  act(() => setThemePreference(scope, "dark"));
  expect(token("--pg-link")).toBe("#123456");
  set({ "--pg-link": null });
  expect(token("--pg-link")).toBe(token("--pg-focus"));

  set({ "--pg-focus": "#654321", "--paged-primary": null });
  expect(token("--pg-focus")).toBe("#654321");
  set({ "--pg-focus": null });
  expect(root().style.cssText).not.toContain("--p");
  expect(root().style.cssText).not.toContain("--chrome");
});

test("without a brand nothing is derived, and another --paged-* colour may be hex", () => {
  set({ "--paged-bg": "#fff", "--paged-radius": "4px" });
  expect(token("--paged-bg")).toBe("0 0% 100%");
  expect(token("--paged-radius")).toBe("4px");
  expect(token("--pg-link")).toBe("");
});
