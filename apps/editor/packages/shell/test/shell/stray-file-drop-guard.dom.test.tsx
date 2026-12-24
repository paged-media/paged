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

import {
  cleanup,
  createEvent,
  fireEvent,
  render,
} from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

import { StrayFileDropGuard } from "../../src/shell/StrayFileDropGuard";
import { EditorRoot } from "../../src/state/editor-root";
import {
  createEditorScope,
  EditorScopeProvider,
} from "../../src/state/editor-scope";

afterEach(() => cleanup());

function mount(ownsPage: boolean) {
  const { container } = render(
    <EditorScopeProvider scope={createEditorScope()}>
      <EditorRoot ownsPage={ownsPage}>
        <StrayFileDropGuard />
        <div data-panel="" />
        <div data-takes="" onDragOver={(e) => e.preventDefault()} />
        <input type="file" />
      </EditorRoot>
    </EditorScopeProvider>,
  );
  /** Whether the drag was refused, taken or left to the browser. */
  return (selector: string, kind: "dragOver" | "drop", types = ["Files"]) => {
    const target = container.querySelector(selector)!;
    const dataTransfer = { types, dropEffect: "copy" };
    const event = createEvent[kind](target, { dataTransfer });
    fireEvent(target, event);
    return !event.defaultPrevented
      ? "browser"
      : (event as DragEvent).dataTransfer!.dropEffect === "none"
        ? "refused"
        : "taken";
  };
}

test("a file dropped where nothing takes it never leaves the page", () => {
  const drag = mount(true);
  expect(drag("[data-panel]", "dragOver")).toBe("refused");
  expect(drag("[data-panel]", "drop")).toBe("refused");
  // A surface that takes files, a file field, a drag that is no file.
  expect(drag("[data-takes]", "dragOver")).toBe("taken");
  expect(drag("input", "drop")).toBe("browser");
  expect(drag("[data-panel]", "dragOver", ["text/plain"])).toBe("browser");
});

test("an embedded editor leaves its host's page alone", () => {
  expect(mount(false)("[data-panel]", "drop")).toBe("browser");
});
