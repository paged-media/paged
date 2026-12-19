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

// A plug-in that does not arrive (§06, "an unavailable plug-in"): the others
// activate, the person is told which one is missing, and Problems keeps why.

import { expect, test } from "bun:test";

import { createEditorScope, operationFeedbackOf } from "@paged-media/shell";

import { problemsOf } from "../../../src/panels/review/problems-store";
import { createBundleActivator } from "../../../src/plugins/plugin-bundle-loader";
import { pluginFailures } from "../../../src/plugins/plugin-failure";

const bundle = (id: string) => ({ manifest: { id, version: "1.0.0" } });

test("a plug-in whose files do not arrive is named once; the others run", async () => {
  const scope = createEditorScope();
  const activator = createBundleActivator({
    entries: [
      {
        id: "media.paged.sheet",
        lane: "boot",
        load: () => Promise.reject(new TypeError("no network")),
      },
      {
        id: "media.paged.draw",
        lane: "boot",
        load: () => Promise.resolve(bundle("media.paged.draw")),
      },
    ],
    activate: ({ manifest }) => ({
      id: manifest.id,
      active: true,
      dispose() {},
    }),
    record: () => {},
    publishProblem: pluginFailures(scope),
  });
  await activator.boot();

  expect(activator.active()).toEqual(["media.paged.draw"]);
  expect(
    operationFeedbackOf(scope)
      .snapshot()
      .toasts.map((toast) => [toast.report.source, toast.text.headline]),
  ).toEqual([["media.paged.sheet", expect.stringContaining("Sheet")]]);
  expect(
    problemsOf(scope)
      .snapshot()
      .map((p) => [p.bundleId, p.severity, p.message]),
  ).toEqual([
    [
      "media.paged.sheet",
      "error",
      "media.paged.sheet failed to load: TypeError: no network",
    ],
  ]);
});
