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

// Word's References and Insert dialogs as one panel (doc ADR 612): a
// bookmark at the caret, a cross-reference to a bookmark or a heading, a
// field by its code, an index entry, a footnote or endnote with its text,
// and the page setup of the caret's section. Each button is one engine
// mutation at the caret (word/structure.ts). The host has no modal dialog
// door, so the dialogs are sections of a docked panel.
//
// Direct Layout 26.03: the sections sit on four tabs — Notes, Links
// (bookmark, cross-reference), Fields (field, index entry) and Setup (the
// section's paper and margins, with its page range). A command opens the
// panel on the type it asks for, focus in its first field
// (references-request.ts). Notes pins the insertion point: the section's
// other notes can be visited and the marker still goes where the caret
// was when Notes opened.

import type {
  NumericFieldProps,
  PanelProps,
  WidgetSurface,
} from "@paged-media/plugin-api";
import { FieldSelect, FieldTextarea } from "@paged-media/panel-kit";
import { FALLBACK_WIDGETS } from "@paged-media/plugin-sdk";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { t as tActive, useStrings } from "@paged-media/strings";
import * as React from "react";

import { WORD } from "../messages.js";
import type { PanelDescriptor } from "./outline-panel.js";
import {
  createReferencesRequest,
  sectionOf,
  tabOf,
  type ReferencesRequest,
  type ReferencesTab,
  type TextPoint,
} from "./references-request.js";

/** The panel's sections, by the `target` that opens each. */
export type ReferencesSection =
  | "bookmark"
  | "crossReference"
  | "field"
  | "indexEntry"
  | "notes"
  | "pageSetup";

/** What the cross-reference list offers: a bookmark, or a heading. */
export interface ReferenceTarget {
  label: string;
  target: { bookmark: string } | { storyId: string; paragraph: number };
}

/** The page setup of the caret's section, in points. */
export interface PageSetup {
  widthPt: number;
  heightPt: number;
  marginTopPt: number;
  marginBottomPt: number;
  marginLeftPt: number;
  marginRightPt: number;
  columns: number;
}

/** A note in the list the Notes tab browses. */
export interface NoteEntry {
  id: string;
  endnote: boolean;
  text: string;
  at: TextPoint;
}

/** A Word section and its pages' printed folios. */
export interface SectionPages {
  section: number;
  first: string;
  last: string;
}

export interface ReferencesActions {
  insertBookmark(name: string): Promise<boolean>;
  /** The bookmarks and headings a cross-reference can point at. */
  targets(): Promise<ReferenceTarget[]>;
  insertCrossReference(
    target: ReferenceTarget["target"],
    referTo: "text" | "pageNumber" | "aboveBelow",
  ): Promise<boolean>;
  insertField(code: string): Promise<boolean>;
  insertIndexEntry(topic: string[]): Promise<boolean>;
  insertNote(endnote: boolean, text: string): Promise<boolean>;
  /** The caret (content offsets); null outside the text. */
  caret?(): TextPoint | null;
  /** Put the caret at `at`, bringing it into view. */
  goTo?(at: TextPoint): Promise<boolean>;
  /** The words just before `at`, for the insertion point's label. */
  wordsBefore?(at: TextPoint): Promise<string | null>;
  /** The notes of a story, in order, each at its marker. */
  notes?(storyId: string): Promise<NoteEntry[]>;
  /** The caret's section and the folios of its first and last page. */
  sectionPages?(): Promise<SectionPages | null>;
  /** The caret's section's page setup; `null` outside a Word document. */
  pageSetup(): Promise<PageSetup | null>;
  applyPageSetup(setup: PageSetup): Promise<boolean>;
}

const box: React.CSSProperties = {
  borderTop: "1px solid var(--paged-border, #ddd)",
  padding: "8px 12px",
  display: "grid",
  gap: 6,
};
const row: React.CSSProperties = { display: "flex", gap: 6 };
const head: React.CSSProperties = { fontSize: 12, fontWeight: 600 };

