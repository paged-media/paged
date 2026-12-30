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

import { describe, expect, test } from "bun:test";
import { render } from "@testing-library/react";
import { createElement } from "react";

import {
  StringsProvider,
  activeStrings,
  createStrings,
  defineMessages,
  defineTranslations,
  defineTranslationsLoader,
  englishSource,
  format,
  loadLocale,
  shippedLocales,
  t,
  useStrings,
} from "../src/index";

const M = defineMessages("test", {
  hello: "Hello, {name}.",
  fields: "{count, plural, one {# field} other {# fields}} to fill in",
  only: "Only in English",
});

describe("strings", () => {
  test("a key answers its English text, a locale overrides it, a missing key falls back", () => {
    expect(createStrings().t(M.hello, { name: "Ada" })).toBe("Hello, Ada.");
    const de = createStrings("de", { [M.hello]: "Hallo, {name}." });
    expect(de.t(M.hello, { name: "Ada" })).toBe("Hallo, Ada.");
    expect(de.t(M.only)).toBe("Only in English");
    expect(englishSource()[M.only]).toBe("Only in English");
  });

  test("plurals follow the locale's rules and print the number", () => {
    expect(
      format(
        "{count, plural, one {# field} other {# fields}}",
        { count: 1 },
        "en",
      ),
    ).toBe("1 field");
    expect(createStrings().t(M.fields, { count: 3 })).toBe(
      "3 fields to fill in",
    );
    expect(format("{n, plural, =0 {none} other {#}}", { n: 0 }, "en")).toBe(
      "none",
    );
    expect(format("{n, plural, other {# Felder}}", { n: 1200 }, "de")).toBe(
      "1.200 Felder",
    );
    // A form with parameters of its own.
    expect(
      format(
        "{count, plural, one {Delete page {range}?} other {Delete pages {range}?}}",
        { count: 2, range: "6–7" },
        "en",
      ),
    ).toBe("Delete pages 6–7?");
  });

  test("the same key defined with other text is a mistake", () => {
    expect(() => defineMessages("test", { hello: "Hi" })).toThrow(
      /defined twice/,
    );
  });

  test("the provider sets what components and plain code read", () => {
    const de = createStrings("de", { [M.hello]: "Hallo, {name}." });
    function Greeting() {
      return createElement(
        "span",
        null,
        useStrings().t(M.hello, { name: "Ada" }),
      );
    }
    const view = render(
      createElement(StringsProvider, { strings: de }, createElement(Greeting)),
    );
    expect(view.container.textContent).toBe("Hallo, Ada.");
    expect(activeStrings().locale).toBe("de");
    expect(t(M.hello, { name: "Bo" })).toBe("Hallo, Bo.");
    view.unmount();
  });

  test("a locale loads from the host's messages or from the asset base, else the English stays", async () => {
    const given = await loadLocale("de", { messages: { [M.only]: "Nur" } });
    expect(given.strings.t(M.only)).toBe("Nur");
    const fetched = await loadLocale("de", {
      assetBase: "https://cdn.example/editor/",
      fetch: (async (url: string) =>
        url === "https://cdn.example/editor/locales/de.json"
          ? new Response(JSON.stringify({ [M.only]: "Geladen" }))
          : new Response("", { status: 404 })) as unknown as typeof fetch,
    });
    expect(fetched.strings.t(M.only)).toBe("Geladen");
    // A host that serves the editor's files and has none for the language:
    // the shipped German, as without an `assetBase`.
    const none = (async () =>
      new Response("", { status: 404 })) as unknown as typeof fetch;
    const shipped = await loadLocale("de", { assetBase: "/pe/", fetch: none });
    expect(shipped.problem).toBeNull();
    expect(shipped.strings.t(M.only)).toBe(
      (await loadLocale("de")).strings.t(M.only),
    );
    const own = defineMessages("test-own", { hi: "Hi" });
    defineTranslations("de", { [own.hi]: "Servus" });
    expect(shipped.strings.t(own.hi)).toBe("Servus");
    const missing = await loadLocale("fr", {
      fetch: (async () =>
        new Response("", { status: 404 })) as unknown as typeof fetch,
    });
    expect(missing.problem).toMatch(/no fr catalogue/);
    expect(missing.strings.t(M.only)).toBe("Only in English");
  });
});

