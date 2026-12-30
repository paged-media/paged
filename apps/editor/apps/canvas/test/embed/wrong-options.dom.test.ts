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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// Options that fail safely (editor ADR 1253, amendment of 2026-12-30). A
// wrong value of an option the editor knows is refused before anything
// mounts, with a code; a name it does not know is reported, with the
// closest one it does. The same table runs directly and through the
// frame's bridge, and none of it may hang: a role with a capital letter
// used to start with every right, `{ profil }` opened the full editor, and
// a wrong value in a framed editor's config was answered by nothing at all.

import { afterEach, describe, expect, test } from "bun:test";

import { serveBridge } from "../../src/embed/bridge";
import { checkConfig, localeOf } from "../../src/embed/config";
import { connectEditor } from "../../src/embed/connect";
import { createEditor, type EditorConfig } from "../../src/embed/create-editor";
import { isEditorError, type EditorError } from "../../src/embed/errors";
import { unknownNames, unknownTokens } from "../../src/embed/known-names";
import { hostProfile } from "../../src/profiles/refuse";
import { PRESETS } from "../../src/profiles/presets";

const isolated = Object.getOwnPropertyDescriptor(
  globalThis,
  "crossOriginIsolated",
);
afterEach(() => {
  if (isolated)
    Object.defineProperty(globalThis, "crossOriginIsolated", isolated);
  else
    delete (globalThis as { crossOriginIsolated?: unknown })
      .crossOriginIsolated;
});
function isolate() {
  Object.defineProperty(globalThis, "crossOriginIsolated", {
    value: true,
    configurable: true,
  });
}

const HOST = "https://host.example";

/** The answer of a frame whose host sent `config`. */
async function throughTheFrame(config: unknown) {
  const self = new EventTarget() as unknown as Window;
  const posted: { type: string; code?: string; error?: string }[] = [];
  const peer = {
    postMessage: (msg: { type: string }) => posted.push(msg),
  } as unknown as Window;
  const ready = serveBridge({
    element: document.createElement("div"),
    peer,
    self,
    origins: [HOST],
  });
  self.dispatchEvent(
    Object.assign(new Event("message"), {
      data: { type: "paged:init", config },
      origin: HOST,
      source: peer,
    }),
  );
  expect(await ready).toBeNull();
  return posted.at(-1)!;
}

/** What is refused: the config, the code, and what the message says. */
const REFUSED: readonly [string, unknown, string, string][] = [
  ["a role in capitals", { role: "Filler" }, "unknownRole", '"filler"'],
  ["a role that is not one", { role: "customer" }, "unknownRole", "viewer"],
  ["an empty role", { role: "" }, "unknownRole", "author"],
  [
    "a profile's own role in capitals",
    { profile: { extends: "template-fill", role: "Filler" } },
    "unknownRole",
    '"filler"',
  ],
  [
    "a profile that misspells `extends`",
    { profile: { extend: "template-fill" } },
    "unknownProfile",
    '"extends"',
  ],
  [
    "a profile without `extends`",
    { profile: { title: "Cards" } },
    "unknownProfile",
    'extends: "full"',
  ],
  [
    "a profile whose `extends` is no name",
    { profile: { extends: 7 } },
    "unknownProfile",
    "extends",
  ],
  ["an empty profile name", { profile: "" }, "unknownProfile", "presets"],
  ["a profile that is a list", { profile: [] }, "unknownProfile", "presets"],
  ["a document without bytes", { document: {} }, "invalidConfig", "document"],
  [
    "a document as an address",
    { document: "card.paged" },
    "invalidConfig",
    "document",
  ],
  [
    "a document's bytes as text",
    { document: { bytes: "UEsDB" } },
    "invalidConfig",
    "document.bytes",
  ],
  ["values as a list", { values: ["Ada"] }, "invalidConfig", "values"],
  [
    "permissions as a list",
    { permissions: [] },
    "invalidConfig",
    "permissions",
  ],
  ["settings as text", { settings: "de" }, "invalidConfig", "settings"],
  [
    "a deadline of nothing",
    { hostTimeoutMs: 0 },
    "invalidConfig",
    "hostTimeoutMs",
  ],
  [
    "a deadline as text",
    { hostTimeoutMs: "30s" },
    "invalidConfig",
    "hostTimeoutMs",
  ],
  ["a language that is no text", { locale: 49 }, "invalidConfig", "locale"],
  [
    "a store by an unknown name",
    { storage: "session" },
    "invalidConfig",
    "storage",
  ],
  ["a job id that is a number", { jobId: 12 }, "invalidConfig", "jobId"],
];

