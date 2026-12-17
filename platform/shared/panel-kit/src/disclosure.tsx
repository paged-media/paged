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

// Disclosures: a section the user opens and closes, and the collapsed
// "About" that holds a panel's longer explanation, so the panel itself
// reads as controls plus one plain sentence.
//
//   · `Disclosure` is the native `<details>`/`<summary>`: keyboard,
//     focus and the expanded state come with the element, and the
//     content stays mounted while closed (a field keeps its draft).
//   · `About` is a `Disclosure` with the kit's note look.
//   · `useDisclosure` is for a header the panel draws itself (a button
//     with a chevron): it gives the button `aria-expanded` and
//     `aria-controls`.
//   · A closed section says what it holds (Direct Layout DL-11.02): each
//     field inside reports its label and its shown value
//     (`SectionValue`), and the heading of a closed section lists them,
//     "Space before 0 pt · Space after 12 pt", as its description. The
//     content stays mounted while closed, so the list is the current
//     one, and reopening finds every value (and a draft) as it was.

import * as React from "react";

import { useFieldWords } from "./labels";
import { color, font } from "./tokens";

// ------------------------------------------------------------ values

type Reported = { words: string; text: string } | null;

/** The values the fields of one section report, in the order they first
 *  did. */
export class SectionValues {
  private readonly entries = new Map<string, Reported>();
  private readonly listeners = new Set<() => void>();
  private text = "";

  set(key: string, entry: Reported): void {
    const was = this.entries.get(key);
    if (
      this.entries.has(key) &&
      was?.words === entry?.words &&
      was?.text === entry?.text
    )
      return;
    this.entries.set(key, entry);
    this.changed();
  }

  delete(key: string): void {
    if (this.entries.delete(key)) this.changed();
  }

  /** "Space before 0 pt · Space after 12 pt" (empty when nothing is
   *  reported). */
  summary = (): string => this.text;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private changed(): void {
    const parts: string[] = [];
    for (const e of this.entries.values())
      if (e) parts.push(`${e.words} ${e.text}`);
    this.text = parts.join(" · ");
    for (const l of [...this.listeners]) l();
  }
}

const SectionValuesContext = React.createContext<SectionValues | null>(null);

/** One section's values (a section that draws its own heading). */
export function useSectionValues(): SectionValues {
  const [values] = React.useState(() => new SectionValues());
  return values;
}

/** The fields inside report to `values`. */
export function SectionValuesScope(props: {
  values: SectionValues;
  children?: React.ReactNode;
}): React.ReactElement {
  return (
    <SectionValuesContext value={props.values}>
      {props.children}
    </SectionValuesContext>
  );
}

/** The summary of `values`, as a view (ADR 229). */
export function useSectionSummary(values: SectionValues): string {
  return React.useSyncExternalStore(
    values.subscribe,
    values.summary,
    values.summary,
  );
}

/** Report a field's shown value ("12 pt") to the section it is in, named
 *  by `words` or else by the label that names the field. Nothing for
 *  `text` null (no value to tell). Renders nothing. */
export function SectionValue(props: {
  text: string | null;
  words?: string;
}): null {
  const values = React.useContext(SectionValuesContext);
  const own = useFieldWords();
  const words = props.words ?? own;
  const key = React.useId();
  // The slot is the field's from its first report until it unmounts: an
  // update keeps its place in the list.
  React.useEffect(() => {
    if (!values) return;
    return () => values.delete(key);
  }, [values, key]);
  React.useEffect(() => {
    values?.set(key, words && props.text ? { words, text: props.text } : null);
  }, [values, key, words, props.text]);
  return null;
}

export type DisclosureProps = {
  /** The always-visible line. */
  summary: React.ReactNode;
  /** Open when it mounts (default: closed). After that it is the user's. */
  defaultOpen?: boolean;
  /** Called with the new state when the user opens or closes it. */
  onToggle?: (open: boolean) => void;
  summaryStyle?: React.CSSProperties;
  style?: React.CSSProperties;
  className?: string;
  children?: React.ReactNode;
  [data: `data-${string}`]: string | boolean | undefined;
};

const valuesStyle: React.CSSProperties = {
  marginLeft: 8,
  font: `11px ${font.sans}`,
  color: color.mutedFg,
};

/** A section the user opens and closes. Closed, it lists the values its
 *  fields report after the summary line. */
export function Disclosure(props: DisclosureProps): React.ReactElement {
  const {
    summary,
    defaultOpen = false,
    onToggle,
    summaryStyle,
    style,
    className,
    children,
    ...data
  } = props;
  const [open, setOpen] = React.useState(defaultOpen);
  const values = useSectionValues();
  const listed = useSectionSummary(values);
  const valuesId = React.useId();
  const told = !open && listed !== "";
  return (
    <details
      {...data}
      open={defaultOpen}
      style={style}
      className={className}
      onToggle={(e) => {
        const now = (e.currentTarget as HTMLDetailsElement).open;
        setOpen(now);
        onToggle?.(now);
      }}
    >
      <summary
        style={{ cursor: "pointer", ...summaryStyle }}
        aria-describedby={told ? valuesId : undefined}
      >
        {summary}
        {told ? (
          <span
            id={valuesId}
            aria-hidden
            data-disclosure-values=""
            style={valuesStyle}
          >
            {listed}
          </span>
        ) : null}
      </summary>
      <SectionValuesScope values={values}>{children}</SectionValuesScope>
    </details>
  );
}

const aboutStyle: React.CSSProperties = {
  marginTop: 10,
  font: `11px/1.45 ${font.sans}`,
  color: color.mutedFg,
};
const aboutSummaryStyle: React.CSSProperties = { font: `11px ${font.sans}` };
const aboutBodyStyle: React.CSSProperties = { marginTop: 4 };

/** A computed attribute name as props (the compiler does not lower a
 *  computed key inside a component). */
function attrProps(attr: string | undefined): Record<string, string> {
  return attr ? { [attr]: "" } : {};
}

/** The collapsed "About" at the bottom of a panel or a section. `attr`
 *  sits on the body, so the body's text is exactly the explanation. */
export function About(props: {
  children?: React.ReactNode;
  /** A `data-*` attribute for the body (for tests). */
  attr?: string;
  /** Layout over the kit's note look (a margin, a flex basis). */
  style?: React.CSSProperties;
}): React.ReactElement {
  return (
    <Disclosure
      summary="About"
      style={props.style ? { ...aboutStyle, ...props.style } : aboutStyle}
      summaryStyle={aboutSummaryStyle}
    >
      <div style={aboutBodyStyle} {...attrProps(props.attr)}>
        {props.children}
      </div>
    </Disclosure>
  );
}

export interface DisclosureState {
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Spread on the header button. */
  toggle: {
    "aria-expanded": boolean;
    "aria-controls": string | undefined;
    onClick: () => void;
  };
  /** Spread on the content. */
  region: { id: string };
}

/** The state of a disclosure whose header the panel draws itself. */
export function useDisclosure(defaultOpen = true): DisclosureState {
  const [open, setOpen] = React.useState(defaultOpen);
  const id = React.useId();
  return {
    open,
    setOpen,
    toggle: {
      "aria-expanded": open,
      // Only while the content exists: a reference must resolve.
      "aria-controls": open ? id : undefined,
      onClick: () => setOpen(!open),
    },
    region: { id },
  };
}