describe("translations a package registers", () => {
  test("join the shipped catalogue of their language", async () => {
    const N = defineMessages("test2", { hi: "Hi" });
    defineTranslations("de", { [N.hi]: "Servus" });
    expect((await loadLocale("de")).strings.t(N.hi)).toBe("Servus");
    expect(() => defineTranslations("de", { [N.hi]: "Hallo" })).toThrow(
      /translated twice/,
    );
  });
});

describe("translations a package loads on demand", () => {
  test("load only when their language is asked for, and all of them before loadLocale answers", async () => {
    const N = defineMessages("test3", { a: "Apple", b: "Pear" });
    const calls: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    defineTranslationsLoader("xa", async () => {
      calls.push("a");
      return { default: { [N.a]: "Ápple" } };
    });
    defineTranslationsLoader("xa", async () => {
      calls.push("b");
      await held;
      return { [N.b]: "Péar" };
    });
    // Registered, not loaded: the language is shipped, English is untouched.
    expect(calls).toEqual([]);
    expect(shippedLocales()).toContain("xa");
    expect((await loadLocale("en")).strings.t(N.a)).toBe("Apple");
    expect(calls).toEqual([]);
    // A regional tag reads its language's catalogue; the answer waits for
    // the slow loader too.
    let answered = false;
    const loading = loadLocale("xa-AT").then((r) => {
      answered = true;
      return r;
    });
    await new Promise((r) => setTimeout(r, 5));
    expect(calls).toEqual(["a", "b"]);
    expect(answered).toBe(false);
    release();
    const { strings, problem } = await loading;
    expect(problem).toBeNull();
    expect(strings.locale).toBe("xa-AT");
    expect(strings.t(N.a)).toBe("Ápple");
    expect(strings.t(N.b)).toBe("Péar");
    // Each loader runs once.
    await loadLocale("xa");
    expect(calls).toEqual(["a", "b"]);
  });

  test("a package that loads after its language was asked for loads its translation at once", async () => {
    const N = defineMessages("test4", { late: "Late" });
    const { strings } = await loadLocale("xb", {
      fetch: (async () =>
        new Response("", { status: 404 })) as unknown as typeof fetch,
    });
    // Nothing shipped for xb yet: the English stays.
    expect(strings.t(N.late)).toBe("Late");
    defineTranslationsLoader("xb", async () => ({ [N.late]: "Spät" }));
    const after = await loadLocale("xb");
    expect(after.strings.t(N.late)).toBe("Spät");
    // A loader registered once the language is running starts by itself
    // and joins the running catalogue in place.
    const N2 = defineMessages("test4b", { later: "Later" });
    defineTranslationsLoader("xb", async () => ({ [N2.later]: "Später" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(after.strings.t(N2.later)).toBe("Später");
  });

  test("a loader that fails leaves the English and says why, and is tried again", async () => {
    const N = defineMessages("test5", { word: "Word" });
    let fail = true;
    defineTranslationsLoader("xc", async () => ({ [N.word]: "Wort" }));
    defineTranslationsLoader("xc", async () => {
      if (fail) throw new Error("chunk xc-1234.js failed to load");
      return {};
    });
    const failed = await loadLocale("xc");
    expect(failed.strings.t(N.word)).toBe("Word");
    expect(failed.problem).toBe(
      "the xc catalogue did not load (chunk xc-1234.js failed to load); the English stays",
    );
    fail = false;
    const again = await loadLocale("xc");
    expect(again.problem).toBeNull();
    expect(again.strings.t(N.word)).toBe("Wort");
  });
});
