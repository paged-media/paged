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

// Editor ADR 1243, amendment 3 — a sample's download shows, runs once at a
// time and, when it fails, is a report with Retry.

import {
  createEditorScope,
  documentScopeOf,
  operationFeedbackOf,
  type PagedEditor,
} from "@paged-media/shell";
import { createStrings } from "@paged-media/strings";
import { expect, test } from "bun:test";
import type { openSample, Sample } from "../../src/samples/catalog";
import {
  openSampleReported,
  reportUnknownSample,
  SAMPLE_OPENING,
} from "../../src/samples/opening";

const sample = (id: string): Sample => ({
  id,
  title: `Sample ${id}`,
  document: `${id}.paged`,
  fonts: [],
});

function editor() {
  const scope = documentScopeOf(createEditorScope());
  return { scope } as unknown as PagedEditor;
}

test("one sample opens at a time, and it is known which", async () => {
  const paged = editor();
  const opening = paged.scope.get(SAMPLE_OPENING);
  let arrive!: () => void;
  const asked: string[] = [];
  const open: typeof openSample = (_e, s) => {
    asked.push(s.id);
    return new Promise<void>((resolve) => (arrive = resolve));
  };
  const first = openSampleReported(paged, sample("a"), createStrings(), open);
  expect(opening.get()?.id).toBe("a");
  await openSampleReported(paged, sample("b"), createStrings(), open);
  expect(asked).toEqual(["a"]);
  arrive();
  await first;
  expect(opening.get()).toBeNull();
  expect(operationFeedbackOf(paged.scope).snapshot().toasts).toEqual([]);
});

test("a failed download is a report whose Retry asks again", async () => {
  const paged = editor();
  let tries = 0;
  const open: typeof openSample = () => {
    tries += 1;
    return tries === 1
      ? Promise.reject(new Error("document (503)"))
      : Promise.resolve();
  };
  await openSampleReported(paged, sample("a"), createStrings(), open);
  const [toast] = operationFeedbackOf(paged.scope).snapshot().toasts;
  expect(toast!.text.headline).toBe(
    "Could not open Sample a: it could not be downloaded; check your connection.",
  );
  expect(toast!.report.detail).toContain("503");
  expect(paged.scope.get(SAMPLE_OPENING).get()).toBeNull();
  toast!.report.remedy!.run!();
  expect(tries).toBe(2);
});

test("a link to a sample that is not listed says so", () => {
  const paged = editor();
  reportUnknownSample(paged, "gone", createStrings());
  expect(
    operationFeedbackOf(paged.scope).snapshot().toasts[0]!.text.headline,
  ).toBe(
    "Could not open the sample: this link names a sample that is not available.",
  );
});
