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

// Export tagging (`paged.export-tagging`; the brief's 21.05, "Gate until
// supported"). What each paragraph and character style is exported as,
// read from the engine (the `exportTags` lookup, engine ADR 1394), and the
// one mapping an export writes and can be checked: a paragraph style's PDF
// tag, which the tagged PDF role-maps its paragraphs to (H, H1–H6, else
// P). It is written with `setStyleExportTag` as one undo step and kept
// in the document (`.paged`).
//
// Everything else is shown as it is stored, without controls, and says
// why: a character style's tags (PDF, EPUB and HTML) are kept with the
// document but no export reads them, a paragraph style has no EPUB or HTML
// tag at all, and there is no EPUB or HTML export to check an element in.
// So the feature stays gated (ADR 207, amendment of 2026-12-17): the panel
// is registered in development builds only (`unbacked`), and a release
// profile has no mapping control anywhere.
//
// Locate example puts the text cursor in the first text set in the chosen
// style (the engine's find, filtered by the style) and shows its page.

import { useState } from "react";

import {
  CockpitBtn,
  TEXT_TOOL_ID,
  scopeOf,
  useCanvasClient,
  useCollectionRead,
  useContentSelection,
  useDocument,
  usePaged,
  useTool,
} from "@paged-media/shell";
import type {
  FindHit,
  Mutation,
  StyleExportTag,
  WorkerToMain,
} from "@paged-media/client";
import {
  EmptyCollection,
  FieldSelect,
  LoadFailed,
  refusalText,
  Segment,
  StatusLine,
} from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useLookup } from "../../document/use-engine-read";
import { pageDoorsOf } from "../../plugins/plugin-pages";

type Scope = "paragraph" | "character";

const M = defineMessages("app.exportTaggingPanel", {
  gated:
    "Development only. A paragraph style's PDF tag is written to tagged PDF; the other mappings are kept with the document, but no export in this build writes them.",
  paragraph: "Paragraph",
  character: "Character",
  styles: "Styles",
  loading: "Loading export tags…",
  failed: "The styles' export tags could not be read.",
  emptyParagraph: "No paragraph styles in this document.",
  emptyCharacter: "No character styles in this document.",
  exportedAs: "Exported as",
  pdfStructure: "PDF structure",
  htmlElement: "EPUB and HTML",
  pdfDefault: "Default (P)",
  writtenAs: "Tagged PDF writes it as {role}.",
  notWritten: "Not written by any export in this build.",
  paragraphNoHtml:
    "A paragraph style has no EPUB or HTML tag: there is no export to write one.",
  characterNotWritten:
    "Kept with the document. No export in this build writes a character style's tags.",
  none: "None",
  classOf: "{tag} · class {class}",
  unmapped: "{count, plural, one {# style} other {# styles}} without a mapping",
  set: "PDF tag of {name}",
  locate: "Locate example",
  noUse: "No text in this document is set in {name}.",
  refused: "The tag could not be set: {reason}",
});

const SCOPE_LABEL: Record<Scope, string> = {
  paragraph: M.paragraph,
  character: M.character,
};

/** The PDF tags a paragraph style can take that the tagged PDF writes as
 *  a structure type (`structure_role`: the rest are written as P). */
const PDF_TAGS = ["H", "H1", "H2", "H3", "H4", "H5", "H6"] as const;

interface StyleRow {
  selfId: string;
  name: string;
}

/** The address the lookup names a style by (`style:paragraph/<id>`). */
const addressOf = (scope: Scope, id: string) => `style:${scope}/${id}`;

/** A style's mapping for one export type, or null. */
function mapping(
  tags: readonly StyleExportTag[],
  scope: Scope,
  id: string,
  type: "PDF" | "EPUB",
): StyleExportTag | null {
  const address = addressOf(scope, id);
  return (
    tags.find(
      (t) =>
        t.style === address &&
        t.exportType === type &&
        (t.tag !== null || t.class !== null),
    ) ?? null
  );
}

