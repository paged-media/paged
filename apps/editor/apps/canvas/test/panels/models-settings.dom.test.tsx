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

// Settings ▸ Models and processing (Direct Layout ST, the brief's 12.29):
// each model is led by its task and where it runs; the local image model's
// variant shows its size while the local service is offline, choosing one
// downloads nothing, no settings reset acknowledges a licence, the setup
// guide names the files the user supplies, and Check again finds the
// service once it runs. A model of this browser says its origin, size,
// licence and the storage taken before it is installed.

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "@testing-library/react";

import {
  createMlRegistry,
  type MlHostClient,
  type MlHostHealth,
} from "@paged-media/plugin-sdk";
import {
  applyReset,
  createEditorScope,
  planReset,
  setEditorStorage,
  type StorageAdapter,
} from "@paged-media/shell";

import type { GpuInfo } from "../../src/ml/gpu";
import { createMemoryModelFiles, ModelStore } from "../../src/ml/model-store";
import { TEST_REGISTRY } from "../unit/ml/fixtures";
import { setMlService } from "../../src/ml/scope";
import {
  adapterSettingsStorage,
  ML_SETTINGS_KEY,
  MlService,
} from "../../src/ml/service";
import { ModelsPanel } from "../../src/panels/ml/models-panel";
import { ORIGIN, fixtureFetch, realWorker } from "../unit/ml/kit";
import { mountPanel, unmountAll } from "./harness";
import { covers } from "@paged-media/test-kit";

afterEach(unmountAll);

const settle = () =>
  act(async () => await new Promise((r) => setTimeout(r, 30)));

/** The local image service: offline until started; it never takes a
 *  configuration here. */
function localService() {
  const host = {
    running: false,
    configured: 0,
    health: async (): Promise<MlHostHealth> => {
      if (!host.running) throw new Error("ECONNREFUSED");
      return {
        ok: true,
        version: "0.1.0",
        api: 1,
        runtime: { binary: null, found: false },
        model: { id: null, configured: false, licenceAcknowledged: false },
        ready: false,
        capabilities: [],
        queue: { running: 0, queued: 0 },
      } as unknown as MlHostHealth;
    },
    config: async () => ({ sdBinary: null, model: null }),
    configure: async () => {
      host.configured++;
      throw new Error("not in this test");
    },
  };
  return host;
}

