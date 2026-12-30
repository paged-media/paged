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

import {
  createFakeEditor,
  loadBundle,
  silentConsole,
} from "@paged-media/plugin-sdk";
import { createEditorScope, operationFeedbackOf } from "@paged-media/shell";

import { problemsOf } from "../../../src/panels/review/problems-store";
import { createBundleActivator } from "../../../src/plugins/plugin-bundle-loader";
import { pluginFailures } from "../../../src/plugins/plugin-failure";
import { createGuardedLoader } from "../../../src/plugins/plugin-load-guard";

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

// The SDK's `loadBundle` does not throw for a plug-in whose `activate()`
// does: it answers `active: false`. The guard read "did not throw" as
// "loaded", so the plug-in was on record as running and nobody was told.
test("a plug-in whose activate() throws is named once, and is not on record as loaded", async () => {
  const scope = createEditorScope();
  const recorded: { code: string; data?: Record<string, unknown> }[] = [];
  const roster: [string, boolean][] = [];
  const fake = createFakeEditor();
  const plugin = (id: string, activate: () => void) => ({
    manifest: { id, name: id, version: "1.0.0", apiVersion: "^0.2" },
    activate() {
      activate();
      return { dispose() {} };
    },
  });
  const activator = createBundleActivator({
    entries: [
      {
        id: "media.paged.sheet",
        lane: "boot",
        load: async () =>
          plugin("media.paged.sheet", () => {
            throw new TypeError("no grid");
          }),
      },
      {
        id: "media.paged.draw",
        lane: "boot",
        load: async () => plugin("media.paged.draw", () => {}),
      },
    ],
    activate: createGuardedLoader({
      load: (bundle: ReturnType<typeof plugin>) =>
        loadBundle(() => fake.editor, bundle, {
          console: silentConsole,
          diagnosticsSink: problemsOf(scope),
        }),
      record: (entry) => void recorded.push(entry),
      notePlugin: (id, _version, active) => void roster.push([id, active]),
      publishProblem: pluginFailures(scope),
    }),
    record: () => {},
    publishProblem: pluginFailures(scope),
  });
  await activator.boot();

  expect(activator.active()).toEqual(["media.paged.draw"]);
  expect(roster).toEqual([
    ["media.paged.sheet", false],
    ["media.paged.draw", true],
  ]);
  expect(recorded.map((e) => [e.data?.plugin, e.data?.ok])).toEqual([
    ["media.paged.sheet", false],
    ["media.paged.draw", true],
  ]);
  expect(
    operationFeedbackOf(scope)
      .snapshot()
      .toasts.map((toast) => [toast.report.source, toast.text.headline]),
  ).toEqual([["media.paged.sheet", expect.stringContaining("Sheet")]]);
  // One row, though the SDK and the guard both report it.
  expect(
    problemsOf(scope)
      .snapshot()
      .map((p) => [p.bundleId, p.message]),
  ).toEqual([
    [
      "media.paged.sheet",
      "media.paged.sheet failed to activate: TypeError: no grid",
    ],
  ]);
});
