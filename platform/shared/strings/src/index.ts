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

// The words the editor and the built-in modules show (plan E4, E10).
//
// Each package defines its English messages beside the code that shows
// them (`defineMessages`), so the English source is where the code is and
// a key cannot drift from its text. A locale catalogue (JSON, by key)
// overrides the English; a key it lacks falls back to the English, never
// to the key. A message takes `{name}` parameters and one plural form,
// `{count, plural, one {# field} other {# fields}}`.
//
// Components read the catalogue through `useStrings()`. Code that is not a
// component (a refusal turned into a sentence) reads the active catalogue,
// which the editor sets when it mounts: two editors on one page share it.

import {
  createContext,
  createElement,
  useContext,
  type ReactNode,
} from "react";

export type Params = Readonly<Record<string, string | number>>;

/** A locale's messages, by key. */
export type Catalogue = Readonly<Record<string, string>>;

/** Translations packages register beside their English (`defineTranslations`),
 *  by language: the catalogues loaded so far. */
const shipped = new Map<string, Record<string, string>>();

/**
 * A package's translation of its messages into `locale`, registered when the
 * package loads, as its English is (`defineMessages`): each package keeps its
 * own locale files beside its code, and the editor's catalogue for a
 * language is all of them together.
 */
export function defineTranslations(locale: string, catalogue: Catalogue): void {
  const into = shipped.get(locale) ?? {};
  for (const [key, text] of Object.entries(catalogue)) {
    const known = into[key];
    if (known !== undefined && known !== text)
      throw new Error(
        `strings: ${locale} ${key} is translated twice differently`,
      );
    into[key] = text;
  }
  shipped.set(locale, into);
}

/** A translation that loads when its language is asked for: a dynamic
 *  `import()` of the package's locale file, so the file is a chunk of its
 *  own and an English interface never fetches it. */
export type TranslationsLoader = () => Promise<
  Catalogue | { readonly default: Catalogue }
>;

/** The loaders packages register (`defineTranslationsLoader`), by
 *  language, each with its load once it has started. */
const loaders = new Map<
  string,
  Map<TranslationsLoader, Promise<void> | null>
>();

/** The languages `loadLocale` was asked for: a loader registered later (a
 *  package that loads after the editor started) starts at once. */
const requested = new Set<string>();

/**
 * A package's translation into `locale`, loaded on demand: registered when
 * the package loads, as `defineTranslations` is, but read only when the
 * editor's language resolves to `locale` (`loadLocale`, which awaits every
 * loader of the language before it answers). The editor's own catalogues
 * are large and its first load carries none of them:
 * `defineTranslationsLoader("de", () => import("../locales/de.json", { with: { type: "json" } }))`.
 */
export function defineTranslationsLoader(
  locale: string,
  load: TranslationsLoader,
): void {
  const of = loaders.get(locale) ?? new Map();
  if (of.has(load)) return;
  of.set(load, null);
  loaders.set(locale, of);
  if (requested.has(locale)) void run(locale, load).catch(() => {});
}

/** Runs one loader once and registers what it answers; a load that failed
 *  is tried again the next time. */
function run(locale: string, load: TranslationsLoader): Promise<void> {
  const of = loaders.get(locale)!;
  const started = of.get(load);
  if (started) return started;
  const loading = load().then(
    (module) => {
      const catalogue = (
        "default" in module && typeof module.default === "object"
          ? module.default
          : module
      ) as Catalogue;
      defineTranslations(locale, catalogue);
    },
    (err: unknown) => {
      of.set(load, null);
      throw err;
    },
  );
  of.set(load, loading);
  return loading;
}

/**
 * Loads every translation registered for `locale` (`defineTranslationsLoader`)
 * that has not loaded yet. Answers null when all of them are in, else why
 * one is not; what did load stays registered.
 */
export async function loadTranslations(locale: string): Promise<string | null> {
  requested.add(locale);
  const pending = [...(loaders.get(locale)?.keys() ?? [])];
  const results = await Promise.allSettled(
    pending.map((load) => run(locale, load)),
  );
  const failed = results.find(
    (r): r is PromiseRejectedResult => r.status === "rejected",
  );
  return failed
    ? ((failed.reason as Error | undefined)?.message ?? String(failed.reason))
    : null;
}

