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

// The crash screen: a failure in the chrome shows plain words, what is kept
// and the way on, never a bare stack trace.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { setEngineRestart } from "../../src/chrome/EngineFailureNotice";
import { DebugErrorBoundary } from "../../src/shell/debug";
import {
  createEditorScope,
  EditorScopeProvider,
} from "../../src/state/editor-scope";

afterEach(() => cleanup());

function Broken(): never {
  throw new Error("cannot read x of undefined");
}

function crash(ownsPage: boolean, scope = createEditorScope()) {
  const quiet = spyOn(console, "error").mockImplementation(() => undefined);
  const { container } = render(
    <EditorScopeProvider scope={scope}>
      <DebugErrorBoundary label="t" scope={scope} ownsPage={ownsPage}>
        <Broken />
      </DebugErrorBoundary>
    </EditorScopeProvider>,
  );
  quiet.mockRestore();
  return container;
}

describe("the crash screen", () => {
  test("the page's own editor offers Reload; the stack is under Details", () => {
    const root = crash(true);
    const screen = root.querySelector('[data-editor-crash][role="alert"]')!;
    expect(screen.querySelector("h1")!.textContent).toBe(
      "Paged ran into a problem",
    );
    expect(
      screen.querySelector('[data-crash-recovery="reload"]')!.textContent,
    ).toBe("Reload");
    expect(screen.textContent).toContain("This editor keeps no recovery copy");
    const details = screen.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain("cannot read x of undefined");
  });

  test("an embedded editor never offers to reload its host's page", () => {
    expect(crash(false).querySelector("[data-crash-recovery]")).toBeNull();
    const scope = createEditorScope();
    let restarted = 0;
    setEngineRestart(scope, () => void restarted++);
    const button = crash(false, scope).querySelector<HTMLElement>(
      '[data-crash-recovery="restart"]',
    )!;
    act(() => void fireEvent.click(button));
    expect(restarted).toBe(1);
  });
});
