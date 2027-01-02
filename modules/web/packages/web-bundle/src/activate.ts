/*
 * This file is part of paged (https://paged.media).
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

// The paged.web bundle entry: the object model (ADR 323), the seven commands (insert, render frame,
// render flow, thread / unthread / thread-named, bake), the "Web frame"
// source panel, the webFrame object type + edit context (double-click
// opens the panel), the .html importer and the menu. Rendering is the
// Blitz engine wasm (engine-loader.ts) submitting C-1 scene layers;
// persistence is the document label + container parts (source-part.ts).

import type { BundleHandle, BundleHost } from "@paged-media/plugin-api";
import { defineMessages, defineTranslations, t } from "@paged-media/strings";
import { contributeMenu } from "./menu";
import {
  contributeEditContext,
  contributeObjectType,
  contributePanel,
  contributeSchemaPanel,
} from "@paged-media/plugin-sdk";

import manifest from "../manifest.json";
import de from "../locales/de.json" with { type: "json" };

import { startAutoRender } from "./auto-render";
import { startDocumentFaces } from "./document-faces";
import { releaseSceneFaces } from "./engine-inputs";
import { releaseOverlayLayers } from "./overlay-channel";
import { startPartsCollector } from "./parts-gc";
import { bakeSelectedWebFrame } from "./bake-to-document";
import { insertWebFrame } from "./insert";
import { renderSelectedWebFrame } from "./render-command";
import {
  renderSelectedWebFlow,
  threadSelectedIntoFlow,
  threadSelectedIntoNamedFlow,
  unthreadSelectedFromFlow,
} from "./render-flow-command";
import { makeWebFrameEditContext, webFrameObjectType } from "./edit-context";
import { sourceFromHtmlFile } from "../../web-model/src";
import {
  contributeDocumentCommands,
  contributeWebApplication,
} from "./document/application";
import { createWebDocument } from "./document/web-document";
import { contributeWebKind, type WebEditor } from "./document/web-kind";
import { loadWebEngine } from "./engine-loader";
import { createInFrameEditSession } from "./in-frame-edit";
import { createDraftSession } from "./panels/draft-store";
import { sourceRequests } from "./panels/source-requests";
import { SOURCE_TABS } from "./panels/source-tabs";
import {
  makeWebSourcePanel,
  SOURCE_PANEL_ID,
  SOURCE_TEXT,
} from "./panels/web-source-panel";
import { contributeObjectModel } from "./object-model";
import { contributeFrameBar } from "./bar/frame-bar";
import { frameBarModel } from "./bar/frame-bar-model";
import {
  PROPERTIES_PANEL_ID,
  webPropertiesPanel,
  publishPropertyLists,
} from "./panels/properties-panel";

// The bundle's German, beside its English (`defineMessages` in each module).
defineTranslations("de", de);

/** The palette category of this bundle's commands, for the shell's
 *  `categoryLabel`: the category is an identity and stays English. */
defineMessages("commandCategory", { Web: "Web" });

const PANEL_ID = SOURCE_PANEL_ID;

/** The titles of the commands and the importer this entry registers. */
const M = defineMessages("web.commands", {
  insertWebFrame: "Insert web frame",
  renderWebFrame: "Render web frame to canvas",
  renderWebFlow: "Render web flow across frames",
  threadWebFlow: "Thread web flow into frames",
  unthreadWebFlow: "Unthread web flow from frames",
  threadWebFlowNamed: "Thread web flow into the named flow",
  bakeWebFrame: "Bake web frame to document",
  openWebSource: "Open web source",
  htmlFile: "HTML file",
});

