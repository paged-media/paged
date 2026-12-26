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

// Some work is not in the document yet (editor ADR 1259).

import { afterEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { act } from "react";

import { UnpreparedDialog } from "../../src/chrome/file-dialogs/UnpreparedDialog";
import {
  createEditorScope,
  EditorScopeProvider,
} from "../../src/state/editor-scope";
import { askUnprepared, type PreparePurpose } from "../../src/state/unprepared";

afterEach(cleanup);

/** The dialog on screen with its question; `got()` is the answer so far. */
const ask = async (purpose: PreparePurpose, reasons: string[] = []) => {
  const scope = createEditorScope();
  expect(askUnprepared(scope, { purpose, reasons })).toBeNull();
  render(
    <EditorScopeProvider scope={scope}>
      <UnpreparedDialog />
    </EditorScopeProvider>,
  );
  let answer = "";
  await act(async () => {
    void askUnprepared(scope, { purpose, reasons })!.then((a) => (answer = a));
  });
  return () => answer;
};

const press = (id: string) =>
  act(async () => void fireEvent.click(screen.getByTestId(`unprepared-${id}`)));

for (const id of ["retry", "keep", "proceed"] as const)
  test(`answers ${id}, and closes`, async () => {
    const got = await ask("save", ["The frame is locked."]);
    expect(screen.getByTestId("unprepared-reasons").textContent).toBe(
      "The frame is locked.",
    );
    await press(id);
    expect(got()).toBe(id);
    expect(screen.queryByTestId("unprepared-dialog")).toBeNull();
  });

test("Escape keeps editing", async () => {
  const got = await ask("switch");
  await act(
    async () =>
      void fireEvent.keyDown(screen.getByTestId("unprepared-dialog"), {
        key: "Escape",
      }),
  );
  expect(got()).toBe("keep");
});

test("a host that takes the bytes is not offered a copy", async () => {
  await ask("host");
  expect(screen.queryByTestId("unprepared-proceed")).toBeNull();
  await press("keep");
});
