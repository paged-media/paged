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

// ADR 323 — Style Options: the paragraph, character, object, cell and
// table style DEFINITIONS as schema-driven forms. The target is a style
// address, `style:<family>/<self id>`; every field is a `PropertyField`
// on it, and every field offers "Bind to data…".
//
// A change of the definition is STAGED (the brief's 16.06; editor ADR
// 1248): a field drafts into the editor's open "Edit
// style…" review (staged-style-model.tsx), the review counts the uses and
// checks the pages the draft moves, and Update style writes the whole
// draft as one batch (core's `Set` resolves a style path to
// `setStyleProperty`), one undo step; Cancel writes nothing. A search
// over every setting and a category index replace scrolling one long
// column.
//
// The sections mirror InDesign's Style Options dialog. They only LAY OUT
// paths; each field's type, range and widget come from the style's
// schema rows, and rows the schema adds for the family that no section
// names appear under "More". "Next style" and the bullet / numbering /
// region cell styles are refs picked from the style collections.
// Fields marked `hideUnreported` are laid out ahead of the engine (a
// paragraph's line setting, a character's No Break): they appear once
// the style's schema and the running engine both report them.
//
// The style panels open it on their applied style ("Style Options…").

import {
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";

import {
  CockpitPanelHeader,
  CockpitRow,
  PropertyField,
  useEditorScope,
  displayName,
  matchesQuery,
  normalizeSearch,
  StyleReviewPanel,
  useActiveStyleReview,
  useCanvasClient,
  useCollection,
} from "@paged-media/shell";
import { FieldSelect, Tab } from "@paged-media/panel-kit";

import { useStrings } from "@paged-media/strings";

import { SchemaSections, type SectionSpec } from "../options/schema-sections";
import { sectionsIn } from "../options/section-strings";
import { mutateReported } from "@paged-media/shell";

import { useEditStyle } from "../../style-review/edit-style";
import { DraftLines, labelOfPath } from "./style-draft-lines";
import { StagedStyleModel } from "./staged-style-model";
import {
  setStyleOptionsTarget,
  STYLE_OPTIONS_TARGET,
  styleAddress,
  type StyleFamily,
} from "./style-options-target";
import {
  STYLE_OPTION_FAMILIES,
  STYLE_OPTION_WORDS as M,
  STYLE_SECTIONS,
} from "./style-sections";

/** A family tab: the shell kit's small button look (primary when it is
 *  the selected one), on a real tab (the panel kit's Tab). */
function familyTab(selected: boolean): CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    height: 28,
    padding: "0 11px",
    borderRadius: "var(--radius-md)",
    border: selected ? "none" : "1px solid var(--pg-border)",
    background: selected ? "var(--pg-primary)" : "transparent",
    color: selected ? "var(--pg-primary-fg)" : "var(--pg-fg)",
    cursor: "pointer",
    fontFamily: "var(--font-sans)",
    fontSize: 12,
    fontWeight: 600,
    whiteSpace: "nowrap",
  };
}

/** A family's empty state, by family. */
const EMPTY: Readonly<Record<StyleFamily, string>> = {
  paragraph: M.emptyParagraph,
  character: M.emptyCharacter,
  object: M.emptyObject,
  cell: M.emptyCell,
  table: M.emptyTable,
};

interface StyleRow {
  selfId: string;
  name: string;
  basedOn?: string | null;
}

/** The sections a search shows: a section whose title matches whole, else
 *  only its fields whose label matches; none dropped without a query. */
export function filterSections(
  sections: readonly SectionSpec[],
  query: string,
): SectionSpec[] {
  if (normalizeSearch(query) === "") return [...sections];
  const out: SectionSpec[] = [];
  for (const section of sections) {
    if (matchesQuery(query, [section.title])) {
      out.push(section);
      continue;
    }
    const fields = section.fields.filter((f) =>
      matchesQuery(query, [f.label, f.path]),
    );
    if (fields.length > 0) out.push({ ...section, fields });
  }
  return out;
}

// ------------------------------------------------------------- panel

