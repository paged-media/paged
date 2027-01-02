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
  detachedEditorScope,
  operationFeedbackOf,
  saveStateOf,
} from "@paged-media/shell";
import { expect, test } from "bun:test";

import { reportFileFailure } from "../../../src/app/file-failure";

test("a failed save is said until the document is saved; another failure stays", () => {
  const scope = detachedEditorScope();
  const save = saveStateOf(scope);
  const said = () =>
    operationFeedbackOf(scope)
      .snapshot()
      .toasts.map((x) => x.text.headline);
  reportFileFailure(scope, "Open PDF", new Error("it is damaged."));
  save.dispatch({ type: "opened", origin: { kind: "blank" }, at: 1 });
  save.dispatch({ type: "save-started", at: 2, revision: 0 });
  save.dispatch({
    type: "save-failed",
    code: "export-failed",
    detail: "no room",
    at: 3,
  });
  reportFileFailure(scope, "Save", new Error("no room"));
  expect(said()).toEqual([
    "Open PDF failed — it is damaged",
    "The document could not be saved: no room. It is still open, and your changes are kept.",
  ]);
  save.dispatch({ type: "save-started", at: 4, revision: 0 });
  save.dispatch({
    type: "stored",
    destination: { kind: "file", name: "a.docx" },
  });
  save.dispatch({ type: "save-finished", at: 5 });
  expect(said()).toEqual(["Open PDF failed — it is damaged"]);
});
