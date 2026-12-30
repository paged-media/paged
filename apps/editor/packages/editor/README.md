# @paged-media/editor

The paged editor, embeddable. `createEditor(element, config)` mounts the full editor, or one of
its presets (template filling, a form, a viewer, a solo tool), into an element of your page and resolves
to a handle you drive it by: load and save documents, fill a template's fields, export a PDF,
switch features, theme it, listen to its events. `@paged-media/editor/iframe` drives an editor
running in a frame instead.

```sh
npm i @paged-media/editor react react-dom
```

```ts
import { createEditor } from "@paged-media/editor";
import "@paged-media/editor/style.css";

const editor = await createEditor(document.getElementById("editor")!, {
  profile: {
    extends: "template-fill",
    regions: { "actions-bar": { items: ["paged.host.submit"] } },
  },
  document: { bytes: templateBytes, name: "card.paged" },
  values: { name: "Ada Lovelace" },
  actions: {
    // Called once the customer has reviewed the finished design.
    submit: async (request) => {
      const reference = await order(request?.idempotencyKey, {
        document: await editor.save(),
        values: await editor.getFieldValues(),
      });
      return {
        requestId: request?.requestId ?? "",
        accepted: true,
        reference,
      };
    },
  },
});
editor.on((event) => {
  if (event.type === "fieldChange") console.log(event.fields);
});
```

`submit` answers whether you took the order: `accepted: true` shows the customer your
`reference`, `accepted: false` your `reason`. An answer without `accepted` counts as none, and the
customer is offered to try again. The profile places the button (`paged.host.submit`) in a region.

| Import                                  | What it is                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------- |
| `@paged-media/editor`                   | `createEditor`, `mountEditor` and the types. The editor loads on the first call. |
| `@paged-media/editor/iframe`            | `connectEditor(iframe, config)`: the same handle, every method async. No React.  |
| `@paged-media/editor/presets`           | `PRESETS`, the preset profiles as data.                                          |
| `@paged-media/editor/style.css`         | The editor's stylesheet.                                                         |
| `@paged-media/editor/feature-ids.json`  | The ids a profile's `features` and `handle.features` take.                       |
| `@paged-media/editor/theme-tokens.json` | The design tokens `handle.setTheme({ tokens })` takes.                           |

## What the page needs

- **Cross-origin isolation.** The engine shares memory with its worker, so the page is served with
  `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`
  (or `require-corp`). There is no degraded mode: on a page that is not isolated, `createEditor`
  loads nothing and rejects with an `EditorError` of code `notCrossOriginIsolated`, whose message
  says what to do. A page that cannot serve the editor's files under those headers embeds it
  through `@paged-media/editor/iframe`: `connectEditor` drives the editor's `embed.html` on its
  own deployment, which sends its own headers. A frame is isolated only when its host page is, so
  that page still sends COOP `same-origin` and COEP `credentialless` (which asks nothing of its
  other resources), and the iframe allows `cross-origin-isolated` (`connectEditor` sets it).

  ```ts
  import { createEditor, isEditorError } from "@paged-media/editor";

  try {
    await createEditor(element, config);
  } catch (error) {
    if (isEditorError(error) && error.code === "notCrossOriginIsolated") {
      // serve the page with COOP and COEP, or use @paged-media/editor/iframe
    }
    throw error;
  }
  ```

- **React 19.3 or later** (a peer dependency): the editor renders with yours.
- **The engine**, `@paged-media/paged`, is a dependency at the same version; npm installs it.

## Options are checked

What decides a customer's rights is refused before anything mounts: an unknown preset
(`unknownProfile`), a profile object without `extends` (`unknownProfile`), an unknown role
(`unknownRole`: `"Filler"` is not `"filler"`), a value of the wrong kind (`invalidConfig`). The
promise rejects with an `EditorError` whose `code` you branch on and whose message names the
closest valid word. A document that does not open is `documentRejected`, and field values the
template refuses are `invalidValues`, with `problems`.

Everything else the editor does not know (an option, a region, a panel, a command, a service, a
design token) is left out and told as a diagnostic, with "Did you mean …": in the console, in
`editor.diagnose().diagnostics`, and as `{ type: "diagnostic" }` to every listener you add with
`editor.on`. In a frame, `connectEditor`'s `onDiagnostic` hears them as well, before the handle
resolves.