/** The languages the editor ships a translation for, loaded or not
 *  (English is the source and is not listed). */
export function shippedLocales(): string[] {
  return [...new Set([...shipped.keys(), ...loaders.keys()])];
}

/** The language `locale` is shipped under (`de-AT` reads `de`'s), or null. */
function shippedAs(locale: string): string | null {
  const base = locale.split("-")[0]!;
  for (const tag of [locale, base])
    if (shipped.has(tag) || loaders.has(tag)) return tag;
  return null;
}

// This package's own German (the words of the shared primitives).
defineTranslationsLoader(
  "de",
  () => import("../locales/de.json", { with: { type: "json" } }),
);

/** The catalogues loaded so far, by language: every package's translations
 *  registered (`defineTranslations`) or loaded (`loadLocale`) up to now.
 *  The languages the editor ships, loaded or not: `shippedLocales()`. */
export const BUILT_IN_LOCALES: Readonly<Record<string, Catalogue>> = new Proxy(
  {},
  {
    get: (_t, locale: string) => shipped.get(locale),
    has: (_t, locale: string) => shipped.has(locale),
    ownKeys: () => [...shipped.keys()],
    getOwnPropertyDescriptor: (_t, locale: string) =>
      shipped.has(locale)
        ? { enumerable: true, configurable: true, value: shipped.get(locale) }
        : undefined,
  },
);

/** The English source of every defined message, by key. */
const english = new Map<string, string>();

/**
 * Defines a package's messages under `namespace`, with their English text.
 * Answers the keys, so a call site names a key the compiler checks:
 * `const M = defineMessages("form", { empty: "No fields." })` then
 * `t(M.empty)`.
 */
export function defineMessages<K extends string>(
  namespace: string,
  messages: Readonly<Record<K, string>>,
): Readonly<Record<K, string>> {
  const keys = {} as Record<K, string>;
  for (const [name, text] of Object.entries(messages) as [K, string][]) {
    const key = `${namespace}.${name}`;
    const known = english.get(key);
    if (known !== undefined && known !== text)
      throw new Error(`strings: ${key} is defined twice with different text`);
    english.set(key, text);
    keys[name] = key;
  }
  return keys;
}

/** Every defined key with its English text (the extraction source). */
export function englishSource(): Catalogue {
  return Object.fromEntries(
    [...english].sort(([a], [b]) => a.localeCompare(b)),
  );
}

export interface Strings {
  readonly locale: string;
  /** The message for `key` in this locale, else its English text. */
  t(key: string, params?: Params): string;
}

/** `{count, plural, one {…} other {…}}`, then `{name}` parameters. A
 *  form may hold parameters of its own (`one {Delete page {range}}`). */
export function format(
  text: string,
  params: Params | undefined,
  locale: string,
): string {
  if (!params) return text;
  const plural =
    /\{(\w+),\s*plural,\s*((?:\s*(?:=\d+|zero|one|two|few|many|other)\s*\{(?:[^{}]|\{\w+\})*\})+)\s*\}/g;
  let out = text.replace(plural, (_all, name: string, forms: string) => {
    const n = Number(params[name]);
    const cases = new Map<string, string>();
    for (const m of forms.matchAll(
      /(=\d+|zero|one|two|few|many|other)\s*\{((?:[^{}]|\{\w+\})*)\}/g,
    ))
      cases.set(m[1]!, m[2]!);
    const chosen =
      cases.get(`=${n}`) ??
      cases.get(new Intl.PluralRules(locale).select(n)) ??
      cases.get("other") ??
      "";
    return chosen.replace(/#/g, new Intl.NumberFormat(locale).format(n));
  });
  out = out.replace(/\{(\w+)\}/g, (all, name: string) =>
    name in params ? String(params[name]) : all,
  );
  return out;
}

/** The strings of `locale`: its catalogue over the English source. */
export function createStrings(
  locale = "en",
  catalogue: Catalogue = {},
): Strings {
  return {
    locale,
    t(key, params) {
      const text = catalogue[key] ?? english.get(key) ?? key;
      return format(text, params, locale);
    },
  };
}

let active: Strings = createStrings();

/** The catalogue code outside a component reads; the editor sets it. */
export function activeStrings(): Strings {
  return active;
}

export function setActiveStrings(strings: Strings): void {
  active = strings;
}

/** `t` against the active catalogue. */
export function t(key: string, params?: Params): string {
  return active.t(key, params);
}

const numberFormats = new Map<string, Intl.NumberFormat>();

function numberText(
  n: number,
  min: number,
  max: number,
  locale: string,
): string {
  const key = `${locale}|${min}|${max}`;
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, {
      minimumFractionDigits: min,
      maximumFractionDigits: max,
      useGrouping: false,
    });
    numberFormats.set(key, format);
  }
  // Never "-0".
  const text = format.format(n);
  return /[1-9]/.test(text) ? text : format.format(0);
}