/** One action's outcome, shown under its section. */
function useOutcome(): [string | null, (ok: boolean) => void] {
  const { t } = useStrings();
  const [msg, setMsg] = React.useState<string | null>(null);
  return [msg, (ok) => setMsg(ok ? t(WORD.refDone) : t(WORD.refRefused))];
}

function Bookmark({ actions }: { actions: ReferencesActions }) {
  const { t } = useStrings();
  const [name, setName] = React.useState("");
  const [msg, done] = useOutcome();
  return (
    <section style={box} data-ref-section="bookmark">
      <div style={head}>{t(WORD.bookmark)}</div>
      <div style={row}>
        <input
          aria-label={t(WORD.refName)}
          value={name}
          onChange={(e) => setName(e.target.value)}
          data-ref-input="bookmark"
        />
        <button
          type="button"
          disabled={!/^[A-Za-z_][\w]*$/.test(name)}
          onClick={() => void actions.insertBookmark(name).then(done)}
          data-ref-action="bookmark"
        >
          {t(WORD.refAdd)}
        </button>
      </div>
      {msg && <small data-ref-outcome="bookmark">{msg}</small>}
    </section>
  );
}

function CrossReference({ actions }: { actions: ReferencesActions }) {
  const { t } = useStrings();
  const [targets, setTargets] = React.useState<ReferenceTarget[]>([]);
  const [pick, setPick] = React.useState(0);
  const [referTo, setReferTo] = React.useState<
    "text" | "pageNumber" | "aboveBelow"
  >("text");
  const [msg, done] = useOutcome();
  React.useEffect(() => {
    let live = true;
    void actions.targets().then((x) => {
      if (live) setTargets(x);
    });
    return () => {
      live = false;
    };
  }, [actions]);
  const chosen = targets[pick];
  return (
    <section style={box} data-ref-section="crossReference">
      <div style={head}>{t(WORD.crossReference)}</div>
      <FieldSelect
        aria-label={t(WORD.crossReference)}
        value={pick}
        onChange={(e) => setPick(Number(e.target.value))}
        data-ref-input="target"
      >
        {targets.map((x, i) => (
          <option key={`${i}-${x.label}`} value={i}>
            {x.label}
          </option>
        ))}
      </FieldSelect>
      <div style={row}>
        <FieldSelect
          aria-label={t(WORD.refInsertAs)}
          value={referTo}
          onChange={(e) => setReferTo(e.target.value as typeof referTo)}
          data-ref-input="referTo"
        >
          <option value="text">{t(WORD.refAsText)}</option>
          <option value="pageNumber">{t(WORD.refAsPage)}</option>
          <option value="aboveBelow">{t(WORD.refAsAboveBelow)}</option>
        </FieldSelect>
        <button
          type="button"
          disabled={!chosen}
          onClick={() =>
            chosen &&
            void actions.insertCrossReference(chosen.target, referTo).then(done)
          }
          data-ref-action="crossReference"
        >
          {t(WORD.refInsert)}
        </button>
      </div>
      {msg && <small data-ref-outcome="crossReference">{msg}</small>}
    </section>
  );
}

function Field({ actions }: { actions: ReferencesActions }) {
  const { t } = useStrings();
  const [code, setCode] = React.useState("");
  const [msg, done] = useOutcome();
  return (
    <section style={box} data-ref-section="field">
      <div style={head}>{t(WORD.field)}</div>
      <div style={row}>
        <input
          aria-label={t(WORD.refFieldCode)}
          placeholder="PAGE"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          data-ref-input="field"
        />
        <button
          type="button"
          disabled={code.trim() === ""}
          onClick={() => void actions.insertField(code.trim()).then(done)}
          data-ref-action="field"
        >
          {t(WORD.refInsert)}
        </button>
      </div>
      {msg && <small data-ref-outcome="field">{msg}</small>}
    </section>
  );
}