## Your page and the editor

- **Styles.** The editor's stylesheet reaches nothing outside the editor's element, and your rules
  for buttons, inputs, headings and lists stop at it. What still arrives is `!important`, and a
  rule more specific than the editor's own. The iframe separates the two completely. While an
  editor is on the page, the page's root takes no part in view transitions.
- **One editor per element.** Creating another one in the same element replaces the first, which
  rejects with `replaced` if it was still starting. React's StrictMode does this on purpose: ignore
  that code in your effect's `catch`, and call `dispose()` in its cleanup. Several editors stand
  beside each other in elements of their own.
- **Services.** The editor asks your origin for nothing you did not name.
  `services: { assistant: true }` switches the assistant on where your server proxies `/api/ai`,
  `services: { models: true }` a local image model host behind `/api/ml`.
- **Plugins.** The built-in modules ship with the package; a profile's `bundles` chooses among
  them. An embedding page cannot load plugins of its own yet.

## Bytes and who owns them

The editor never keeps or empties an array you pass it. `createEditor`'s `document` and
`handle.load` copy the bytes; `handle.save()`, `handle.exportPdf()` and the file your `save`
action receives are arrays of your own. Through `@paged-media/editor/iframe` the same holds
across the frame: the bridge copies what you pass and your `Uint8Array` keeps its length and
contents, so you can load the same bytes again. A host that hands over a large document and does
not read it again can ask for a move instead of a copy with
`connectEditor(iframe, { transferBuffers: true })`: an array that spans its whole buffer is then
empty (`byteLength` 0) after the call, as is every other view on that buffer. What the framed
editor answers is always moved to your page, never copied twice.

## Jobs, proofs and the basket

A shop's order is a job (editor ADR 1253). `handle.load({ bytes, jobId, values, product })`
returns a token, and every event and every reply of the frame bridge carries
`job: { jobId, revision }`: drop anything tagged with an older job or revision. Values the
template refuses reject with `invalidValues` and the problems, before the editor says ready.
`verify()` answers which job is active and whether it can be submitted now. Give the editor your
price with `setQuote(...)`; the customer's Add to basket sends your `submit` action
`{ jobId, requestId, proofId, quoteId, idempotencyKey, revision }`, once per request: a second
press returns the same request, and an unanswered one is looked up through your `submitStatus`
action, if you gave one, before it is sent again with the same key. Answer from `submit` itself,
or later with `acknowledge({ requestId, accepted, ... })`; the receipt shows only for the request
it names. Each of your actions has a deadline (`hostTimeoutMs`, 30 s) and fails with
`hostTimeout`.

```ts
await editor.load({ bytes: templateBytes, jobId: "cart-7/line-2" });
editor.setQuote({
  quoteId: "q-250",
  quantity: 250,
  unit: "cards",
  total: "€39.00", // shown as you write it
  currency: "EUR",
  terms: "Printed in 3 days. No returns.",
});
```

The review follows what you give. Without a `submit` action there is none: the form ends with Save
and Export. With `submit` and no quote it says Submit. With a quote it is the basket, with your
price and terms. A required field the customer emptied, or a value the template refuses, closes it
and says which field.

Setting the role `filler` or `viewer`, and loading a job, start the undo history there: a customer
cannot undo what you built before.

`diagnose()` reports how the integration is set up and what it got wrong: a malformed message, a
handler a profile names but you did not give, an unknown permission. A framed editor sends its
report as it becomes ready, and `handle.report()` keeps it (transport, the parent origin it hears,
isolation, engine, profile and role, storage and your actions).
`permissions: { export: false, open: false, place: false }` withholds those everywhere: menus,
shortcuts, search, the context menu, drops and the API. In `template-fill`, `form` and `viewer` you
bring the document, so `open` is withheld there unless you set it to `true`.

## Several documents

