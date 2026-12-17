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

// Editor ADR 290 — the model registry: the shipped list parses whole and
// holds no test model (editor ADR 207, amendment of 2026-12-17), the test
// model's files are the generator's bytes with its entry's sha256 and size,
// no Tier-A model is enabled, the Tier-B model is user-installed behind a
// licence acknowledgement, a test build adds the page's test models, and a
// bad entry is dropped with its reason.

import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";

import {
  parseModelRegistry,
  SHIPPED_REGISTRY,
  TEST_MODELS_GLOBAL,
  variantBytes,
  variantOf,
  withTestModels,
} from "../../../src/ml/registry";
import shipped from "../../../src/ml/models.json";
import fixtureModels from "../../fixtures/ml/models.json";
import {
  FIXTURE_REGISTRY,
  ML_FIXTURES,
  readFixture,
  TEST_REGISTRY,
} from "./fixtures";

describe("[plugin-platform.ml-service] model registry", () => {
  test("the shipped registry parses with no problem", () => {
    const { registry, problems } = parseModelRegistry(shipped);
    expect(problems).toEqual([]);
    expect(registry.models.map((m) => m.id)).toEqual(["qwen-image-2.1"]);
    expect(registry.models.some((m) => m.fixture)).toBe(false);
  });

  test("every fixture file is the generator's bytes, with the registry's sha256 and size", () => {
    expect(parseModelRegistry(fixtureModels).problems).toEqual([]);
    const files = FIXTURE_REGISTRY.models
      .filter((m) => m.fixture)
      .flatMap((m) => m.variants.flatMap((v) => v.files));
    expect(files.length).toBe(2);
    for (const f of files) {
      const name = f.url.split("/").pop()!;
      const committed = readFixture(f.url)!;
      expect(committed).not.toBeNull();
      expect([...committed]).toEqual([...ML_FIXTURES[name]!()]);
      expect(createHash("sha256").update(committed).digest("hex")).toBe(
        f.sha256,
      );
      expect(committed.length).toBe(f.size);
    }
  });

  test("the shipped registry enables no Tier-A model", () => {
    for (const m of SHIPPED_REGISTRY.models)
      expect({ id: m.id, enabledTierA: m.tier === "A" && m.enabled }).toEqual({
        id: m.id,
        enabledTierA: false,
      });
  });

  test("a test build adds the models the page holds; a shipped id wins and a bad entry is dropped", () => {
    expect(withTestModels(SHIPPED_REGISTRY, undefined)).toBe(SHIPPED_REGISTRY);
    expect(TEST_REGISTRY.models.map((m) => m.id)).toEqual([
      "qwen-image-2.1",
      "paged.fixture.matte",
    ]);
    const qwen = SHIPPED_REGISTRY.models[0]!;
    const page = {
      version: 1,
      models: [{ ...qwen, title: "Not the shipped one" }, { id: "Bad Id" }],
    };
    expect(withTestModels(SHIPPED_REGISTRY, page)).toBe(SHIPPED_REGISTRY);
    // The page global is the default source.
    const g = globalThis as Record<string, unknown>;
    g[TEST_MODELS_GLOBAL] = fixtureModels;
    try {
      expect(withTestModels(SHIPPED_REGISTRY).models.length).toBe(2);
    } finally {
      delete g[TEST_MODELS_GLOBAL];
    }
  });

  test("the Tier-B model is never downloaded and asks for its licence", () => {
    const qwen = SHIPPED_REGISTRY.models.find(
      (m) => m.id === "qwen-image-2.1",
    )!;
    expect(qwen.install).toBe("user");
    expect(qwen.licence.requiresAcknowledgement).toBe(true);
    expect(qwen.licence.title).toBe("Qwen Research License");
    for (const v of qwen.variants) expect(v.files).toEqual([]);
    expect(qwen.components!.map((c) => c.role)).toEqual([
      "diffusionModel",
      "textEncoder",
      "vae",
    ]);
    expect(variantBytes(variantOf(qwen, "Q8_0"))).toBe(7_600_000_000);
    expect(variantBytes(variantOf(qwen, "Q4_K_M"))).toBeNull();
    expect(variantOf(qwen, "nope").id).toBe("Q4_K_M");
  });

  test("a bad entry is dropped with its reason; the rest stay", () => {
    const good = fixtureModels.models[0]!;
    const { registry, problems } = parseModelRegistry({
      version: 1,
      models: [
        good,
        { ...good, id: "Bad Id" },
        {
          ...good,
          id: "no-hash",
          variants: [
            {
              id: "x",
              title: "x",
              files: [{ name: "m.onnx", url: "/m", sha256: "zz", size: 1 }],
            },
          ],
          defaultVariant: "x",
        },
        { ...good, id: "tier-b-download", tier: "B" },
        { ...good, id: "paged.fixture.matte" },
        {
          ...good,
          id: "path-name",
          variants: [
            {
              id: "x",
              title: "x",
              files: [
                {
                  name: "../m.onnx",
                  url: "/m",
                  sha256: "a".repeat(64),
                  size: 1,
                },
              ],
            },
          ],
          defaultVariant: "x",
        },
      ],
    });
    expect(registry.models.map((m) => m.id)).toEqual(["paged.fixture.matte"]);
    expect(problems.map((p) => p.id)).toEqual([
      "Bad Id",
      "no-hash",
      "tier-b-download",
      "paged.fixture.matte",
      "path-name",
    ]);
    expect(
      parseModelRegistry({ version: 2, models: [] }).problems[0]!.problem,
    ).toMatch(/version 1/);
  });
});