function IndexEntry({ actions }: { actions: ReferencesActions }) {
  const { t } = useStrings();
  const [topic, setTopic] = React.useState("");
  const [msg, done] = useOutcome();
  const path = topic
    .split(":")
    .map((x) => x.trim())
    .filter((x) => x !== "");
  return (
    <section style={box} data-ref-section="indexEntry">
      <div style={head}>{t(WORD.indexEntry)}</div>
      <div style={row}>
        <input
          aria-label={t(WORD.refTopic)}
          placeholder="Main:Sub"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          data-ref-input="indexEntry"
        />
        <button
          type="button"
          disabled={path.length === 0 || path.length > 4}
          onClick={() => void actions.insertIndexEntry(path).then(done)}
          data-ref-action="indexEntry"
        >
          {t(WORD.refMark)}
        </button>
      </div>
      {msg && <small data-ref-outcome="indexEntry">{msg}</small>}
    </section>
  );
}

function Notes({
  actions,
  request,
}: {
  actions: ReferencesActions;
  request: ReferencesRequest;
}) {
  const { t } = useStrings();
  const r = useLive(request, subscribeOf).get();
  const pin = r.pin;
  const [text, setText] = React.useState("");
  const [words, setWords] = React.useState<string | null>(null);
  const [notes, setNotes] = React.useState<NoteEntry[]>([]);
  const [msg, done] = useOutcome();
  // Notes opened without a request pins the caret it finds.
  React.useEffect(() => {
    if (!request.get().pin) request.setPin(actions.caret?.() ?? null);
  }, [actions, request]);
  React.useEffect(() => {
    let live = true;
    if (!pin) return;
    void actions.wordsBefore?.(pin).then((w) => {
      if (live) setWords(w);
    });
    void actions.notes?.(pin.storyId).then((n) => {
      if (live) setNotes(n);
    });
    return () => {
      live = false;
    };
  }, [actions, pin, msg]);
  const insert = async (endnote: boolean) => {
    // The marker goes to the pinned point, wherever browsing left the
    // caret.
    if (pin && actions.goTo) {
      await actions.goTo(pin);
      // Unpinned meanwhile: the point is of a document that left the screen.
      if (request.get().pin !== pin) return;
    }
    const ok = await actions.insertNote(endnote, text);
    done(ok);
    if (ok) {
      setText("");
      request.setPin(actions.caret?.() ?? null);
    }
  };
  return (
    <section style={box} data-ref-section="notes">
      <div style={head}>{t(WORD.refNotes)}</div>
      <div data-ref-pin style={small}>
        {pin
          ? `${t(WORD.refPin)} · ${
              words ? t(WORD.refPinAfter, { words }) : t(WORD.refPinStart)
            }`
          : t(WORD.refNoPin)}
      </div>
      <FieldTextarea
        aria-label={t(WORD.refNoteText)}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        data-ref-input="note"
      />
      <div style={row}>
        <button
          type="button"
          onClick={() => void insert(false)}
          data-ref-action="footnote"
          style={r.type === "endnote" ? undefined : primary}
        >
          {t(WORD.footnote)}
        </button>
        <button
          type="button"
          onClick={() => void insert(true)}
          data-ref-action="endnote"
          style={r.type === "endnote" ? primary : undefined}
        >
          {t(WORD.endnote)}
        </button>
      </div>
      {msg && <small data-ref-outcome="notes">{msg}</small>}
      {pin && actions.goTo ? (
        <>
          <div style={head}>{t(WORD.refNotesHere)}</div>
          {notes.length === 0 ? (
            <small>{t(WORD.refNoNotes)}</small>
          ) : (
            <ol style={noteList}>
              {notes.map((n, i) => (
                <li key={n.id}>
                  <button
                    type="button"
                    data-ref-note={n.id}
                    onClick={() => void actions.goTo?.(n.at)}
                    style={noteButton}
                  >
                    {`${i + 1}. ${n.text}`}
                  </button>
                </li>
              ))}
            </ol>
          )}
          <button
            type="button"
            data-ref-action="return"
            onClick={() => void actions.goTo?.(pin)}
          >
            {t(WORD.refReturn)}
          </button>
        </>
      ) : null}
    </section>
  );
}