An editor holds one document unless its profile switches `workspace.multipleDocuments` on
(`{ extends: "full", features: { "chrome:workspace.multipleDocuments": true } }`; the `full`
preset has it). Then `handle.open({ bytes, name })` opens a document beside the others and answers
its `id`, `documents()` lists them in the order of their tabs (`id`, `name`, `active`,
`unsaved`), `activate(id)` shows one and `close(id)` closes one after the question its tab asks;
`close(id, { discard: true })` asks nothing. `save()`, `exportPdf()` and the field methods act on
the document on screen. A `documents` event says when one opened, closed, was shown or renamed;
`change`, `fieldChange` and the file your `save` action receives carry the document's id as
`document`. Your job keeps its own document: `load` replaces that one, and an edit in another
moves neither its proof nor its revision. With one document, `open` and `close` refuse with
`notPermitted`.

## Phones and tablets

The `template-fill` and `form` presets work on phones and tablets (editor ADR 294). Below 720 px
of the editor's own width, `template-fill` gives the canvas the screen and opens the field tapped
on it in a sheet underneath, and `form` puts the form first with its preview folded away. Their
controls are 44 px touch targets there and on any coarse pointer; one finger pans the page, two
pinch, and zoom buttons sit over the canvas. A picture field offers the phone's camera
(`capture`) beside its library. A profile turns this off with `compact: null`; the full editor and
the solo presets keep their desktop layout at every width. The page that hosts the editor needs a
`<meta name="viewport" content="width=device-width, initial-scale=1">`.

## Assets

The package's modules name their files (chunks, workers, wasm, fonts) relative to themselves, in
the form bundlers read (`new URL("./file", import.meta.url)`). A host that bundles it with Vite,
webpack 5 or Rollup with an `import.meta.url` asset plugin gets every file copied into its own
output, the engine's wasm from `@paged-media/paged` included. With Vite, keep the package out of
the dev-server's dependency pre-bundling, which does not follow those references:

```ts
// vite.config.ts
export default {
  optimizeDeps: { exclude: ["@paged-media/editor", "@paged-media/paged"] },
};
```

A host that serves files itself copies `node_modules/@paged-media/editor/dist/` and
`node_modules/@paged-media/paged/paged_canvas_wasm_bg.wasm` into one directory and passes its URL:
`createEditor(element, { assetBase: "/paged-editor/" })`. `engineWasm` names the engine's wasm
alone. Workers must be same-origin with the page. A language you have no file for there
(`<assetBase>locales/<locale>.json`) comes from the package, if it ships one (German).

The paged.data bundle's engine (with its query store) is not in the package: the editor loads it
from `https://modules.paged.media` when a profile activates paged.data, and its loader from the
package's `dist/bin/` (beside its chunk, or under `assetBase`).

The in-browser ML models (Settings ▸ Models, "In the editor") are not in the package either: the
embedded editor ships no model runtime, so segmentation, matting and the other in-browser
capabilities report unavailable. The local image model (Tier B, `paged-ml-host` on the user's
machine) works as in the app where you name it (`services: { models: true }`).

## Feature ids and deprecations

`@paged-media/editor/feature-ids.json` is the public list of the ids a profile's `features`,
`panels` and regions and `handle.features` name. An id leaves it only after a deprecation window
of at least two minor releases ([PM-0013](https://github.com/paged-media/paged/blob/main/docs/adr/PM-0013-editor-package.md),
amendment 2). The file's `deprecated` list names each old id, its replacement (or null), the
release that deprecated it and the first release without it. Until then the editor reads the old
id as its replacement (one without a replacement is ignored), warns once in the console and emits
`{ type: "idDeprecated", id, replacement, deprecatedIn, removeIn }` on `handle.on`. Each
release's notes on GitHub list the deprecated ids and the aliases that release removes.

```ts
editor.on((event) => {
  if (event.type === "idDeprecated")
    console.info(`${event.id} → ${event.replacement} before ${event.removeIn}`);
});
```

## Licence

`AGPL-3.0-only OR LicenseRef-PMEL`: see [LICENSE.md](./LICENSE.md). The default face, Inter, is
under the SIL Open Font License 1.1 (`dist/fonts/OFL-inter.txt`). Decision record:
[PM-0013](https://github.com/paged-media/paged/blob/main/docs/adr/PM-0013-editor-package.md).
