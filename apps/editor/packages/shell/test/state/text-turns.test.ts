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

import { documentRecordOf } from "../../src/state/document-context";
import {
  createDocumentScope,
  createEditorScope,
  setActiveDocumentScope,
} from "../../src/state/editor-scope";
import { TEXT_TURNS } from "../../src/state/text-turns";

const opened = (docId: string) =>
  ({ docId, pageCount: 1, pageIds: ["p"] }) as never;

test("what is pressed in a document is never done to another one", async () => {
  for (const leave of ["switch", "open in its place"]) {
    const scope = createEditorScope();
    const first = createDocumentScope(scope);
    setActiveDocumentScope(scope, first);
    documentRecordOf(first).setHandle(opened("one"));
    const turns = scope.get(TEXT_TURNS);
    const done: string[] = [];
    let go = () => {};
    const key = turns.take(() => new Promise<void>((r) => (go = r)));
    const bold = turns.takeWithText(() => done.push("bold"));
    await Promise.resolve();
    if (leave === "switch") {
      const second = createDocumentScope(scope);
      documentRecordOf(second).setHandle(opened("one"));
      setActiveDocumentScope(scope, second);
    } else documentRecordOf(first).setHandle(opened("two"));
    const next = turns.take(() => done.push("the next document's key"));
    go();
    await key;
    expect(await bold).toBeUndefined();
    await next;
    expect(done).toEqual(["the next document's key"]);
  }
});

test("a turn that fails does not hold up the next", async () => {
  const turns = createEditorScope().get(TEXT_TURNS);
  const failed = turns.take(() => Promise.reject(new Error("no")));
  const next = turns.take(() => "typed");
  await expect(failed).rejects.toThrow("no");
  expect(await next).toBe("typed");
});