/** The caret's section and its page range, under Setup. */
function SectionRange({ actions }: { actions: ReferencesActions }) {
  const { t } = useStrings();
  const [range, setRange] = React.useState<SectionPages | null>(null);
  React.useEffect(() => {
    let live = true;
    void actions.sectionPages?.().then((x) => {
      if (live) setRange(x);
    });
    return () => {
      live = false;
    };
  }, [actions]);
  return range ? (
    <div data-ref-range style={{ ...box, ...small }}>
      {t(WORD.refSectionPages, { ...range })}
    </div>
  ) : null;
}

const SIZES: Array<{ name: string; w: number; h: number }> = [
  { name: "Letter", w: 612, h: 792 },
  { name: "A4", w: 595.3, h: 841.9 },
  { name: "Legal", w: 612, h: 1008 },
  { name: "A5", w: 419.5, h: 595.3 },
];

function PageSetupSection({
  actions,
  NumericField,
}: {
  actions: ReferencesActions;
  NumericField: React.ComponentType<NumericFieldProps>;
}) {
  const { t } = useStrings();
  const [setup, setSetup] = React.useState<PageSetup | null>(null);
  const [msg, done] = useOutcome();
  React.useEffect(() => {
    let live = true;
    void actions.pageSetup().then((s) => {
      if (live) setSetup(s);
    });
    return () => {
      live = false;
    };
  }, [actions]);
  if (!setup) {
    return (
      <section style={box} data-ref-section="pageSetup">
        <div style={head}>{t(WORD.pageSetup)}</div>
        <small>{t(WORD.refNoPageSetup)}</small>
      </section>
    );
  }
  const landscape = setup.widthPt > setup.heightPt;
  // The host's numeric field (editor ADR 1216): margins are lengths in
  // the document's unit ("2 cm", "0.5 in"), set in points.
  const num = (key: keyof PageSetup, label: string) => (
    <label style={{ display: "grid", fontSize: 12 }}>
      {label}
      <span data-ref-input={key} style={{ display: "inline-flex" }}>
        <NumericField
          value={Math.round(setup[key] * 100) / 100}
          length={key !== "columns"}
          min={key === "columns" ? 1 : 0}
          precision={key === "columns" ? 0 : 2}
          ariaLabel={label}
          onCommit={(v) =>
            setSetup({
              ...setup,
              [key]: key === "columns" ? Math.round(v) : v,
            })
          }
        />
      </span>
    </label>
  );
  return (
    <section style={box} data-ref-section="pageSetup">
      <div style={head}>{t(WORD.pageSetup)}</div>
      <div style={row}>
        <FieldSelect
          aria-label={t(WORD.refPageSize)}
          value={
            SIZES.find(
              (s) =>
                Math.abs(Math.min(setup.widthPt, setup.heightPt) - s.w) < 1 &&
                Math.abs(Math.max(setup.widthPt, setup.heightPt) - s.h) < 1,
            )?.name ?? ""
          }
          onChange={(e) => {
            const s = SIZES.find((x) => x.name === e.target.value);
            if (!s) return;
            setSetup({
              ...setup,
              widthPt: landscape ? s.h : s.w,
              heightPt: landscape ? s.w : s.h,
            });
          }}
          data-ref-input="size"
        >
          <option value="">{t(WORD.refCustom)}</option>
          {SIZES.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name}
            </option>
          ))}
        </FieldSelect>
        <button
          type="button"
          onClick={() =>
            setSetup({
              ...setup,
              widthPt: setup.heightPt,
              heightPt: setup.widthPt,
            })
          }
          data-ref-action="orientation"
        >
          {landscape ? t(WORD.refPortrait) : t(WORD.refLandscape)}
        </button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
        {num("marginTopPt", t(WORD.refTop))}
        {num("marginBottomPt", t(WORD.refBottom))}
        {num("marginLeftPt", t(WORD.refLeft))}
        {num("marginRightPt", t(WORD.refRight))}
        {num("columns", t(WORD.refColumns))}
      </div>
      <button
        type="button"
        onClick={() => void actions.applyPageSetup(setup).then(done)}
        data-ref-action="pageSetup"
      >
        {t(WORD.refApply)}
      </button>
      {msg && <small data-ref-outcome="pageSetup">{msg}</small>}
    </section>
  );
}

