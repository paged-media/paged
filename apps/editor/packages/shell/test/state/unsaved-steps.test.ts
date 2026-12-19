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

import { expect, test } from "bun:test";

import { unsavedSteps } from "../../src/state/replace-guard";

const at = (...times: number[]) => times.map((t) => ({ at: t }));

test("a document never saved loses every step", () => {
  expect(unsavedSteps({ undo: at(1, 2, 3), redo: at(4) }, null)).toBe(3);
});

test("a saved one loses the steps since, and the saved ones undone since", () => {
  expect(unsavedSteps({ undo: at(1, 2, 8, 9), redo: [] }, 5)).toBe(2);
  expect(unsavedSteps({ undo: at(1), redo: at(2, 3) }, 5)).toBe(2);
  // Made after the save and undone again: nothing to lose of them.
  expect(unsavedSteps({ undo: at(1, 2, 6), redo: at(7) }, 5)).toBe(1);
});

test("a step that does not say when it was made counts", () => {
  expect(unsavedSteps({ undo: [{}], redo: [{}] }, 5)).toBe(1);
});

test("no step to name is no count", () => {
  expect(unsavedSteps({ undo: [], redo: [] }, null)).toBeNull();
  expect(unsavedSteps({ undo: at(1), redo: [] }, 5)).toBeNull();
});
