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

// `useWrittenField`: a list rewritten whole is shown as last written until
// the document is read again, so the next gesture starts from it.

import { expect, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";

import type { ObjectField } from "@paged-media/shell";

import { useWrittenField } from "../../src/panels/appearance/written-field";

type Answer = (applied: boolean) => void;

/** A field whose reads, targets and answers the test decides. */
function setup() {
  const answers: Answer[] = [];
  const field = (read: unknown, on = "frame:a", path = "list") =>
    ({
      path,
      addresses: [on],
      state: { state: "value", value: read },
      value: { type: "list", value: read },
      bindingState: "value",
      commit: () =>
        new Promise((resolve) => {
          answers.push((applied) =>
            resolve({ applied, undoSteps: applied ? 1 : 0 } as never),
          );
        }),
      onCommit: () => {},
    }) as unknown as ObjectField;
  const first = ["read"];
  const h = renderHook((f: ObjectField) => useWrittenField(f), {
    initialProps: field(first),
  });
  return {
    field,
    first,
    rerender: h.rerender,
    shown: () => (h.result.current.state as { value: unknown }).value,
    wire: () => h.result.current.value as unknown,
    write: (v: unknown) => act(() => void h.result.current.commit!(v)),
    answer: (no: number, applied: boolean) =>
      act(async () => answers[no]!(applied)),
  };
}

test("the last write is shown at once and until the read after it", async () => {
  const s = setup();
  expect(s.shown()).toEqual(["read"]);
  s.write(["one"]);
  expect(s.shown()).toEqual(["one"]);
  expect(s.wire()).toEqual({ type: "list", value: ["one"] });
  s.write(["two"]);
  // The read of the first write comes while the second is on its way.
  await s.answer(0, true);
  s.rerender(s.field(["one, read back"]));
  expect(s.shown()).toEqual(["two"]);
  await s.answer(1, true);
  expect(s.shown()).toEqual(["two"]);
  s.rerender(s.field(["two, read back"]));
  expect(s.shown()).toEqual(["two, read back"]);
});

test("a refused write is taken back, an older write's refusal is not its own", async () => {
  const s = setup();
  s.write(["one"]);
  s.write(["two"]);
  await s.answer(0, false);
  expect(s.shown()).toEqual(["two"]);
  await s.answer(1, false);
  expect(s.shown()).toEqual(["read"]);
});

test("another target or another path never shows it", async () => {
  const s = setup();
  s.write(["one"]);
  s.rerender(s.field(["b"], "frame:b"));
  expect(s.shown()).toEqual(["b"]);
  s.rerender(s.field(s.first));
  expect(s.shown()).toEqual(["read"]);
  s.write(["two"]);
  s.rerender(s.field(["c"], "frame:a", "other"));
  expect(s.shown()).toEqual(["c"]);
});
