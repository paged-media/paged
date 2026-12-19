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

// The Web source panel's Inputs tab (Direct Layout 27.01): the sample data
// beside the source, the variables the template pass substitutes, and the
// bound values the draft names under `doc.`, `frame.` and `data.`.

import {
  useEffect,
  useEffectEvent,
  useReducer,
  useState,
  type ReactElement,
} from "react";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { font, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import {
  boundNamesIn,
  TEMPLATE_FILTERS,
  type WebFrameSource,
} from "../../../web-model/src";

import { resolveBindings, watchProviders, type Bindings } from "../bindings";
import { hostHere } from "../open-document";
import { readDocumentValues, writeDocumentValues } from "../source-part";
import { SampleData } from "./element-inspector";
import {
  About,
  field,
  kicker,
  mutedNote,
  optionRow,
  quietButton,
  rowNote,
} from "./source-styles";
import { SOURCE_TEXT as S } from "./source-text";

// ---------------------------------------------------------- bound data

const NO_BINDINGS: Bindings = { vars: {}, key: "" };

/** The bound values `source` names, for frame `id`; re-read after document
 *  changes and provider revisions. */
export function useBindings(
  host: BundleHost,
  id: ElementId,
  source: WebFrameSource,
): { bindings: Bindings } {
  const [bindings, setBindings] = useState<Bindings>(NO_BINDINGS);
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const docSub = host.document.onDidChange(() => bump());
    const providers = watchProviders(host, () => bump());
    return () => {
      docSub.dispose();
      providers.dispose();
    };
  }, [host]);
  // The bindings of the latest render's frame and source; read again when
  // the source's markup or style changes, or the document or a provider
  // does (`tick`).
  const resolve = useEffectEvent(() => resolveBindings(host, id, source));
  useEffect(() => {
    let stale = false;
    void resolve()
      .then((b) => {
        if (!stale) setBindings((prev) => (prev.key === b.key ? prev : b));
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [source.html, source.css, tick]);
  return { bindings };
}

/** The bound names the draft uses and their values; a `doc.<key>` with no
 *  value can be set here (the document value map). */
function BoundData({
  host,
  names,
  bindings,
}: {
  host: BundleHost;
  names: string[];
  bindings: Bindings;
}): ReactElement | null {
  const { t } = useStrings();
  const [values, setValues] = useState<Record<string, string>>({});
  const [note, setNote] = useState<string | null>(null);
  if (names.length === 0) return null;
  const docKey = (name: string) => {
    const k = name.slice(4);
    return name.startsWith("doc.") && k !== "title" && k !== "pages" ? k : null;
  };
  const save = async (key: string, value: string) => {
    const here = hostHere(host);
    const current = await readDocumentValues(here);
    const out = await writeDocumentValues(here, { ...current, [key]: value });
    setNote(
      out.applied
        ? null
        : t(S.boundNotSaved, { reason: out.reason ?? t(S.refused) }),
    );
  };
  return (
    <div data-web-bound>
      {/* Part of the Variables section: the {{doc.…}}, {{frame.…}} and
          {{data.…}} names the draft uses, and their values. */}
      <div
        style={{
          ...mutedNote,
          margin: `${space[2]} 0 ${space[1]}`,
        }}
      >
        {t(S.fromDocumentAndData)}
      </div>
      {names.map((name) => {
        const value = bindings.vars[name];
        const key = docKey(name);
        return (
          <div key={name} data-web-bound-row={name} style={optionRow}>
            <code
              style={{
                font: `11px ${font.mono}`,
                width: 120,
                overflow: "hidden",
              }}
            >
              {name}
            </code>
            {key !== null ? (
              <>
                <input
                  data-web-bound-input={name}
                  aria-label={t(S.documentValue, { key })}
                  value={values[name] ?? value ?? ""}
                  onChange={(e) =>
                    setValues({ ...values, [name]: e.target.value })
                  }
                  style={{ ...field, flex: 1 }}
                />
                <button
                  type="button"
                  data-web-bound-set={name}
                  onClick={() => void save(key, values[name] ?? value ?? "")}
                  style={{ ...quietButton, padding: "2px 6px" }}
                >
                  {t(S.set)}
                </button>
              </>
            ) : (
              <span
                data-web-bound-value={name}
                style={
                  value === undefined
                    ? mutedNote
                    : { font: `12px ${font.sans}` }
                }
              >
                {value === undefined ? t(S.noValue) : value}
              </span>
            )}
          </div>
        );
      })}
      <About>{t(S.boundAbout)}</About>
      {note && (
        <span
          data-web-bound-note
          role="alert"
          style={{ ...mutedNote, color: "var(--status-error)" }}
        >
          {note}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------- the tab

/** The Inputs tab: sample data, variables and bound values of the draft. */
export function SourceInputs({
  host,
  draft,
  bindings,
  onDraft,
}: {
  host: BundleHost;
  draft: WebFrameSource;
  bindings: Bindings;
  onDraft(next: (d: WebFrameSource) => WebFrameSource): void;
}): ReactElement {
  const { t } = useStrings();
  // §6.2 slice — the panel-edited variables map. Rows render in entry
  // order; a key rename rebuilds the object (a rename ONTO an existing
  // key keeps the later entry — Object.fromEntries semantics, fine for
  // a hand-edited map). Removing the last row drops `vars` entirely,
  // which DISABLES the pass (placeholders then stay verbatim and stop
  // warning — the documented opt-in seam).
  const varEntries = Object.entries(draft.vars ?? {});
  const setVarEntries = (entries: Array<[string, string]>) => {
    onDraft((d) => {
      const next = { ...d };
      if (entries.length === 0) delete next.vars;
      else next.vars = Object.fromEntries(entries);
      return next;
    });
  };
  return (
    <>
      {/* Web ADR 416 — the sample data beside the source. */}
      <SampleData
        html={draft.html}
        css={draft.css}
        vars={draft.vars}
        onAdd={(name) =>
          setVarEntries([...varEntries, [name, ""]] as Array<[string, string]>)
        }
      />
      <div style={kicker}>{t(S.variables)}</div>
      {/* §6.2 — the DETERMINISTIC template slice: {{name}} substitution
          plus a closed whitelist of pure filters, applied between the
          source and the preview, and before every canvas render (the
          persisted vars map). NOT a scripting surface: a Boa-powered
          transform lane (W-08) is not built, and this panel never
          pretends otherwise. */}
      {varEntries.map(([name, value], i) => (
        <div key={i} data-web-var-row style={optionRow}>
          <input
            data-web-var-name
            value={name}
            aria-label={t(S.variableName, { n: i + 1 })}
            onChange={(e) => {
              const entries = varEntries.slice() as Array<[string, string]>;
              entries[i] = [e.target.value, value];
              setVarEntries(entries);
            }}
            style={{
              ...field,
              width: 96,
              fontFamily: font.mono,
            }}
          />
          <input
            data-web-var-value
            value={value}
            aria-label={t(S.variableValue, { n: i + 1 })}
            onChange={(e) => {
              const entries = varEntries.slice() as Array<[string, string]>;
              entries[i] = [name, e.target.value];
              setVarEntries(entries);
            }}
            style={{ ...field, flex: 1 }}
          />
          <button
            type="button"
            data-web-var-remove
            aria-label={t(S.removeVariable, { name })}
            onClick={() =>
              setVarEntries(
                varEntries.filter((_, j) => j !== i) as Array<[string, string]>,
              )
            }
            style={{ ...quietButton, padding: "2px 6px" }}
          >
            ×
          </button>
        </div>
      ))}
      <div style={optionRow}>
        <button
          type="button"
          data-web-var-add
          onClick={() => {
            const used = new Set(varEntries.map(([k]) => k));
            let n = varEntries.length + 1;
            while (used.has(`var${n}`)) n += 1;
            setVarEntries([...varEntries, [`var${n}`, ""]] as Array<
              [string, string]
            >);
          }}
          style={quietButton}
        >
          {t(S.addVariable)}
        </button>
        <span style={rowNote}>
          {t(S.variableHint, { example: "{{name}}" })}
        </span>
        <About>
          {t(S.filterAbout, {
            example: "{{name | upper}}",
            filters: TEMPLATE_FILTERS.join(", "),
          })}
        </About>
      </div>
      <BoundData host={host} names={boundNamesIn(draft)} bindings={bindings} />
    </>
  );
}
