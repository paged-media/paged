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

// A host's document on its way (editor ADR 274, amendment of 2026-12-30,
// item 9): the editor opens on "Opening…" before the file is there, and
// that takes no place a document would take.

import { expect, test } from "bun:test";

import {
  documentRecordOf,
  expectDocument,
} from "../../src/state/document-context";
import { createEditorScope } from "../../src/state/editor-scope";

test("a document on its way is the first stage of its load, until it is there or does not come", () => {
  const scope = createEditorScope();
  const record = documentRecordOf(scope);
  const settled = expectDocument(scope, "card.paged");
  expect(record.loading()).toMatchObject({
    name: "card.paged",
    stage: "recognized",
    expected: true,
  });
  expect(record.handle()).toBeNull();
  settled();
  expect(record.loading()).toBeNull();
});

test("the load that follows is its own: ending the wait leaves it", () => {
  const scope = createEditorScope();
  const record = documentRecordOf(scope);
  const settled = expectDocument(scope);
  const load = { name: "card.paged", bytes: 10, stage: "geometry" } as const;
  record.setLoading(load);
  settled();
  expect(record.loading()).toBe(load);
});