async function mount(gpu: GpuInfo = { webgpu: true, adapter: "Test GPU" }) {
  const data = new Map<string, string>();
  const storage: StorageAdapter = {
    persistent: true,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
  const scope = createEditorScope();
  setEditorStorage(scope, storage);
  const downloads = fixtureFetch();
  const host = localService();
  const worker = realWorker();
  const svc = new MlService({
    backend: createMlRegistry(),
    registry: TEST_REGISTRY,
    store: new ModelStore({
      files: createMemoryModelFiles(),
      origin: ORIGIN,
      fetch: downloads.fetch,
    }),
    worker: () => worker,
    host: host as unknown as MlHostClient,
    codec: {
      decode: async () => ({
        width: 1,
        height: 1,
        data: new Uint8ClampedArray(4),
      }),
      encode: async () => new Uint8Array(),
    },
    settings: adapterSettingsStorage(scope),
    detectGpu: async () => gpu,
    pollMs: 0,
  });
  setMlService(scope, svc);
  await act(async () => void (await svc.start()));
  const h = await mountPanel(ModelsPanel, {
    id: "paged.models",
    document: "none",
    scope,
  });
  await settle();
  return { h, svc, scope, data, downloads, host };
}

const q = (root: Element, sel: string) =>
  root.querySelector(sel) as HTMLElement | null;

describe("Settings ▸ Models and processing", () => {
  test("DL-12.29 — each model leads with its task and where it runs; with the local service offline a variant changes the size estimate and downloads nothing, no settings reset acknowledges the licence, the setup guide names the files, and Check again finds the service once it runs", async () => {
    const { h, svc, scope, data, downloads, host } = await mount();
    // The local image model first, led by its task and where it runs.
    expect(
      [...h.root.querySelectorAll<HTMLElement>("[data-ml-section]")].map(
        (s) => s.dataset["mlSection"],
      ),
    ).toEqual(["local", "browser"]);
    const card = q(h.root, '[data-ml-model="qwen-image-2.1"]')!;
    expect(card.firstElementChild!.textContent).toBe(
      "Generate and edit images",
    );
    expect(q(card, '[data-ml-where="local"]')!.textContent).toBe(
      "Runs on this machine, in the local image service",
    );
    expect(card.textContent).toContain("Qwen-Image 2.1 · User supplied");
    const matte = q(h.root, '[data-ml-model="paged.fixture.matte"]')!;
    expect(matte.firstElementChild!.textContent).toBe(
      "Separate subjects from their background",
    );
    expect(q(matte, '[data-ml-where="browser"]')!.textContent).toBe(
      "Runs in this browser",
    );

    // Offline: it says so and what to do.
    expect(q(card, "[data-ml-host]")!.dataset["mlHost"]).toBe("down");
    expect(q(card, "[data-ml-host]")!.textContent).toBe("Offline");
    expect(q(card, "[data-ml-host-hint]")!.textContent).toBe(
      "Start the local image service and supply the model files. Paged does not download this model.",
    );

    // The variant's size, shown while offline, changes with the variant.
    const variant = q(card, '[data-setting="ml-variant"]') as HTMLSelectElement;
    expect([...variant.options].map((o) => o.textContent)).toEqual([
      "Q2_K (smallest) · 2.3 GB",
      "Q4_K_M (recommended) · size shown by your download",
      "Q8_0 · 7.1 GB",
      "F16 (largest) · 13.2 GB",
    ]);
    const estimate = () =>
      q(h.root, '[data-ml-model="qwen-image-2.1"] [data-ml-estimate]')!
        .textContent;
    expect(estimate()).toBe("Size: shown by your download");
    const choose = async (value: string) => {
      const select = q(
        h.root,
        '[data-ml-model="qwen-image-2.1"] [data-setting="ml-variant"]',
      ) as HTMLSelectElement;
      await act(async () => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await settle();
    };
    await choose("Q2_K");
    expect(estimate()).toBe("Size: 2.3 GB");
    await choose("F16");
    expect(estimate()).toBe("Size: 13.2 GB");
    // Nothing is downloaded or handed to the service.
    expect(downloads.asked).toEqual([]);
    expect(host.configured).toBe(0);
    expect(svc.snapshot().models.every((m) => m.progress === null)).toBe(true);
    expect(JSON.parse(data.get(ML_SETTINGS_KEY)!)).toEqual({
      variants: { "qwen-image-2.1": "F16" },
      acknowledged: {},
    });

    // No reset acknowledges the licence (the models' choices are not in
    // any reset).
    const plan = planReset(scope, "all");
    expect(plan.rows.map((r) => r.entry.id)).not.toContain(ML_SETTINGS_KEY);
    expect(plan.protectedEntries.map((e) => e.id)).toContain(ML_SETTINGS_KEY);
    await act(async () => applyReset(scope, plan));
    await settle();
    const qwen = () =>
      svc.snapshot().models.find((m) => m.entry.id === "qwen-image-2.1")!;
    expect(qwen().acknowledged).toBe(false);
    expect(
      (
        q(
          h.root,
          '[data-ml-model="qwen-image-2.1"] [data-setting="ml-acknowledge"]',
        ) as HTMLInputElement
      ).checked,
    ).toBe(false);
    expect(
      (
        q(
          h.root,
          '[data-ml-model="qwen-image-2.1"] [data-action="ml-save-host"]',
        ) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(JSON.parse(data.get(ML_SETTINGS_KEY)!).acknowledged).toEqual({});

    // The setup guide names the files the user supplies.
    await act(async () =>
      q(
        h.root,
        '[data-ml-model="qwen-image-2.1"] [data-action="ml-setup-guide"]',
      )!.click(),
    );
    expect(
      [
        ...h.root.querySelectorAll(
          '[data-ml-model="qwen-image-2.1"] [data-ml-setup-files] li',
        ),
      ].map((li) => li.textContent),
    ).toEqual([
      "stable-diffusion.cpp binary (sd)",
      "Denoiser (the GGUF of the chosen quantisation)",
      "Text encoder: Qwen3-VL-8B-Instruct GGUF (UD-Q4_K_XL)",
      "VAE: qwen_image_2.1_vae_bf16.safetensors",
    ]);

    // The service is started: Check again finds it.
    host.running = true;
    await act(async () =>
      q(
        h.root,
        '[data-ml-model="qwen-image-2.1"] [data-action="ml-check-host"]',
      )!.click(),
    );
    await settle();
    const status = q(
      h.root,
      '[data-ml-model="qwen-image-2.1"] [data-ml-host]',
    )!;
    expect(status.dataset["mlHost"]).toBe("running");
    expect(status.textContent).toStartWith(
      "The local image service 0.1.0 is running",
    );
    expect(downloads.asked).toEqual([]);
  }, 60_000);

  test("DL-22.12 — with the local service stopped and no model installed, Models reopened on a CPU-only device keeps generation unavailable, and Check again transfers no model files", async () => {
    covers("panel:paged.models");
    const { h, svc, scope, downloads, host } = await mount({
      webgpu: false,
      adapter: null,
      reason: "no WebGPU adapter",
    });
    // Nothing installed, the service stopped: nothing generates.
    expect(svc.snapshot().models.every((m) => m.installed === null)).toBe(true);
    expect(svc.canGenerate()).toBe(false);
    expect(q(h.root, "[data-ml-gpu]")!.dataset["mlGpu"]).toBe("wasm");
    // Reopen Models: the same, said the same way, capability first.
    unmountAll();
    const again = await mountPanel(ModelsPanel, {
      id: "paged.models",
      document: "none",
      scope,
    });
    await settle();
    expect(q(again.root, "[data-ml-gpu]")!.dataset["mlGpu"]).toBe("wasm");
    expect(q(again.root, "[data-ml-gpu]")!.textContent).toBe(
      "Processor, without WebGPU: no WebGPU adapter",
    );
    const card = () => q(again.root, '[data-ml-model="qwen-image-2.1"]')!;
    expect(card().firstElementChild!.textContent).toBe(
      "Generate and edit images",
    );
    expect(q(card(), "[data-ml-host]")!.dataset["mlHost"]).toBe("down");
    expect(
      (q(card(), '[data-action="ml-try"]') as HTMLButtonElement).disabled,
    ).toBe(true);
    // Check again, the service still stopped: it stays unavailable, and
    // no model file is fetched or handed to the service.
    await act(async () => q(card(), '[data-action="ml-check-host"]')!.click());
    await settle();
    expect(q(card(), "[data-ml-host]")!.dataset["mlHost"]).toBe("down");
    expect(svc.canGenerate()).toBe(false);
    expect(
      (q(card(), '[data-action="ml-try"]') as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(downloads.asked).toEqual([]);
    expect(host.configured).toBe(0);
    expect(svc.snapshot().models.every((m) => m.progress === null)).toBe(true);
    expect(svc.snapshot().models.every((m) => m.installed === null)).toBe(true);
  }, 60_000);

  test("a model of this browser says where it comes from, its size, its licence and the storage the models take before it is installed", async () => {
    const { h, downloads } = await mount();
    const row = q(h.root, '[data-ml-model="paged.fixture.matte"]')!;
    await act(async () => q(row, '[data-action="ml-install"]')!.click());
    const dialog = q(document.body, '[data-testid="model-consent-dialog"]')!;
    expect(
      q(dialog, '[data-testid="model-consent-size"]')!.textContent,
    ).toContain("147 B");
    expect(
      q(dialog, '[data-testid="model-consent-origin"]')!.textContent,
    ).toContain(ORIGIN);
    expect(dialog.textContent).toContain("License:");
    expect(q(dialog, '[data-testid="model-consent-disk"]')!.textContent).toBe(
      "The model cache on this machine takes 0 B now.",
    );
    expect(downloads.asked).toEqual([]);
    await act(async () =>
      q(dialog, '[data-testid="model-consent-cancel"]')!.click(),
    );
    expect(downloads.asked).toEqual([]);
  }, 60_000);
});