export function activate(host: BundleHost): BundleHandle {
  // The application of web documents (ADR 422), and the editor of web frames
  // on a page everywhere else.
  const editor: WebEditor = {
    document: createWebDocument(host, { engine: () => loadWebEngine(host) }),
    file: { name: "" },
    engine: () => loadWebEngine(host),
  };
  if (contributeWebKind(host, editor).active) {
    const application = contributeWebApplication(host, editor, PANEL_ID);
    return serveDocuments(host, {
      openSource: ({ tab }) => application.openSource(tab),
      dispose: () => editor.document.dispose(),
    });
  }
  editor.document.dispose();
  // The panel's drafts and their undo history, shared with the edit context
  // so the host's Cmd+Z reaches source edits (ADR 012).
  const drafts = createDraftSession();
  // The tab (and a draft review) the Properties panel asks the source
  // panel for (Direct Layout 27.02).
  const requests = sourceRequests();
  contributePanel(host, {
    id: PANEL_ID,
    title: t(SOURCE_TEXT.title),
    icon: "panel-script-editor",
    component: makeWebSourcePanel(host, drafts, requests),
    defaultDock: "right",
  });
  host.contribute.command({
    id: "media.paged.web.command.insertWebFrame",
    title: t(M.insertWebFrame),
    category: "Web",
    handler: async () => {
      await insertWebFrame(host, PANEL_ID);
    },
  });
  // W-01 — "Render to frame": the bake-path affordance. Loads the
  // Blitz/WASM engine (manifest capabilities.wasm ∋ blitz), renders the
  // selected web frame's source, and submits the real C-1 SceneLayer to
  // the rail (ADR-011 Option B) so core composes it inside the frame.
  // When the engine can't load (no artifact built / a realm that can't
  // fetch the sibling asset), it falls back to the honest "engine not
  // loaded" diagnostic + the sandboxed source-lane preview — never a fake
  // render.
  host.contribute.command({
    id: "media.paged.web.command.renderWebFrame",
    title: t(M.renderWebFrame),
    category: "Web",
    handler: () => renderSelectedWebFrame(host),
  });
  // ADR-020 rung 2 — "Render web flow": thread ONE web source across the
  // SELECTED chain of frames (source first, recipients after, in selection
  // order), submitting one C-1 SceneLayer per frame. Same engine gate + the
  // same honest not-loaded fallback as "Render to frame".
  host.contribute.command({
    id: "media.paged.web.command.renderWebFlow",
    title: t(M.renderWebFlow),
    category: "Web",
    handler: () => renderSelectedWebFlow(host),
  });
  // ADR-020 rung 2 — "Thread web flow into frames": append the selected
  // target frames to the source web frame's PERSISTED region chain (rides
  // the source envelope, so the flow survives reopen).
  host.contribute.command({
    id: "media.paged.web.command.threadWebFlow",
    title: t(M.threadWebFlow),
    category: "Web",
    handler: () => threadSelectedIntoFlow(host),
  });
  host.contribute.command({
    id: "media.paged.web.command.unthreadWebFlow",
    title: t(M.unthreadWebFlow),
    category: "Web",
    handler: () => unthreadSelectedFromFlow(host),
  });
  // CSS multi-flow: route the selected targets into the source's SECONDARY
  // named flow (the second `flow-into`) — the common article + sidebar case,
  // picker-free (the host exposes no quick-pick).
  host.contribute.command({
    id: "media.paged.web.command.threadWebFlowNamed",
    title: t(M.threadWebFlowNamed),
    category: "Web",
    handler: () => threadSelectedIntoNamedFlow(host),
  });
  // Phase C — "Bake web frame to document": FLATTEN the selected web frame's
  // render into NATIVE Paged content (swatches + rectangles + text frames), so
  // it exports to IDML/PDF and a foreign open sees real content with no plugin
  // engine. Engine-gated + honest: unsupported item kinds are reported, never
  // faked; the not-loaded path bakes nothing and says so.
  host.contribute.command({
    id: "media.paged.web.command.bakeWebFrame",
    title: t(M.bakeWebFrame),
    category: "Web",
    handler: () => bakeSelectedWebFrame(host),
  });
  // Open Web source, at a tab (payload `{ tab }`: code, inputs, layout or
  // check), reviewing the selected frame's draft with `{ review: true }`.
  const openSource = (payload: unknown): void => {
    const p = (payload ?? {}) as { tab?: unknown; review?: unknown };
    const tab = SOURCE_TABS.find((x) => x === p.tab) ?? "code";
    requests.request(tab, p.review === true);
    try {
      host.shell.openPanel(PANEL_ID);
    } catch {
      // a headless host has no panels; the request waits for one
    }
  };
  host.contribute.command({
    id: "media.paged.web.command.openWebSource",
    title: t(M.openWebSource),
    category: "Web",
    handler: (_paged, payload) => openSource(payload),
  });
  contributeDocumentCommands(host);
  // W3.2 — register the webFrame OBJECT TYPE + its source EDIT CONTEXT
  // (closes W-03): a webFrame is a rectangle with attached source
  // metadata; double-clicking one now enters the source context (and
  // raises the source panel) instead of descending into a group.
  contributeObjectType(host, webFrameObjectType);
  // In-frame text editing: a click on the rendered text of the entered frame
  // edits that text node in place (in-frame-edit.ts).
  const inFrame = createInFrameEditSession(host, drafts);
  // Direct Layout 09.69 — the frame's bar follows the context it is in.
  const bar = frameBarModel(host, drafts.drafts, PANEL_ID);
  contributeEditContext(
    host,
    bar.track(makeWebFrameEditContext(PANEL_ID, drafts, inFrame, host)),
  );
  // Typed text is on its way into the document when the frame is left: a
  // save and a document switch wait for it.
  const typed = host.document.onWillSave(() => inFrame.settled());
  const frameBarHandle = contributeFrameBar(host, bar);
  // `.html` FILE intake (editor-ui-coverage S): File▸Open + drag-drop of
  // an .html file inserts a web frame with that file as its source —
  // <style> blocks land in the css lane, sanitize runs ON INGEST (§6.1:
  // page JavaScript never executes; removals are logged, never silent).
  host.contribute.importer({
    id: "media.paged.web.importer.html",
    title: t(M.htmlFile),
    extensions: [".html", ".htm"],
    mimeTypes: ["text/html"],
    import: async ({ name, bytes }) => {
      const text = new TextDecoder().decode(bytes);
      const { source, removed } = sourceFromHtmlFile(text);
      if (removed.length > 0) {
        host.log.warn(
          `import ${name}: sanitized on ingest (removed: ${removed.join(", ")})`,
        );
      }
      await insertWebFrame(host, PANEL_ID, source);
    },
  });
  // ADR 323 — the object properties as host-rendered PropertyFields (a
  // schema panel of property rows; needs the object model + bindings).
  const propertiesPanel = webPropertiesPanel();
  contributeSchemaPanel(host, {
    id: PROPERTIES_PANEL_ID,
    title: propertiesPanel.title,
    icon: propertiesPanel.icon,
    defaultDock: "right",
    schema: propertiesPanel,
  });
  const propertyLists = publishPropertyLists(host, drafts.drafts);
  // F1 — the menu bar. Before plugin-api 0.2.33 there was no menu door,
  // so every command in this bundle lived behind Cmd+K and nowhere else.
  const menuSub = contributeMenu(host);
  return serveDocuments(host, {
    openSource,
    dispose() {
      frameBarHandle.dispose();
      typed.dispose();
      propertyLists.dispose();
      menuSub.dispose();
    },
  });
}

/** What the bundle does for the web frames of any document, whatever shows
 *  their source: `own` is what that one has and ends. */
function serveDocuments(
  host: BundleHost,
  own: {
    openSource(args: { tab?: string; review?: boolean }): void;
    dispose(): void;
  },
): BundleHandle {
  // ADR 323 — the object model: web frames, bound template values and CSS
  // variables addressable from scripts, the CLI, bindings and schema-driven
  // fields through `host.objects`, plus the commands typed. Headless.
  const objectModel = contributeObjectModel(host, own);
  // The canvas follows the document: web frames render on activation, on
  // document open and after changes (auto-render.ts).
  const auto = startAutoRender(host);
  // Source parts no label or undo step can reach are dropped on save.
  const collector = startPartsCollector(host);
  // The faces a bake gave a document come back each time it opens (ADR 414).
  const faces = startDocumentFaces(host);
  host.log.info(`activated (apiVersion ${manifest.apiVersion})`);
  return {
    dispose() {
      own.dispose();
      faces.dispose();
      collector.dispose();
      auto.dispose();
      objectModel.dispose();
      releaseOverlayLayers(host);
      void releaseSceneFaces(host);
    },
  };
}

export { manifest, PANEL_ID };