/** `n` with exactly `digits` decimals, as the editor's language writes it
 *  ("3.50", in German "3,50"): what `toFixed` is for a file or a key, this
 *  is for a person. No grouping, as the numeric fields. */
export function formatFixed(
  n: number,
  digits: number,
  locale: string = active.locale,
): string {
  return numberText(n, digits, digits, locale);
}

/** `n` with at most `digits` decimals ("3.5", in German "3,5"). */
export function formatUpTo(
  n: number,
  digits: number,
  locale: string = active.locale,
): string {
  return numberText(n, 0, digits, locale);
}

const StringsContext = createContext<Strings | null>(null);

/** Puts `strings` in front of the components below it, and makes it the
 *  active catalogue for code that is not a component. */
export function StringsProvider({
  strings,
  children,
}: {
  strings: Strings;
  children?: ReactNode;
}) {
  setActiveStrings(strings);
  return createElement(StringsContext.Provider, { value: strings }, children);
}

/** The strings of the editor this component is in (the active ones
 *  outside a provider). */
export function useStrings(): Strings {
  return useContext(StringsContext) ?? active;
}

/**
 * A locale's catalogue: `messages` when the host hands them over, else the
 * one the editor ships (every package's translation of the language, those
 * registered with a loader awaited first: `loadTranslations`), else
 * `<assetBase>/locales/<locale>.json` (an `assetBase` is asked first, and
 * the shipped one is used where it has no file for the language).
 * English needs none. A catalogue that cannot be loaded or fetched leaves
 * the English in place and says why. Every way the editor starts asks this
 * before its first paint, so a German start shows no English first.
 */
export async function loadLocale(
  locale: string,
  options: {
    messages?: Catalogue;
    assetBase?: string;
    fetch?: typeof fetch;
  } = {},
): Promise<{ strings: Strings; problem: string | null }> {
  if (options.messages)
    return { strings: createStrings(locale, options.messages), problem: null };
  if (locale === "en" || locale.startsWith("en-"))
    return { strings: createStrings(locale), problem: null };
  const tag = shippedAs(locale);
  const own = async (): Promise<{
    strings: Strings;
    problem: string | null;
  } | null> => {
    if (!tag) return null;
    const failed = await loadTranslations(tag);
    if (failed)
      return {
        strings: createStrings(locale),
        problem: `the ${tag} catalogue did not load (${failed}); the English stays`,
      };
    // The language's own table, which a package that loads later still
    // joins (`defineTranslations` adds to it in place).
    if (!shipped.has(tag)) shipped.set(tag, {});
    return { strings: createStrings(locale, shipped.get(tag)), problem: null };
  };
  if (options.assetBase === undefined) {
    const strings = await own();
    if (strings) return strings;
  }
  const base = (options.assetBase ?? "").replace(/\/$/, "");
  const url = `${base}/locales/${locale}.json`;
  try {
    const res = await (options.fetch ?? fetch)(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return {
      strings: createStrings(locale, (await res.json()) as Catalogue),
      problem: null,
    };
  } catch (err) {
    // The host serves the editor's files and has none for this language:
    // the shipped one is as good as it would be without an `assetBase`.
    const strings = options.assetBase === undefined ? null : await own();
    if (strings) return strings;
    return {
      strings: createStrings(locale),
      problem: `no ${locale} catalogue at ${url} (${(err as Error).message}); the English stays`,
    };
  }
}
