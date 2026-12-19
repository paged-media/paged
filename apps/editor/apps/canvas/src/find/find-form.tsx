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

// The form of Edit ▸ Find and replace… (find-ui.tsx holds the door and loads
// this with the first use, or in the background once the editor is up).

import { startTransition, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

import {
  displayName,
  FocusScope,
  lazyPart,
  useCollection,
} from "@paged-media/shell";
import { color, FieldSelect } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { SPECIALS, type FindOptions } from "./find-model";
import {
  findNext,
  patchFind,
  replaceCurrent,
  setFindOptions,
  type FindDeps,
} from "./find-state";
import {
  Action,
  Check,
  M,
  ScopePick,
  buttons,
  dialog,
  fieldKeys,
  fieldset,
  heading,
  inline,
  input,
  labelText,
  legend,
  rowLabel,
  status,
  statusText,
} from "./find-parts";
import { useFind } from "./find-ui";

// The Replace all review (Direct Layout 13.08) loads the first time
// Replace all opens it (the dialog's boundary, FindReplaceDialog).
const ReplaceAllReview = lazyPart(() =>
  import("./replace-all-review").then((m) => ({
    default: m.ReplaceAllReview,
  })),
);

type StyleRow = { selfId: string; name: string };

export default function FindReplaceForm() {
  const strings = useStrings();
  const { state, store, deps } = useFind();
  const o = state.options;
  const paragraphStyles = useCollection<StyleRow>("paragraphStyles") ?? [];
  const characterStyles = useCollection<StyleRow>("characterStyles") ?? [];
  const [field, setField] = useState<"find" | "replace">("find");
  const [busy, setBusy] = useState(false);
  // Direct Layout 13.08: Replace All opens its review first.
  const [review, setReview] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const reviewed = useRef(false);
  // The results panel's Review all asks for the review: the dialog opens
  // (or is open) and takes the ask, once.
  useEffect(() => {
    if (!state.reviewAsked || !deps) return;
    patchFind(store, { reviewAsked: false });
    startTransition(() => setReview(true));
  }, [state.reviewAsked, deps, store]);
  useEffect(() => {
    if (review || !reviewed.current) return;
    host.current
      ?.querySelector<HTMLElement>('[data-find-action="replaceAll"]')
      ?.focus();
  }, [review]);
  const close = () => patchFind(store, { dialog: false });
  const set = (patch: Partial<FindOptions>) => setFindOptions(store, patch);
  const act = (run: (d: FindDeps) => Promise<unknown>) => {
    if (!deps || busy) return;
    setBusy(true);
    void run(deps).finally(() => setBusy(false));
  };
  const empty = o.find.length === 0;

  if (review && deps) {
    return (
      <div
        ref={host}
        role="dialog"
        aria-labelledby="find-replace-title"
        data-find-dialog=""
        data-panel-host=""
        style={dialog}
      >
        <FocusScope restoreFocus>
          <ReplaceAllReview
            deps={deps}
            store={store}
            scope={o.scope}
            onBack={() => {
              reviewed.current = true;
              setReview(false);
            }}
          />
        </FocusScope>
      </div>
    );
  }

  return (
    <div
      ref={host}
      role="dialog"
      aria-labelledby="find-replace-title"
      data-find-dialog=""
      data-panel-host=""
      style={dialog}
    >
      <FocusScope autoFocus restoreFocus>
        <h2 id="find-replace-title" style={heading}>
          {strings.t(M.dialogTitle)}
        </h2>
        <label style={rowLabel}>
          <span style={labelText}>{strings.t(M.find)}</span>
          <input
            type="text"
            data-find-input="find"
            value={o.find}
            onFocus={() => setField("find")}
            onChange={(e) => set({ find: e.target.value })}
            onKeyDown={(e) =>
              fieldKeys(
                e,
                (shift) => act((d) => findNext(d, store, shift)),
                close,
              )
            }
            style={input}
          />
        </label>
        <label style={rowLabel}>
          <span style={labelText}>{strings.t(M.replaceWith)}</span>
          <input
            type="text"
            data-find-input="replace"
            value={o.replace}
            onFocus={() => setField("replace")}
            onChange={(e) => set({ replace: e.target.value })}
            onKeyDown={(e) =>
              fieldKeys(e, () => act((d) => replaceCurrent(d, store)), close)
            }
            style={input}
          />
        </label>
        <div style={optionsRow}>
          <Check
            id="matchCase"
            label={strings.t(M.matchCase)}
            on={o.matchCase}
            set={(v) => set({ matchCase: v })}
          />
          <Check
            id="wholeWord"
            label={strings.t(M.wholeWord)}
            on={o.wholeWord}
            set={(v) => set({ wholeWord: v })}
          />
          <ScopePick options={o} set={set} />
        </div>
        <div style={optionsRow}>
          <label style={inline}>
            <span style={labelText}>{strings.t(M.mode)}</span>
            <FieldSelect
              data-find-mode=""
              value={o.mode}
              onChange={(e) =>
                set({ mode: e.target.value as FindOptions["mode"] })
              }
              style={select}
            >
              <option value="literal">{strings.t(M.literal)}</option>
              <option value="wildcards">{strings.t(M.wildcards)}</option>
              <option value="regex">{strings.t(M.regex)}</option>
            </FieldSelect>
          </label>
          <label style={inline}>
            <span style={labelText}>{strings.t(M.special)}</span>
            <FieldSelect
              data-find-special=""
              value=""
              onChange={(e) => {
                const code = e.target.value;
                if (!code) return;
                if (field === "find") set({ find: o.find + code });
                else set({ replace: o.replace + code });
              }}
              style={select}
            >
              <option value="">…</option>
              {SPECIALS.filter((s) =>
                field === "find" ? !s.replaceOnly : !s.findOnly,
              ).map((s) => (
                <option key={s.code} value={s.code}>
                  {strings.t(M[s.name])}
                </option>
              ))}
            </FieldSelect>
          </label>
        </div>
        <fieldset style={fieldset}>
          <legend style={legend}>{strings.t(M.findStyle)}</legend>
          <StylePick
            id="find-paragraph"
            label={strings.t(M.paragraphStyle)}
            none={strings.t(M.anyStyle)}
            styles={paragraphStyles}
            value={o.paragraphStyle}
            set={(v) => set({ paragraphStyle: v })}
          />
          <StylePick
            id="find-character"
            label={strings.t(M.characterStyle)}
            none={strings.t(M.anyStyle)}
            styles={characterStyles}
            value={o.characterStyle}
            set={(v) => set({ characterStyle: v })}
          />
        </fieldset>
        <fieldset style={fieldset}>
          <legend style={legend}>{strings.t(M.replaceStyle)}</legend>
          <StylePick
            id="replace-paragraph"
            label={strings.t(M.paragraphStyle)}
            none={strings.t(M.noStyle)}
            styles={paragraphStyles}
            value={o.replaceParagraphStyle}
            set={(v) => set({ replaceParagraphStyle: v })}
          />
          <StylePick
            id="replace-character"
            label={strings.t(M.characterStyle)}
            none={strings.t(M.noStyle)}
            styles={characterStyles}
            value={o.replaceCharacterStyle}
            set={(v) => set({ replaceCharacterStyle: v })}
          />
        </fieldset>
        <div data-find-status="" aria-live="polite" style={status}>
          {statusText(strings, state.status)}
        </div>
        <div style={buttons}>
          <Action
            id="previous"
            label={strings.t(M.findPrevious)}
            disabled={empty || busy}
            run={() => act((d) => findNext(d, store, true))}
          />
          <Action
            id="next"
            label={strings.t(M.findNext)}
            disabled={empty || busy}
            primary
            run={() => act((d) => findNext(d, store))}
          />
          <Action
            id="replace"
            label={strings.t(M.replace)}
            disabled={empty || busy}
            run={() => act((d) => replaceCurrent(d, store))}
          />
          <Action
            id="replaceAll"
            label={strings.t(M.replaceAll)}
            disabled={empty || busy}
            run={() => {
              if (deps && !busy) startTransition(() => setReview(true));
            }}
          />
          <Action id="close" label={strings.t(M.close)} run={close} />
        </div>
      </FocusScope>
    </div>
  );
}

function StylePick({
  id,
  label,
  none,
  styles,
  value,
  set,
}: {
  id: string;
  label: string;
  none: string;
  styles: readonly StyleRow[];
  value: string | null;
  set: (v: string | null) => void;
}) {
  return (
    <label style={rowLabel}>
      <span style={labelText}>{label}</span>
      <FieldSelect
        data-find-style={id}
        value={value ?? ""}
        onChange={(e) => set(e.target.value || null)}
        style={{ ...select, flex: 1 }}
      >
        <option value="">{none}</option>
        {styles.map((s) => (
          <option key={s.selfId} value={s.selfId}>
            {displayName(s.name)}
          </option>
        ))}
      </FieldSelect>
    </label>
  );
}

const optionsRow: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 12,
  marginBottom: 6,
};

const select: CSSProperties = {
  height: 26,
  borderRadius: 6,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
  fontSize: 12,
};
