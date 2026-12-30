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

// A profile that names no preset (editor ADR 274, amendment of
// 2026-12-17). Resolution is total, so the editor would start as the base
// profile: the full editor, every panel, the role "editor". A misspelt
// `template-fil` would hand a filler an editor that can change everything.
// An embed (createEditor, mountEditor with a profile, the iframe bridge)
// refuses it before anything mounts, with the code `unknownProfile` and the
// closest preset; a development URL (`?profile=`) stays lenient and says
// so in the notice strip (runtime-notices.dom.test.tsx).

import { afterEach, describe, expect, test } from "bun:test";

import { serveBridge } from "../../src/embed/bridge";
import { createEditor } from "../../src/embed/create-editor";
import { isEditorError } from "../../src/embed/errors";
import { profileFromSearch } from "../../src/profiles/from-url";
import { PRESETS } from "../../src/profiles/presets";
import { hostProfile, refuseUnresolved } from "../../src/profiles/refuse";

const g = globalThis as { crossOriginIsolated?: unknown; fetch: typeof fetch };
const isolated = Object.getOwnPropertyDescriptor(
  globalThis,
  "crossOriginIsolated",
);
const realFetch = g.fetch;
afterEach(() => {
  if (isolated)
    Object.defineProperty(globalThis, "crossOriginIsolated", isolated);
  else delete g.crossOriginIsolated;
  g.fetch = realFetch;
});

function isolate() {
  Object.defineProperty(globalThis, "crossOriginIsolated", {
    value: true,
    configurable: true,
  });
}

const refusal = (run: () => unknown): unknown => {
  try {
    run();
  } catch (e) {
    return e;
  }
  return null;
};

describe("an embed refuses a profile that names no preset", () => {
  test("createEditor refuses a misspelt preset with unknownProfile and the closest preset, mounting nothing", async () => {
    isolate();
    const element = document.createElement("div");
    const refused = await createEditor(element, {
      profile: "template-fil",
    }).catch((e: unknown) => e);
    expect(isEditorError(refused)).toBe(true);
    expect((refused as { code: string }).code).toBe("unknownProfile");
    const message = (refused as Error).message;
    expect(message).toContain('No preset is named "template-fil".');
    expect(message).toContain('Did you mean "template-fill"?');
    expect(message).toContain("Nothing was mounted.");
    for (const id of ["full", "template-fill", "viewer"])
      expect(message).toContain(id);
    expect(element.childElementCount).toBe(0);
  });

  test("a profile object extending an unknown preset is refused too; a role does not rescue it", async () => {
    isolate();
    const element = document.createElement("div");
    const refused = await createEditor(element, {
      profile: { extends: "veiwer", title: "Proof" },
      role: "viewer",
    }).catch((e: unknown) => e);
    expect((refused as { code: string }).code).toBe("unknownProfile");
    expect((refused as Error).message).toContain('Did you mean "viewer"?');
    expect(element.childElementCount).toBe(0);
  });

  test("the refusal comes before the sample catalog is read", async () => {
    isolate();
    const asked: string[] = [];
    g.fetch = ((url: string) => {
      asked.push(String(url));
      return Promise.reject(new Error("no network in this test"));
    }) as unknown as typeof fetch;
    const refused = await createEditor(document.createElement("div"), {
      profile: "nothing-like-a-preset",
      sample: "lookbook",
    }).catch((e: unknown) => e);
    expect((refused as { code: string }).code).toBe("unknownProfile");
    expect((refused as Error).message).not.toContain("Did you mean");
    expect(asked).toEqual([]);
  });

  test("every preset resolves; a profile of the host's own says that it starts from the full editor", () => {
    for (const id of Object.keys(PRESETS))
      expect(refusal(() => hostProfile({ extends: id }))).toBeNull();
    expect(
      refusal(() => hostProfile({ extends: "full", title: "Mine" })),
    ).toBeNull();
    // Without `extends` it may as well be a misspelt one.
    expect(refusal(() => hostProfile({ title: "Mine" }))).toMatchObject({
      code: "unknownProfile",
    });
  });

  test("mountEditor's resolution refuses an unknown preset and a cycle of presets (refuseUnresolved)", () => {
    const { problems } = profileFromSearch("?profile=template-fil");
    const refused = refusal(() => refuseUnresolved(problems));
    expect((refused as { code: string }).code).toBe("unknownProfile");
    expect(refusal(() => refuseUnresolved([]))).toBeNull();
    // A chain that returns to itself is refused too, saying so.
    const circle = refusal(() =>
      refuseUnresolved([
        {
          path: "extends",
          message: 'preset "a" extends itself through its chain; stopped there',
          code: "presetCycle",
          preset: "a",
        },
      ]),
    );
    expect((circle as { code: string }).code).toBe("unknownProfile");
    expect((circle as Error).message).toContain(
      'The profile\'s presets extend each other in a circle at "a".',
    );
    // A malformed field is reported, never a reason to refuse.
    expect(
      refusal(() =>
        refuseUnresolved([{ path: "regions.menubar", message: "not a list" }]),
      ),
    ).toBeNull();
  });

  test("the iframe bridge fails the init with unknownProfile", async () => {
    isolate();
    const self = new EventTarget() as unknown as Window;
    const posted: { type: string; code?: string; error?: string }[] = [];
    const peer = {
      postMessage: (msg: { type: string }) => posted.push(msg),
    } as unknown as Window;
    const ready = serveBridge({
      element: document.createElement("div"),
      peer,
      self,
      origins: ["https://host.example"],
    });
    self.dispatchEvent(
      Object.assign(new Event("message"), {
        data: { type: "paged:init", config: { profile: "template-fil" } },
        origin: "https://host.example",
        source: peer,
      }),
    );
    expect(await ready).toBeNull();
    expect(posted.at(-1)).toMatchObject({
      type: "paged:failed",
      code: "unknownProfile",
    });
    expect(posted.at(-1)?.error).toContain('Did you mean "template-fill"?');
  });
});

describe("a development URL stays lenient", () => {
  test("?profile= with a misspelt preset opens the full editor and reports the closest preset", () => {
    const { profile, problems } = profileFromSearch("?profile=template-fil");
    expect(profile.bundles).toBe("all");
    expect(profile.role).toBe("editor");
    expect(problems).toEqual([
      {
        path: "extends",
        message: 'unknown preset "template-fil"; did you mean "template-fill"?',
        code: "unknownPreset",
        preset: "template-fil",
        suggestion: "template-fill",
      },
    ]);
  });
});
