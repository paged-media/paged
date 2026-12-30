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

// A shop's page around the editor. The query says which one: `styles`
// (`shop`, `reset`), `size=small`, `preset`, `price`, `assetBase`, `locale`.

import { createEditor, isEditorError } from "@paged-media/editor";
import "@paged-media/editor/style.css";
import { businessCard, valuesOf } from "@demo/templates";

const q = new URLSearchParams(location.search);
const preset = q.get("preset") ?? "template-fill";

/** What a shop says of its elements by name, and of the box around ours. */
const STYLES = {
  shop: `
    body { font: 17px/1.7 Georgia, serif; color: #432; text-align: center; letter-spacing: 1px }
    button { background: #0a7; color: #fff; border: 0; border-radius: 99px; padding: 12px 24px; text-transform: uppercase; box-shadow: 0 2px 6px #0006 }
    input, select, textarea { width: 100%; padding: 14px; border: 2px solid #0a7; font-size: 18px }
    label { display: block; font-weight: 700; margin-bottom: 10px }
    h1, h2, h3 { font-size: 38px; color: #a30 }
    header, section, nav, aside, footer { padding: 40px; background: #fec }
    ul li { list-style: square; margin: 1em }
    button::before { content: "» " }
    svg { width: 48px; height: 48px; fill: currentColor }
    svg path { stroke: #0a7 }
    canvas, img { max-width: 60%; border: 3px solid #0a7 }`,
  reset: `
    *, *::before, *::after { margin: 0; padding: 0; box-sizing: content-box }
    button { background: none; border: 0; font: inherit; color: inherit }
    ul { list-style: none }`,
};
const styles = STYLES[q.get("styles")];
if (styles) {
  const sheet = document.createElement("style");
  sheet.textContent = styles;
  document.head.append(sheet);
}

const stage = document.getElementById("stage");
if (q.get("size") === "small")
  stage.style.cssText = "width:600px;height:420px;margin:0 auto 1200px";

const host = { requests: [], events: [], editor: null, error: null };
globalThis.host = host;

host.create = (element) =>
  createEditor(element, {
    profile:
      preset === "template-fill"
        ? {
            extends: preset,
            regions: {
              "actions-bar": {
                items: [
                  "paged.host.close",
                  { kind: "spacer" },
                  "paged.host.submit",
                ],
              },
            },
          }
        : preset,
    ...(q.has("assetBase") ? { assetBase: q.get("assetBase") } : {}),
    ...(q.has("locale") ? { locale: q.get("locale") } : {}),
    actions: {
      submit: async (request) => {
        const fields = valuesOf(await host.editor.fields());
        host.requests.push({ request, fields });
        return {
          requestId: request.requestId,
          accepted: true,
          reference: "FW-0412",
        };
      },
      close: () => {},
    },
  });

try {
  host.editor = await host.create(stage);
  host.editor.on((e) => host.events.push(e));
  await businessCard(host.editor);
  if (preset === "template-fill") await host.editor.setRole("filler");
  if (q.has("price"))
    host.editor.setQuote({
      quoteId: "q-250",
      quantity: 250,
      unit: "cards",
      total: "€39.00",
      currency: "EUR",
      terms: "Printed in 3 days.",
    });
} catch (error) {
  host.error = {
    code: isEditorError(error) ? error.code : null,
    message: String(error?.message ?? error),
  };
}
document.body.dataset.ready = host.error ? "error" : "yes";
