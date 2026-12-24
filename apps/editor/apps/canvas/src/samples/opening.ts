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

// Opening a sample, reported (editor ADR 1243, amendment 3): the download
// before the document's own load takes seconds, so which sample is on its
// way is kept where the empty canvas can show it, one opens at a time, and
// a download that fails is a report with Retry, from a cover and from a
// `?sample=` link alike. What fails after the download (a file the engine
// refuses) is the document loader's to report, as for any other file.

import {
  documentScoped,
  operationFeedbackOf,
  type PagedEditor,
} from "@paged-media/shell";
import { defineMessages, type Strings } from "@paged-media/strings";
import { openSample, type Sample } from "./catalog";

const M = defineMessages("app.samples", {
  openAction: "open {name}",
  downloadFailed: "it could not be downloaded; check your connection",
  unknown: "this link names a sample that is not available",
  linkAction: "open the sample",
  retry: "Retry",
});

/** The sample on its way, or null. */
export interface SampleOpening {
  get(): Sample | null;
  set(sample: Sample | null): void;
  subscribe(listener: () => void): () => void;
}

export function createSampleOpening(): SampleOpening {
  let current: Sample | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (sample) => {
      if (sample === current) return;
      current = sample;
      for (const l of [...listeners]) l();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export const SAMPLE_OPENING = documentScoped(
  "sampleOpening",
  createSampleOpening,
);

/** Open `sample` and say how it went. A second request while one is on its
 *  way does nothing. Resolves once the document is open or the report is
 *  made; never rejects. */
export async function openSampleReported(
  paged: PagedEditor,
  sample: Sample,
  strings: Strings,
  open: typeof openSample = openSample,
): Promise<void> {
  const opening = paged.scope.get(SAMPLE_OPENING);
  if (opening.get()) return;
  opening.set(sample);
  const failure = await open(paged, sample, {
    setStatus: () => undefined,
    pushWarning: (w) => console.warn(`[samples] ${w}`),
  }).then(
    () => null,
    (e: unknown) => ({ detail: String(e) }),
  );
  opening.set(null);
  if (!failure) return;
  operationFeedbackOf(paged.scope).report({
    action: strings.t(M.openAction, { name: sample.title }),
    outcome: "recoverable-failure",
    reason: strings.t(M.downloadFailed),
    document: "unchanged",
    detail: failure.detail,
    key: `sample:${sample.id}`,
    source: "app.samples",
    remedy: {
      label: strings.t(M.retry),
      run: () => void openSampleReported(paged, sample, strings, open),
    },
  });
}

/** A `?sample=` link whose sample is not in the catalog, or whose catalog
 *  could not be read. */
export function reportUnknownSample(
  paged: PagedEditor,
  id: string,
  strings: Strings,
): void {
  operationFeedbackOf(paged.scope).report({
    action: strings.t(M.linkAction),
    outcome: "blocked",
    reason: strings.t(M.unknown),
    document: "unchanged",
    detail: id,
    key: "sample:unknown",
    source: "app.samples",
  });
}