const TABS: Array<[ReferencesTab, () => string]> = [
  ["notes", () => tActive(WORD.refTabNotes)],
  ["links", () => tActive(WORD.refTabLinks)],
  ["fields", () => tActive(WORD.refTabFields)],
  ["setup", () => tActive(WORD.refTabSetup)],
];

export function makeReferencesPanel(
  actions: ReferencesActions,
  widgets: Pick<WidgetSurface, "NumericField"> = FALLBACK_WIDGETS,
  request: ReferencesRequest = createReferencesRequest(),
): PanelDescriptor {
  const NumericField = widgets.NumericField;
  function ReferencesPanel(_props: PanelProps) {
    const { t } = useStrings();
    const r = useLive(request, subscribeOf).get();
    // The user's own tab, until a newer request asks for another.
    const [chosen, setChosen] = React.useState<{
      tab: ReferencesTab;
      seq: number;
    }>({ tab: tabOf(r.type), seq: r.seq });
    const tab = r.seq > chosen.seq ? tabOf(r.type) : chosen.tab;
    const rootRef = React.useRef<HTMLDivElement | null>(null);
    // A request puts focus in the first field of the type it asked for.
    React.useEffect(() => {
      if (r.seq === 0) return;
      rootRef.current
        ?.querySelector(`[data-ref-section="${sectionOf(r.type)}"]`)
        ?.querySelector<HTMLElement>("input, textarea, select")
        ?.focus();
    }, [r.seq, r.type]);
    return (
      <div ref={rootRef} style={{ fontSize: 13 }} data-doc-panel="references">
        <div role="tablist" style={{ ...row, padding: "8px 12px" }}>
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              data-ref-tab={id}
              onClick={() => setChosen({ tab: id, seq: r.seq })}
              style={tab === id ? { ...tabButton, ...tabOn } : tabButton}
            >
              {label()}
            </button>
          ))}
        </div>
        <div role="tabpanel" aria-label={t(WORD.references)}>
          {tab === "notes" ? (
            <Notes actions={actions} request={request} />
          ) : null}
          {tab === "links" ? (
            <>
              <Bookmark actions={actions} />
              <CrossReference actions={actions} />
            </>
          ) : null}
          {tab === "fields" ? (
            <>
              <Field actions={actions} />
              <IndexEntry actions={actions} />
            </>
          ) : null}
          {tab === "setup" ? (
            <>
              <SectionRange actions={actions} />
              <PageSetupSection actions={actions} NumericField={NumericField} />
            </>
          ) : null}
        </div>
      </div>
    );
  }
  return {
    title: tActive(WORD.references),
    component: ReferencesPanel,
    defaultDock: "right",
    icon: "panel-outline",
  };
}

const small: React.CSSProperties = { fontSize: 12 };
const primary: React.CSSProperties = { fontWeight: 600 };
const noteList: React.CSSProperties = {
  margin: 0,
  paddingLeft: 0,
  listStyle: "none",
  display: "grid",
  gap: 2,
};
const noteButton: React.CSSProperties = {
  border: "none",
  background: "transparent",
  color: "var(--pg-link, var(--pg-primary, #2b6cb0))",
  font: "inherit",
  fontSize: 12,
  textAlign: "left",
  cursor: "pointer",
  minHeight: 24,
  padding: 0,
};
const tabButton: React.CSSProperties = {
  minHeight: 24,
  padding: "0 8px",
  borderRadius: 4,
  border: "1px solid var(--pg-field-outline, var(--chrome-border, #c9c9c4))",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  cursor: "pointer",
};
const tabOn: React.CSSProperties = {
  background: "var(--pg-selected-ref, #e8eefc)",
  color: "var(--pg-selected-ref-fg, inherit)",
};
