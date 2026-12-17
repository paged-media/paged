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

// A row's label names the controls of the row.
//
// Panels lay a field out as a label beside its control (a grid row, a
// stacked row), and the label was a plain span: the control had no
// accessible name, and assistive technology read "edit text" or "combo
// box" for every field of the panel. A row now gives its label an id and
// wraps its controls in `LabelledBy`; a field with no visible label (an
// icon chip, a cell under a sublabel) wraps its control in `NamedAs`. A
// control without a name of its own takes one from the nearest of them
// (`useFieldName`). One row fixes every control in it, and one control
// fixes every row it is used in.
//
// A label repeated across open panels ("Space before" in Paragraph and in
// Style Options) would name two fields alike, and a screen reader could
// not tell which panel a field is in (Direct Layout DL-11.03). A panel's
// fields sit in a `FieldScope` that names the panel (and, where it says
// so, the object); a row that says its label's words (`LabelledBy text`)
// is counted, and while another scope has a row of the same words, the
// field's name adds its scope's: "Space before, Paragraph". A label used
// once names its field alone, as before. `FieldLabel` is the visible
// label: a click on it focuses the control it names, and only that one.

import * as React from "react";

type Naming = (
  { id: string; scopeId?: string } | { name: string; scopeName?: string }
) & {
  /** The label's words, where the row says them (a closed section's
   *  summary names a value by them). */
  words?: string;
};
const FieldNaming = React.createContext<Naming | undefined>(undefined);

// ------------------------------------------------------------ scopes

interface Scope {
  id: string;
  name: string;
}
const FieldScopeContext = React.createContext<Scope | null>(null);

/** Which scopes use which label words, across every open panel of the
 *  page. A label is REPEATED for a scope when another scope uses it. */
class LabelUse {
  private readonly uses = new Map<string, Map<string, number>>();
  private readonly listeners = new Set<() => void>();

  add(words: string, scope: string): () => void {
    const by = this.uses.get(words) ?? new Map<string, number>();
    this.uses.set(words, by);
    by.set(scope, (by.get(scope) ?? 0) + 1);
    this.changed();
    return () => {
      const n = (by.get(scope) ?? 1) - 1;
      if (n > 0) by.set(scope, n);
      else by.delete(scope);
      if (by.size === 0) this.uses.delete(words);
      this.changed();
    };
  }

  repeated(words: string, scope: string): boolean {
    const by = this.uses.get(words);
    if (!by) return false;
    for (const other of by.keys()) if (other !== scope) return true;
    return false;
  }