export function StyleOptionsPanel() {
  const strings = useStrings();
  const scope = useEditorScope();
  const client = useCanvasClient();
  const target = scope.get(STYLE_OPTIONS_TARGET);
  const current = useSyncExternalStore(target.subscribe, target.get);
  const family = current.family;
  const spec = STYLE_OPTION_FAMILIES.find((f) => f.family === family)!;
  const styles = useCollection<StyleRow>(spec.collection);

  // Default to the first editable style of the family (the `[None]` /
  // `[No … style]` roots are not editable in InDesign either).
  const [picked, setPicked] = useState<string | null>(current.selfId);
  // A new target picks its style (set while rendering, when the target
  // changes).
  const [pickedFor, setPickedFor] = useState(current);
  if (pickedFor !== current) {
    setPickedFor(current);
    setPicked(current.selfId);
  }
  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const selfId = useMemo(() => {
    if (!styles) return null;
    if (picked && styles.some((s) => s.selfId === picked)) return picked;
    return (
      (styles.find((s) => !s.name.startsWith("$ID/")) ?? styles[0])?.selfId ??
      null
    );
  }, [styles, picked]);
  const row = styles?.find((s) => s.selfId === selfId) ?? null;
  const address = selfId ? styleAddress(family, selfId) : null;
  const targets = address ? [address] : [];
  const basedOn = row?.basedOn
    ? styles?.find((s) => s.selfId === row.basedOn)
    : null;

  // Staging: a field's change opens (or joins) the editor's review of the
  // style; a review of another style is cancelled first (one at a time).
  const edit = useEditStyle();
  const active = useActiveStyleReview();
  const start = (style: string) => {
    if (active?.state.status === "open") void active.review.cancel();
    return edit(style);
  };
  const draftOpen =
    active?.state.status === "open" && active.state.style === address;

  // Search all style settings, or one category of them.
  const [query, setQuery] = useState("");
  const allSections = sectionsIn(strings, STYLE_SECTIONS[family]);
  const shown = filterSections(allSections, query);

  return (
    <div
      data-style-options-panel={styles ? "ready" : "loading"}
      data-style-family={family}
      data-style-target={address ?? ""}
    >
      <CockpitPanelHeader title={strings.t(M.panelTitle)} />
      <div
        className="flex gap-1 overflow-x-auto px-3.5 pb-2"
        role="tablist"
        style={{ scrollbarWidth: "none" }}
      >
        {STYLE_OPTION_FAMILIES.map((f) => (
          <Tab
            key={f.family}
            selected={f.family === family}
            data-cockpit-action={`style-family-${f.family}`}
            style={familyTab(f.family === family)}
            onClick={() => {
              setQuery("");
              setStyleOptionsTarget(scope, f.family, null);
            }}
          >
            {strings.t(f.title)}
          </Tab>
        ))}
      </div>
      <div className="flex flex-col gap-1.5 px-3.5 pb-2">
        <CockpitRow label={strings.t(M.style)}>
          <FieldSelect
            data-style-options-select=""
            className="h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px]"
            value={selfId ?? ""}
            onChange={(e) => {
              setQuery("");
              setPicked(e.target.value || null);
            }}
          >
            {(styles ?? []).map((s) => (
              <option key={s.selfId} value={s.selfId}>
                {displayName(s.name)}
              </option>
            ))}
          </FieldSelect>
        </CockpitRow>
        {address ? (
          <>
            <StagedStyleModel address={address} start={start}>
              <PropertyField
                path="name"
                label={strings.t(M.name)}
                targets={targets}
                schemaKind={address}
              />
            </StagedStyleModel>
            <CockpitRow label={strings.t(M.basedOn)}>
              {/* Engine ADR 1018 — Based on is editable: one
                  `setStyleBasedOn`, one undo step; the engine refuses a
                  parent that would make the style inherit from itself. */}
              <FieldSelect
                data-style-based-on={row?.basedOn ?? ""}
                className="h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px]"
                value={basedOn ? basedOn.selfId : ""}
                onChange={(e) => {
                  if (!selfId) return;
                  void mutateReported(client, {
                    op: "setStyleBasedOn",
                    args: {
                      collection: family,
                      styleId: selfId,
                      basedOn: e.target.value || null,
                    },
                  });
                }}
              >
                <option value="">{strings.t(M.noStyle)}</option>
                {(styles ?? [])
                  .filter((s) => s.selfId !== selfId)
                  .map((s) => (
                    <option key={s.selfId} value={s.selfId}>
                      {displayName(s.name)}
                    </option>
                  ))}
              </FieldSelect>
            </CockpitRow>
          </>
        ) : (
          <div
            className="text-xs"
            style={{ color: "var(--pg-muted-fg)" }}
            data-style-options-empty=""
          >
            {strings.t(EMPTY[family])}
          </div>
        )}
      </div>
      {address && draftOpen && (
        <div data-style-options-draft="">
          <StyleReviewPanel
            fields={[]}
            labelOf={(path) => labelOfPath(allSections, path)}
          />
          <DraftLines
            address={address}
            sections={allSections}
            draft={active!.state.status === "open" ? active!.state.draft : []}
          />
        </div>
      )}
      {address && !draftOpen && (
        <div
          className="px-3.5 pb-2 text-[11px]"
          style={{ color: "var(--pg-muted-fg)" }}
          data-style-options-staged=""
        >
          {strings.t(M.staged)}
        </div>
      )}
      {address && (
        <div className="flex flex-col gap-1.5 px-3.5 pb-2">
          <input
            type="search"
            value={query}
            placeholder={strings.t(M.searchSettings)}
            aria-label={strings.t(M.searchSettings)}
            data-style-options-search=""
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query !== "") {
                e.stopPropagation();
                setQuery("");
              }
            }}
            className="h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px]"
          />
          <div
            className="flex flex-wrap gap-1"
            role="group"
            aria-label={strings.t(M.categories)}
            data-style-options-categories=""
          >
            {allSections.map((section) => {
              const on =
                normalizeSearch(query) === normalizeSearch(section.title);
              return (
                <button
                  key={section.title}
                  type="button"
                  aria-pressed={on}
                  data-style-options-category={section.title}
                  onClick={() => setQuery(on ? "" : section.title)}
                  className="rounded-[4px] border px-1.5 py-0.5 text-[11px]"
                  style={{
                    borderColor: on ? "var(--pg-focus)" : "var(--pg-border)",
                    color: on ? "var(--pg-link)" : "var(--pg-fg)",
                    background: "transparent",
                  }}
                >
                  {section.title}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {address && shown.length === 0 && (
        <div
          className="px-3.5 pb-2 text-xs"
          style={{ color: "var(--pg-muted-fg)" }}
          data-style-options-no-match=""
        >
          {strings.t(M.noSettings, { query })}
        </div>
      )}
      {address && (
        <StagedStyleModel address={address} start={start}>
          <SchemaSections
            key={address}
            targets={targets}
            sections={shown}
            family={family}
            more={normalizeSearch(query) === ""}
            testId={`style:${family}`}
          />
        </StagedStyleModel>
      )}
    </div>
  );
}
