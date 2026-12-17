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

// The host code editor's diagnostics (packages/ui code/CodeEditor.tsx,
// `host.widgets.CodeEditor`): each is a named, focusable action that
// takes the focus to its place in the text, also in a read-only editor,
// where nothing can be typed (Direct Layout 11.29).

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, mock, test } from "bun:test";

import { CodeEditor, type CodeEditorDiagnostic } from "@paged-media/ui";

afterEach(cleanup);

const HTML =
  "<article>\n  <h2>Fold guide</h3>\n  <p>Crease twice.</p>\n</article>";

const CLOSE = HTML.indexOf("</h3>");

const DIAGNOSTICS: CodeEditorDiagnostic[] = [
  {
    severity: "error",
    message: "Line 2 closes h3. The opening heading is h2.",
    line: 2,
    column: CLOSE - HTML.indexOf("  <h2>") + 1,
    length: "</h3>".length,
  },
  { severity: "warning", message: "The paragraph has no class.", line: 3 },
];

function mount(readOnly = false) {
  const onChange = mock((_: string) => {});
  const view = render(
    <CodeEditor
      value={HTML}
      onChange={onChange}
      language="html"
      diagnostics={DIAGNOSTICS}
      readOnly={readOnly}
      ariaLabel="HTML"
    />,
  );
  const text = view.getByRole("textbox", {
    name: "HTML",
  }) as HTMLTextAreaElement;
  return { view, text, onChange };
}

describe("code editor diagnostics are focusable actions", () => {
  test("a count and one named button per diagnostic, in line order", () => {
    const { view } = mount();
    const group = view.getByRole("group", { name: "Problems" });
    expect(
      group.querySelector("[data-code-diagnostics-count]")?.textContent,
    ).toBe("1 error · 1 warning");
    const buttons = [...group.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual([
      "Line 2: Line 2 closes h3. The opening heading is h2.",
      "Line 3: The paragraph has no class.",
    ]);
  });

  test("activating the line-2 error focuses the text on the wrong closing tag", async () => {
    const { view, text, onChange } = mount();
    const user = userEvent.setup();
    const button = view.getByRole("button", { name: /^Line 2:/ });
    await user.click(button);
    expect(document.activeElement).toBe(text);
    expect(HTML.slice(text.selectionStart, text.selectionEnd)).toBe("</h3>");
    expect(onChange).not.toHaveBeenCalled();
  });

  test("by keyboard: Tab to the action, Enter, and the place is selected", async () => {
    const { text } = mount();
    const user = userEvent.setup();
    act(() => text.focus());
    await user.tab();
    expect(document.activeElement?.textContent).toMatch(/^Line 2:/);
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(text);
    expect(HTML.slice(text.selectionStart, text.selectionEnd)).toBe("</h3>");
  });

  test("a diagnostic without a column selects its line's text", async () => {
    const { view, text } = mount();
    await userEvent
      .setup()
      .click(view.getByRole("button", { name: /^Line 3:/ }));
    expect(HTML.slice(text.selectionStart, text.selectionEnd)).toBe(
      "<p>Crease twice.</p>",
    );
  });

  test("read-only: the place is reachable and selectable, and nothing can be typed", async () => {
    const { view, text, onChange } = mount(true);
    const user = userEvent.setup();
    await user.click(view.getByRole("button", { name: /^Line 2:/ }));
    expect(document.activeElement).toBe(text);
    expect(text.readOnly).toBe(true);
    expect(HTML.slice(text.selectionStart, text.selectionEnd)).toBe("</h3>");
    await user.keyboard("x");
    fireEvent.keyDown(text, { key: "Backspace" });
    expect(onChange).not.toHaveBeenCalled();
    expect(text.value).toBe(HTML);
  });

  test("no diagnostics: no problems group", () => {
    const view = render(
      <CodeEditor value={HTML} onChange={() => {}} ariaLabel="HTML" />,
    );
    expect(view.queryByRole("group", { name: "Problems" })).toBe(null);
  });
});