  /** Some label of `scope` is repeated in another scope. */
  anyRepeated(scope: string): boolean {
    for (const [words, by] of this.uses)
      if (by.has(scope) && this.repeated(words, scope)) return true;
    return false;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private changed(): void {
    for (const l of [...this.listeners]) l();
  }
}

const LABEL_USE = new LabelUse();

/** An answer of the label counts, as a view (ADR 229): re-read whenever a
 *  count changes, never memoized beside it. */
function useLabelUse(read: () => boolean): boolean {
  return React.useSyncExternalStore(LABEL_USE.subscribe, read, read);
}

/** Name the group of the fields inside: a panel ("Paragraph"), or a panel
 *  and its object ("Style Options, Feature title"). Its words join a
 *  field's name only where the field's label is repeated in another
 *  scope; then a hidden element carries them for `aria-labelledby`. */
export function FieldScope(props: {
  name: string;
  children?: React.ReactNode;
}): React.ReactElement {
  const id = React.useId();
  const shown = useLabelUse(() => LABEL_USE.anyRepeated(id));
  return (
    <FieldScopeContext value={{ id, name: props.name }}>
      {shown ? (
        <span id={id} hidden data-field-scope="">
          {props.name}
        </span>
      ) : null}
      {props.children}
    </FieldScopeContext>
  );
}

/** Count a label's words for the scope it is in, and say whether another
 *  scope uses them too. */
function useRepeatedIn(scope: string | null, words: string | undefined) {
  React.useEffect(() => {
    if (scope === null || !words) return;
    return LABEL_USE.add(words, scope);
  }, [scope, words]);
  return useLabelUse(() =>
    scope !== null && words ? LABEL_USE.repeated(words, scope) : false,
  );
}

/** Name the controls inside by the element with id `id` (the row's
 *  visible label). With `text`, the label's words: counted, so a label
 *  repeated in another open panel adds its panel's name. */
export function LabelledBy(props: {
  id: string;
  text?: string;
  children?: React.ReactNode;
}): React.ReactElement {
  const scope = React.useContext(FieldScopeContext);
  const repeated = useRepeatedIn(scope?.id ?? null, props.text);
  return (
    <FieldNaming
      value={{
        id: props.id,
        scopeId: repeated && scope ? scope.id : undefined,
        words: props.text,
      }}
    >
      {props.children}
    </FieldNaming>
  );
}

/** The first control `aria-labelledby` names by `labelId`, focused. */
export function focusLabelled(labelId: string, root?: ParentNode): boolean {
  const within = root ?? document;
  const el = within.querySelector<HTMLElement>(
    `[aria-labelledby~="${CSS.escape(labelId)}"]`,
  );
  if (!el || (el as HTMLInputElement).disabled) return false;
  el.focus();
  return true;
}

/** A row's visible label: the element `LabelledBy` names its controls
 *  by (a `span`, or a `div` with `as="div"`). A click on it focuses the
 *  control it names. */
export function FieldLabel(
  props: {
    id: string;
    as?: "span" | "div";
  } & React.HTMLAttributes<HTMLElement>,
): React.ReactElement {
  const { id, as, onClick, ...rest } = props;
  const Tag = as ?? "span";
  return (
    <Tag
      {...rest}
      id={id}
      onClick={(e: React.MouseEvent<HTMLElement>) => {
        onClick?.(e);
        if (!e.defaultPrevented) focusLabelled(id);
      }}
    />
  );
}

/** Name the controls inside `name`, where no visible label does. With
 *  `fallback`, only where nothing above names them already (a field that
 *  names itself unless its row does). */
export function NamedAs(props: {
  name: string;
  fallback?: boolean;
  children?: React.ReactNode;
}): React.ReactElement {
  const above = React.useContext(FieldNaming);
  const scope = React.useContext(FieldScopeContext);
  const repeated = useRepeatedIn(
    props.fallback && above ? null : (scope?.id ?? null),
    props.name,
  );
  if (props.fallback && above) return <>{props.children}</>;
  return (
    <FieldNaming
      value={{
        name: props.name,
        scopeName: repeated && scope ? scope.name : undefined,
        words: props.name,
      }}
    >
      {props.children}
    </FieldNaming>
  );
}

/** The naming attributes of a control: its own, or else the nearest
 *  `LabelledBy` / `NamedAs` above it. Spread on the control. */
export interface FieldName {
  "aria-label"?: string;
  "aria-labelledby"?: string;
}

export function useFieldName(own?: FieldName): FieldName {
  const naming = React.useContext(FieldNaming);
  if (own?.["aria-labelledby"] || own?.["aria-label"]) {
    return {
      "aria-label": own["aria-label"],
      "aria-labelledby": own["aria-labelledby"],
    };
  }
  if (!naming) return {};
  if ("id" in naming)
    return {
      "aria-labelledby": naming.scopeId
        ? `${naming.id} ${naming.scopeId}`
        : naming.id,
    };
  return {
    "aria-label": naming.scopeName
      ? `${naming.name}, ${naming.scopeName}`
      : naming.name,
  };
}

/** The words of the label naming the controls here ("Space after"), where
 *  the row says them. */
export function useFieldWords(): string | undefined {
  return React.useContext(FieldNaming)?.words;
}

/** The id of the row label naming the controls here, if a `LabelledBy`
 *  does (for a cell that adds its own sublabel to it). */
export function useRowLabelId(): string | undefined {
  const naming = React.useContext(FieldNaming);
  return naming && "id" in naming ? naming.id : undefined;
}

// ------------------------------------------------------------ native fields

/** A native `<select>` named by its row (a panel's own select in a
 *  labelled row). Everything else is the element's own. */
export function FieldSelect(
  props: React.ComponentProps<"select">,
): React.ReactElement {
  const named = useFieldName(props);
  return <select {...props} {...named} />;
}

/** A native `<input>` named by its row. */
export function FieldInput(
  props: React.ComponentProps<"input">,
): React.ReactElement {
  const named = useFieldName(props);
  return <input {...props} {...named} />;
}

/** A native `<textarea>` named by its row. */
export function FieldTextarea(
  props: React.ComponentProps<"textarea">,
): React.ReactElement {
  const named = useFieldName(props);
  return <textarea {...props} {...named} />;
}
