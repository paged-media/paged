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

// The source of an application's web document, beside its pages: the HTML, its
// CSS, and the page as a browser shows it. What is typed is the document
// (web-document.ts), so there is nothing to save here: File ▸ Save does, and
// Undo takes back what was typed.

import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from "react";

import type {
  BundleHost,
  CodeEditorDiagnostic,
  ElementId,
} from "@paged-media/plugin-api";
import { PT_PER_MM, trustedHtml } from "@paged-media/helpers";
import {
  space,
  Tab,
  TabList,
  TabPanel,
  useDebouncedValue,
} from "@paged-media/panel-kit";
import { defineMessages, formatUpTo, useStrings } from "@paged-media/strings";

import {
  composeFontFaces,
  composePreviewSrcdoc,
  DEFAULT_SOURCE,
  diagnoseHtml,
  renderWebFrameSource,
  type ResolvedFontFace,
} from "../../../web-model/src";
import {
  publicationResultOf,
  subscribePublicationResults,
} from "../publication-result";
import { resolveEditorLane } from "../panels/editor-lane";
import { resolvePreviewFontFaces } from "../panels/font-resolution";
import { watchDocumentFonts } from "../panels/font-watch";
import { useBindings } from "../panels/source-inputs";
import { mutedNote } from "../panels/source-styles";
import { inWords } from "../finding-words";
import { hostHere } from "../open-document";
import { sheetOf } from "./page-fit";
import type { SourcePart, WebDocument } from "./web-document";

const M = defineMessages("web.documentPanel", {
  title: "HTML source",
  tabs: "The source and its preview",
  html: "HTML",
  css: "CSS",
  preview: "Browser preview",
  htmlAria: "HTML of the document",
  cssAria: "CSS of the document",
  htmlHint: "Type or paste HTML here. The pages follow as you type.",
  cssHint: "Style the page here. An @page rule sets its size and its margin.",
  previewNote:
    "As a browser shows it, without pages. Scripts do not run here or in the pages.",
  previewTitle: "Browser preview of the document",
  pages: "{count, plural, one {# page} other {# pages}}, {width} × {height} mm",
  cut: "Something is larger than its page and is cut off.",
});

export const DOCUMENT_TEXT = M;

export const DOCUMENT_TABS = ["html", "css", "preview"] as const;
export type DocumentTab = (typeof DOCUMENT_TABS)[number];
const LABEL = { html: M.html, css: M.css, preview: M.preview } as const;

/** Which tab the panel shows: a command may ask for one. */
export interface DocumentTabs {
  get(): DocumentTab;
  show(tab: DocumentTab): void;
  subscribe(listener: () => void): () => void;
}