export function ExportTaggingPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const { handle } = useDocument();
  const [scope, setScope] = useState<Scope>("paragraph");
  const [chosen, setChosen] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [unused, setUnused] = useState<string | null>(null);
  const paged = usePaged();
  const tool = useTool();
  const { setContentSelection } = useContentSelection();
  const styles = useCollectionRead<StyleRow>(
    scope === "paragraph" ? "paragraphStyles" : "characterStyles",
  );
  const tags = useLookup(handle ? { kind: "exportTags" } : null);

  const error = styles.error ?? tags.error;
  if (error !== null) {
    return (
      <div data-export-tagging-panel="failed">
        <LoadFailed
          message={strings.t(M.failed)}
          detail={error}
          onRetry={() => {
            styles.retry();
            tags.retry();
          }}
        />
      </div>
    );
  }
  const list = (styles.items ?? []).filter((s) => !s.name.startsWith("$ID/"));
  const all = tags.value ?? [];
  const pdf = (id: string) => mapping(all, scope, id, "PDF");
  const epub = (id: string) => mapping(all, scope, id, "EPUB");
  const unmapped = list.filter((s) => !pdf(s.selfId) && !epub(s.selfId));
  const style = list.find((s) => s.selfId === chosen) ?? list[0] ?? null;

  const setPdfTag = async (s: StyleRow, tag: string) => {
    const reply = await client.mutate({
      op: "setStyleExportTag",
      args: { styleId: s.selfId, exportType: "PDF", tag: tag || null },
    } as Mutation);
    setRefusal(
      reply.kind === "mutationFailed"
        ? strings.t(M.refused, {
            reason: refusalText(reply.payload.error, s.name),
          })
        : null,
    );
  };

  // Locate example: the first word set in the style, through the engine's
  // find filtered by it; the text cursor goes there and its page shows.
  const locate = async (s: StyleRow) => {
    setUnused(null);
    const reply = (await client
      .send({
        kind: "requestFindText",
        payload: {
          spec: {
            find: "\\S+",
            mode: "pattern",
            limit: 1,
            ...(scope === "paragraph"
              ? { paragraphStyle: s.selfId }
              : { characterStyle: s.selfId }),
          },
        },
      })
      .catch(() => null)) as WorkerToMain | null;
    const hit =
      reply?.kind === "foundText"
        ? ((reply.payload as { hits: FindHit[] }).hits[0] ?? null)
        : null;
    if (!hit) {
      setUnused(s.name);
      return;
    }
    tool.setBaseTool(TEXT_TOOL_ID);
    setContentSelection({
      storyId: hit.storyId,
      start: hit.start,
      end: hit.end,
    });
    if (hit.pageId)
      await pageDoorsOf(scopeOf(paged)).pages.goToPage(hit.pageId, "page");
  };

  const describe = (m: StyleExportTag | null) =>
    m === null
      ? strings.t(M.none)
      : m.class
        ? strings.t(M.classOf, { tag: m.tag ?? "", class: m.class })
        : (m.tag ?? strings.t(M.none));

  return (
    <div
      data-export-tagging-panel={
        styles.items === null || tags.value === null ? "loading" : "ready"
      }
      className="flex flex-col gap-2 p-3 text-xs"
    >
      <StatusLine tone="warn" attr="data-export-tagging-gated">
        {strings.t(M.gated)}
      </StatusLine>
      <div
        className="inline-flex w-full overflow-hidden rounded-[6px] border border-input"
        role="group"
        data-tagging-scope
      >
        {(["paragraph", "character"] as Scope[]).map((s, i) => (
          <Segment
            key={s}
            pressed={scope === s}
            data-scope={s}
            onClick={() => {
              setScope(s);
              setChosen(null);
            }}
            className="flex-1 text-xs h-[27px] border-0 cursor-pointer"
            style={{
              borderRight: i === 0 ? "1px solid var(--pg-border)" : "none",
              background:
                scope === s ? "var(--chrome-slot-active)" : "var(--pg-bg)",
              color:
                scope === s
                  ? "var(--chrome-icon-active)"
                  : "var(--pg-muted-fg)",
            }}
          >
            {strings.t(SCOPE_LABEL[s])}
          </Segment>
        ))}
      </div>
      {styles.items === null || tags.value === null ? (
        <div className="text-muted-foreground">{strings.t(M.loading)}</div>
      ) : list.length === 0 ? (
        <EmptyCollection
          attr="data-export-tagging-empty"
          message={strings.t(
            scope === "paragraph" ? M.emptyParagraph : M.emptyCharacter,
          )}
        />
      ) : (
        <>
          <div
            role="listbox"
            aria-label={strings.t(M.styles)}
            className="flex flex-col max-h-[200px] overflow-y-auto"
            data-export-tagging-styles
          >
            {list.map((s) => (
              <button
                key={s.selfId}
                type="button"
                role="option"
                aria-selected={style?.selfId === s.selfId}
                className="flex justify-between gap-2 text-left rounded-[5px] px-2 py-1"
                style={{
                  background:
                    style?.selfId === s.selfId
                      ? "var(--pg-selected-ref)"
                      : undefined,
                  color:
                    style?.selfId === s.selfId
                      ? "var(--pg-selected-ref-fg)"
                      : undefined,
                }}
                onClick={() => setChosen(s.selfId)}
                data-export-tagging-style={s.selfId}
              >
                <span className="truncate">{s.name}</span>
                <span className="pg-value text-muted-foreground">
                  {[pdf(s.selfId)?.tag, epub(s.selfId)?.tag]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            ))}
          </div>
          {style && (
            <div className="flex flex-col gap-2" data-export-tagging-selected>
              <div className="font-semibold">{style.name}</div>
              <div className="text-[11px] font-semibold text-muted-foreground">
                {strings.t(M.exportedAs)}
              </div>
              <label className="flex items-center justify-between gap-2">
                <span>{strings.t(M.pdfStructure)}</span>
                {scope === "paragraph" ? (
                  <FieldSelect
                    className="h-[26px] rounded-[6px] border border-input bg-transparent px-1"
                    aria-label={strings.t(M.set, { name: style.name })}
                    value={pdf(style.selfId)?.tag ?? ""}
                    onChange={(e) => void setPdfTag(style, e.target.value)}
                    data-export-tagging-pdf
                  >
                    <option value="">{strings.t(M.pdfDefault)}</option>
                    {PDF_TAGS.map((tag) => (
                      <option key={tag} value={tag}>
                        {tag}
                      </option>
                    ))}
                    {/* A tag the import brought that the PDF writes as P. */}
                    {pdf(style.selfId)?.tag &&
                      !(PDF_TAGS as readonly string[]).includes(
                        pdf(style.selfId)!.tag!,
                      ) && (
                        <option value={pdf(style.selfId)!.tag!}>
                          {pdf(style.selfId)!.tag}
                        </option>
                      )}
                  </FieldSelect>
                ) : (
                  <span className="pg-value" data-export-tagging-pdf-read>
                    {describe(pdf(style.selfId))}
                  </span>
                )}
              </label>
              <div
                className="text-[11px] text-muted-foreground"
                data-export-tagging-pdf-note
              >
                {scope === "paragraph"
                  ? strings.t(M.writtenAs, {
                      role: (PDF_TAGS as readonly string[]).includes(
                        pdf(style.selfId)?.tag ?? "",
                      )
                        ? pdf(style.selfId)!.tag!
                        : "P",
                    })
                  : strings.t(M.notWritten)}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>{strings.t(M.htmlElement)}</span>
                <span className="pg-value" data-export-tagging-html>
                  {scope === "paragraph"
                    ? strings.t(M.none)
                    : describe(epub(style.selfId))}
                </span>
              </div>
              <div
                className="text-[11px] text-muted-foreground"
                data-export-tagging-html-note
              >
                {scope === "paragraph"
                  ? strings.t(M.paragraphNoHtml)
                  : strings.t(M.characterNotWritten)}
              </div>
              <div>
                <CockpitBtn
                  sm
                  tone="soft"
                  testId="export-tagging-locate"
                  onClick={() => void locate(style)}
                >
                  {strings.t(M.locate)}
                </CockpitBtn>
              </div>
              {unused === style.name && (
                <div
                  className="text-[11px] text-muted-foreground"
                  data-export-tagging-unused
                >
                  {strings.t(M.noUse, { name: style.name })}
                </div>
              )}
              {refusal && (
                <StatusLine tone="error" attr="data-export-tagging-refused">
                  {refusal}
                </StatusLine>
              )}
            </div>
          )}
          <div
            className="text-[11px] text-muted-foreground"
            data-export-tagging-unmapped
          >
            {strings.t(M.unmapped, { count: unmapped.length })}
          </div>
        </>
      )}
    </div>
  );
}