describe("a wrong value is refused before anything mounts", () => {
  test.each([...REFUSED])("%s", async (_name, config, code, says) => {
    isolate();
    const element = document.createElement("div");
    const refused = (await createEditor(element, config as EditorConfig).catch(
      (e: unknown) => e,
    )) as EditorError;
    expect(isEditorError(refused)).toBe(true);
    expect(refused.code as string).toBe(code);
    expect(refused.message).toContain(says);
    expect(element.childElementCount).toBe(0);
    // The frame answers the same, instead of leaving its host waiting.
    expect(await throughTheFrame(config)).toMatchObject({
      type: "paged:failed",
      code,
      error: refused.message,
    });
  });

  test("a config that is no object is answered too", async () => {
    isolate();
    expect(await throughTheFrame("template-fill")).toMatchObject({
      type: "paged:failed",
      code: "invalidConfig",
    });
  });

  test("no element to mount into, or a preset where the options go", async () => {
    isolate();
    const missing = document.getElementById("not-there") as HTMLElement;
    expect(await createEditor(missing).catch((e: unknown) => e)).toMatchObject({
      code: "invalidConfig",
    });
    expect(
      await createEditor(
        document.createElement("div"),
        "template-fill" as unknown as EditorConfig,
      ).catch((e: unknown) => e),
    ).toMatchObject({ code: "invalidConfig" });
  });

  test("an action that is no function is refused, where the host can hand one over", async () => {
    isolate();
    const refused = (await createEditor(document.createElement("div"), {
      actions: { submit: "https://shop.example/basket" },
    } as unknown as EditorConfig).catch((e: unknown) => e)) as EditorError;
    expect(refused.code as string).toBe("invalidConfig");
    expect(refused.message).toContain("actions.submit");
  });

  test("a store with functions cannot cross to a frame: connectEditor says so at once", async () => {
    const frameWindow = { postMessage: (m: unknown) => structuredClone(m) };
    const iframe = document.createElement("iframe");
    Object.defineProperty(iframe, "contentWindow", { value: frameWindow });
    const refused = (await connectEditor(iframe, {
      origin: HOST,
      timeout: 50,
      storage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      } as never,
    }).catch((e: unknown) => e)) as EditorError;
    expect(isEditorError(refused)).toBe(true);
    expect(refused.code as string).toBe("invalidConfig");
    expect(refused.message).toContain("storage");
  });
});

describe("what a host may write is taken", () => {
  test("the services its origin offers; one the editor does not know is told", () => {
    const { config, diagnostics } = checkConfig({
      services: { assistant: true, model: true },
    });
    expect(config.services).toEqual({ assistant: true, model: true } as never);
    expect(diagnostics).toMatchObject([
      {
        code: "unknownOption",
        detail: { option: "services.model", suggestion: "models" },
      },
    ]);
  });

  test("null is absent, an ArrayBuffer is bytes, and no deadline is a long one", () => {
    const { config, diagnostics } = checkConfig({
      role: null,
      profile: null,
      locale: null,
      document: { bytes: new Uint8Array([1, 2]).buffer, name: "a.paged" },
      hostTimeoutMs: Infinity,
    });
    expect(diagnostics).toEqual([]);
    expect(config.role).toBeUndefined();
    expect(config.profile).toBeUndefined();
    expect(config.document?.bytes).toEqual(new Uint8Array([1, 2]));
    // setTimeout fires at once for more than 2^31 - 1 ms.
    expect(config.hostTimeoutMs).toBe(2 ** 31 - 1);
  });

  test("the language: `de_DE` is `de-DE`; the host's settings may name it", () => {
    expect(localeOf({ locale: "de_DE" })).toBe("de-DE");
    expect(localeOf({})).toBe("en");
    expect(
      localeOf({
        settings: { provided: { "paged.locale": { value: "de" } } },
      }),
    ).toBe("de");
    expect(
      localeOf({
        locale: "en",
        settings: { provided: { "paged.locale": { value: "de" } } },
      }),
    ).toBe("en");
  });
});

