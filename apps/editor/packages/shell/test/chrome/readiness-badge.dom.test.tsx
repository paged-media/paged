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

// The header's readiness badge (ADR 1236) never claims "Ready" or
// "Approved" for a revision its check did not read: after an edit it says
// "Changed since check" until the check of the change lands, and its
// tooltip names the revision checked.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { ReadinessBadge } from "../../src/chrome/ReadinessBadge";
import {
  createEditorScope,
  EditorScopeProvider,
} from "../../src/state/editor-scope";
import { setPublicationReadiness } from "../../src/state/publication-readiness";

afterEach(() => cleanup());

function mount() {
  const scope = createEditorScope();
  const view = render(
    <EditorScopeProvider scope={scope}>
      <ReadinessBadge />
    </EditorScopeProvider>,
  );
  const badge = () =>
    view.container.querySelector<HTMLButtonElement>(
      "[data-publication-readiness]",
    );
  return { scope, badge };
}

describe("ReadinessBadge", () => {
  test("a passing check of the current revision reads Ready, with the revision checked", () => {
    const { scope, badge } = mount();
    act(() =>
      setPublicationReadiness(scope, {
        level: "ready",
        open: 0,
        details: [],
        checkedRevision: 7,
        stale: false,
      }),
    );
    expect(badge()?.getAttribute("aria-label")).toMatch(/Ready/);
    expect(badge()?.hasAttribute("data-readiness-stale")).toBe(false);
    expect(badge()?.title).toContain("Checked revision 7");
  });

  test("after an edit a passing result reads Changed since check, never Ready or Approved", () => {
    const { scope, badge } = mount();
    for (const level of ["ready", "approved"] as const) {
      act(() =>
        setPublicationReadiness(scope, {
          level,
          open: 0,
          details: [],
          checkedRevision: 7,
          stale: true,
        }),
      );
      const label = badge()?.getAttribute("aria-label") ?? "";
      expect(label).toMatch(/Changed since check/);
      expect(label).not.toMatch(/Ready|Approved/);
      expect(badge()?.hasAttribute("data-readiness-stale")).toBe(true);
      expect(badge()?.title).toContain("Checked revision 7");
    }
  });

  test("a blocked result stays blocked when stale: what is known wrong is still shown", () => {
    const { scope, badge } = mount();
    act(() =>
      setPublicationReadiness(scope, {
        level: "blocked",
        open: 1,
        details: ["Text is overset"],
        checkedRevision: 3,
        stale: true,
      }),
    );
    expect(badge()?.getAttribute("data-publication-readiness")).toBe("blocked");
    expect(badge()?.hasAttribute("data-readiness-stale")).toBe(false);
    expect(badge()?.title).toContain("Text is overset");
  });
});