export function documentTabs(): DocumentTabs {
  let tab: DocumentTab = "html";
  const listeners = new Set<() => void>();
  return {
    get: () => tab,
    show(next) {
      tab = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** After a keystroke, before the checks and the preview follow, ms. */
const PREVIEW_MS = 300;
/** While no document is open there is nothing to bind. */
const NO_FRAME = { kind: "rectangle", id: "" } as ElementId;

/** ⌘Z and its company, as the document's undo. */
function undoKey(e: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): "undo" | "redo" | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  return key === "y" && e.ctrlKey ? "redo" : null;
}

/** Where `next` stops differing from `was`: the place of the change. */
export function changeEnd(was: string, next: string): number {
  const most = Math.min(was.length, next.length);
  let end = 0;
  while (end < most && was.at(-1 - end) === next.at(-1 - end)) end += 1;
  let start = 0;
  while (start < most && was[start] === next[start]) start += 1;
  return Math.max(next.length - end, start);
}

export function makeDocumentPanel(
  host: BundleHost,
  web: WebDocument,
  tabs: DocumentTabs,
): () => ReactElement {
  const { CodeEditor } = resolveEditorLane(host);

  /** One of the two texts. */
  function SourceText({
    part,
    diagnostics,
  }: {
    part: SourcePart;
    diagnostics?: readonly CodeEditorDiagnostic[];
  }): ReactElement {
    const { t } = useStrings();
    const state = useSyncExternalStore(web.subscribe, web.get);
    const box = useRef<HTMLDivElement | null>(null);
    const shown = useRef(state[part]);
    const text = state[part];
    const area = () => box.current?.querySelector("textarea") ?? null;

    // A new document begins with the caret in its HTML.
    useEffect(() => {
      if (state.begun > 0 && part === "html") area()?.focus();
    }, [state.begun, part]);

    // Undo changed the text: the caret stands where it changed.
    useLayoutEffect(() => {
      const was = shown.current;
      shown.current = text;
      const field = area();
      if (was === text || !field || document.activeElement !== field) return;
      const at = changeEnd(was, text);
      field.setSelectionRange(at, at);
    }, [text]);

    // The browser's own undo knows one text area, not the document.
    const back = useEffectEvent((e: InputEvent) => {
      if (e.inputType !== "historyUndo" && e.inputType !== "historyRedo")
        return;
      e.preventDefault();
      void web[e.inputType === "historyUndo" ? "undo" : "redo"]();
    });
    useEffect(() => {
      const at = box.current;
      if (!at) return;
      const hear = (e: Event) => back(e as InputEvent);
      at.addEventListener("beforeinput", hear);
      return () => at.removeEventListener("beforeinput", hear);
    }, []);

    return (
      <div
        ref={box}
        data-web-document-text={part}
        style={{ flex: "1 1 0", minHeight: 0 }}
        onKeyDown={(e) => {
          const way = undoKey(e);
          if (!way) return;
          e.preventDefault();
          e.stopPropagation();
          void web[way]();
        }}
      >
        <CodeEditor
          language={part}
          value={text}
          onChange={(next) => {
            shown.current = next;
            web.write(part, next);
          }}
          diagnostics={diagnostics}
          readOnly={!state.frame}
          fill
          placeholder={t(part === "html" ? M.htmlHint : M.cssHint)}
          ariaLabel={t(part === "html" ? M.htmlAria : M.cssAria)}
        />
      </div>
    );
  }

  /** The page in a browser of its own, which runs no script. */
  function Preview({ html, css }: { html: string; css: string }): ReactElement {
    const { t } = useStrings();
    const [faces, setFaces] = useState<ResolvedFontFace[]>([]);
    const [families, setFamilies] = useState<string[]>([]);
    useEffect(() => {
      const watch = watchDocumentFonts(host, setFamilies);
      return () => watch.dispose();
    }, []);
    useEffect(() => {
      let left = false;
      void resolvePreviewFontFaces(host, css, families).then(({ faces }) => {
        if (!left) setFaces(faces);
      });
      return () => {
        left = true;
      };
    }, [css, families]);
    const markup = composePreviewSrcdoc(
      { html, css, options: DEFAULT_SOURCE.options },
      composeFontFaces(faces),
    );
    // One trusted object for one markup: a new one would load the frame anew.
    const [doc, setDoc] = useState({ markup: "", trusted: "" });
    if (doc.markup !== markup)
      setDoc({
        markup,
        trusted: trustedHtml("paged-web-preview", (d) => d, markup),
      });
    return (
      <>
        <p style={{ ...mutedNote, margin: 0 }}>{t(M.previewNote)}</p>
        <iframe
          title={t(M.previewTitle)}
          data-web-document-preview
          sandbox=""
          srcDoc={doc.trusted}
          style={{
            flex: "1 1 0",
            minHeight: 0,
            width: "100%",
            border: "1px solid var(--pg-border)",
            // A web page is white until it says otherwise.
            background: "#fff",
          }}
        />
      </>
    );
  }

  function DocumentPanel(): ReactElement {
    const { t } = useStrings();
    const state = useSyncExternalStore(web.subscribe, web.get);
    const tab = useSyncExternalStore(tabs.subscribe, tabs.get);
    const id = useId();
    const typed = { html: state.html, css: state.css };
    const settled = useDebouncedValue(
      JSON.stringify([typed.html, typed.css]),
      PREVIEW_MS,
    );
    const [html, css] = JSON.parse(settled) as [string, string];
    const { bindings } = useBindings(host, state.frame ?? NO_FRAME, {
      ...DEFAULT_SOURCE,
      html,
      css,
    });
    const rendered = renderWebFrameSource(
      { ...DEFAULT_SOURCE, html, css },
      bindings.vars,
    );
    const problems = [
      ...rendered.diagnostics,
      ...diagnoseHtml(rendered.html).map(inWords),
    ].flatMap(({ severity, message, line, column, length }) =>
      line === undefined ? [] : [{ severity, message, line, column, length }],
    );
    const frame = (state.frame as { id?: string } | null)?.id ?? "";
    const result = useSyncExternalStore(
      (listener) => subscribePublicationResults(host, listener),
      () => publicationResultOf(hostHere(host), frame),
    );
    const mm = (pt: number) => formatUpTo(pt / PT_PER_MM, 1);
    const [width, height] = sheetOf(css).size;
    const panel = (which: DocumentTab) =>
      ({
        selected: tab === which,
        id: `${id}-${which}-panel`,
        labelledBy: `${id}-${which}`,
        "data-web-tab-panel": which,
        style: {
          flex: "1 1 0",
          minHeight: 0,
          flexDirection: "column",
          gap: space[1],
          display: tab === which ? "flex" : "none",
        },
      }) as const;

    return (
      <div
        data-web-panel="document"
        className="pg-panel-body"
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100%",
          minHeight: 0,
          boxSizing: "border-box",
        }}
      >
        <TabList label={t(M.tabs)} data-web-tabs>
          {DOCUMENT_TABS.map((which) => (
            <Tab
              key={which}
              id={`${id}-${which}`}
              selected={tab === which}
              aria-controls={`${id}-${which}-panel`}
              data-web-tab={which}
              onClick={() => tabs.show(which)}
            >
              {t(LABEL[which])}
            </Tab>
          ))}
        </TabList>
        <TabPanel {...panel("html")}>
          <SourceText part="html" diagnostics={problems} />
        </TabPanel>
        <TabPanel {...panel("css")}>
          <SourceText part="css" />
        </TabPanel>
        <TabPanel {...panel("preview")}>
          {tab === "preview" && (
            <Preview html={rendered.html} css={rendered.css} />
          )}
        </TabPanel>
        <p
          role="status"
          data-web-document-status
          style={{ ...mutedNote, margin: `${space[1]} 0 0` }}
        >
          {state.problem ??
            (state.frame &&
              `${t(M.pages, {
                count: state.pages,
                width: mm(width),
                height: mm(height),
              })}${result?.overset ? `. ${t(M.cut)}` : ""}`)}
        </p>
      </div>
    );
  }
  return DocumentPanel;
}
