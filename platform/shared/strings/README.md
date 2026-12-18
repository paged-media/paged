# @paged-media/strings

Internal: the words the editor and the built-in modules show. Never published.

- A package defines its messages with their English text beside the code that
  shows them: `const M = defineMessages("templateForm", { empty: "…" })`, then
  `useStrings().t(M.empty)` in a component or `t(M.empty)` elsewhere.
- A locale catalogue (`locales/<locale>.json`, by key) overrides the English;
  a key it lacks falls back to the English. `{name}` parameters and one
  plural form (`{count, plural, one {# field} other {# fields}}`) are
  supported.
- The editor puts a catalogue in front of its components with
  `StringsProvider`, which also makes it the active catalogue for code that
  is not a component (two editors on one page share it). `loadLocale` takes
  the host's messages, the locales shipped here, or
  `<assetBase>/locales/<locale>.json`.
- A package registers its translation with `defineTranslations` (the
  catalogue is part of the package's code) or, when it is large and in the
  editor's first load, with `defineTranslationsLoader("de", load)`, where
  `load` is a dynamic `import()` of `../locales/de.json`: the file is a
  chunk of its own, loaded only when the language is asked for. `loadLocale`
  awaits every loader of the language before it answers, so each start of
  the editor (the page, `createEditor`) paints in the language from the
  first frame; a chunk that does not load leaves the English and says why.
  `shippedLocales()` lists the languages with a translation, loaded or not;
  `BUILT_IN_LOCALES` holds what is loaded. The built-in modules' catalogues
  travel with their own lazy chunks and stay `defineTranslations`.
- Tests read German synchronously: the test preload
  (`tooling/js/bun-test-setup.ts`) registers every on-demand catalogue at
  once, and `test/lazy-catalogues.test.ts` holds its list to the loaders.
- `englishSource()` lists every defined key with its English text: the source
  a translation starts from. The editor's tests check that a shipped locale
  covers the keys of the parts it translates and names no key the code does
  not define.

Plan tasks E4 and E10 in `docs/archive/editor/composable-editor-plan.md`.