describe("a name the editor does not know is reported", () => {
  test("a design token of `setTheme`, with the closest one", async () => {
    expect(
      await unknownTokens(["--paged-primary", "--pagd-primary", "--shop-blue"]),
    ).toMatchObject([
      {
        code: "unknownOption",
        detail: {
          option: "setTheme.tokens.--pagd-primary",
          suggestion: "--paged-primary",
        },
      },
      { detail: { option: "setTheme.tokens.--shop-blue" } },
    ]);
  });

  test("a config's own: with the closest option", () => {
    const { diagnostics } = checkConfig({
      profil: "viewer",
      roll: "filler",
      actions: { sumbit: () => {} },
      settings: { provide: {} },
      somethingElse: 1,
    });
    expect(diagnostics).toMatchObject([
      {
        code: "unknownOption",
        scope: "host",
        detail: { option: "profil", suggestion: "profile" },
      },
      { detail: { option: "roll", suggestion: "role" } },
      { detail: { option: "somethingElse" } },
      { detail: { option: "actions.sumbit", suggestion: "submit" } },
      { detail: { option: "settings.provide", suggestion: "provided" } },
    ]);
    expect(diagnostics[0]!.message).toContain('Did you mean "profile"?');
    expect(diagnostics[2]!.message).not.toContain("Did you mean");
  });

  test("a profile's: keys and regions, with the closest", () => {
    const { problems } = hostProfile({
      extends: "template-fill",
      region: {},
      regions: { menuebar: null, header: { items: "none" } },
    });
    expect(problems.map((p) => p.path)).toEqual([
      "region",
      "regions.menuebar",
      "regions.header",
    ]);
    expect(problems[0]!.message).toContain('did you mean "regions"?');
    expect(problems[1]!.message).toContain('did you mean "menubar"?');
  });

  test("the ids a profile places, switches and asks for", async () => {
    const diagnostics = await unknownNames({
      extends: "full",
      panels: ["paged.layers", "paged.layer"],
      regions: {
        header: { items: ["paged.editor.undo", "paged.editor.undoo"] },
        menubar: { items: ["File", "Fille"] },
      },
      adjust: [
        { region: "tool-rail", op: "remove", match: "paged.tool.nothing" },
      ],
      features: {
        "command:paged.file.export*": false,
        "command:paged.fil.export*": false,
        "chrome:ruler": false,
      },
    });
    const names = diagnostics.map((d) => d.detail?.option);
    expect(names).toEqual([
      "profile.panels",
      "profile.regions.header",
      "profile.regions.menubar",
      "profile.adjust[0]",
      "profile.features",
      "profile.features",
    ]);
    const said = diagnostics.map((d) => d.message).join("\n");
    for (const name of [
      '"paged.layer"',
      '"paged.editor.undoo"',
      '"Fille"',
      '"command:paged.fil.export*"',
      'Did you mean "chrome:rulers"?',
      'Did you mean "paged.editor.undo"?',
    ])
      expect(said).toContain(name);
  });

  test("every preset names only what the editor knows", async () => {
    for (const [id, preset] of Object.entries(PRESETS))
      expect([id, await unknownNames(preset)]).toEqual([id, []]);
  });
});
