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

// The ML service's test model (editor ADR 290): the bytes of its files
// (test/fixtures/ml), by file name, one source for the generator script and
// the test that holds the committed files to it; and its registry entry,
// `paged.fixture.matte`. It is not in the shipped registry (editor ADR 207,
// amendment of 2026-12-17): the tests add it (`TEST_REGISTRY`), the e2e
// spec puts it on the page for a test build.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  parseModelRegistry,
  SHIPPED_REGISTRY,
  withTestModels,
  type ModelEntry,
  type ModelRegistry,
} from "../../../src/ml/registry";
import fixtureModels from "../../fixtures/ml/models.json";
import { tinyOnnxModel } from "./onnx-fixture";

/** The directory of the test model's files, served at `/ml/fixtures/`. */
export const FIXTURE_DIR = join(import.meta.dir, "..", "..", "fixtures", "ml");

/** The registry of the test models alone. */
export const FIXTURE_REGISTRY: ModelRegistry =
  parseModelRegistry(fixtureModels).registry;

/** The shipped registry with the test models, as a test build has it. */
export const TEST_REGISTRY: ModelRegistry = withTestModels(
  SHIPPED_REGISTRY,
  fixtureModels,
);

/** The sigmoid matte test model. */
export const FIXTURE_MODEL: ModelEntry = FIXTURE_REGISTRY.models.find(
  (m) => m.id === "paged.fixture.matte",
)!;

/** A committed fixture file by its URL (`/ml/fixtures/<name>`), or null. */
export function readFixture(path: string): Uint8Array | null {
  const name = path.startsWith("/ml/fixtures/")
    ? path.slice("/ml/fixtures/".length)
    : null;
  if (!name || name.includes("/")) return null;
  try {
    return new Uint8Array(readFileSync(join(FIXTURE_DIR, name)));
  } catch {
    return null;
  }
}

export const ML_FIXTURES: Record<string, () => Uint8Array> = {
  "matte-sigmoid.onnx": () => tinyOnnxModel("Sigmoid"),
  "matte-hard-sigmoid.onnx": () => tinyOnnxModel("HardSigmoid"),
};

/** The test model's row of a service snapshot. */
export function fixtureOf<T extends { entry: { id: string } }>(snapshot: {
  models: readonly T[];
}): T {
  const row = snapshot.models.find((m) => m.entry.id === FIXTURE_MODEL.id);
  if (!row) throw new Error("the test model is not in the registry");
  return row;
}
