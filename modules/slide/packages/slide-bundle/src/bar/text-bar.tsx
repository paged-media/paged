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

// What the bar has for a slide's text beside the host's font, size, colour
// and alignment (slide ADR 730): a size larger or smaller, bold, italic and
// underline, bullets and numbering, and the line spacing. They are the
// shared text verbs (`@paged-media/helpers`), which Word's bar and the menus
// run as well, each in turn with the typing.

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
  Disposable,
  PropertyPath,
} from "@paged-media/plugin-api";
import {
  lineSpacingOf,
  runTextVerb,
  TEXT_VERB_STATE_PATHS,
  textVerbState,
  type TextRead as Read,
  type TextVerb,
} from "@paged-media/helpers";
import {
  BarJoined,
  BarToggle,
  FieldSelect,
  keepFieldKeys,
} from "@paged-media/panel-kit";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { formatFixed, t, useStrings } from "@paged-media/strings";
import type { ReactNode } from "react";

import { TEXT_BAR as M } from "../messages.js";

const NS = "media.paged.slide.bar.text";
/** The host's context of a caret or a range, and its group of the size. */
const TEXT = "paged.layout.text";
const SIZE_GROUP = "paged.layout.sizeLeading";

const PATHS = [
  ...TEXT_VERB_STATE_PATHS,
  "characterFontSize",
  "characterLeading",
] as const satisfies readonly PropertyPath[];

type Format = Partial<Record<(typeof PATHS)[number], Read<unknown>>>;

/** The selected text's format, read again as it changes. */
export class TextFormat implements Disposable {
  private format: Format = {};
  private asked = 0;
  private waiting = false;
  private readonly listeners = new Set<() => void>();
  private readonly subs: Disposable[];

  constructor(private readonly host: BundleHost) {
    this.subs = [
      host.text.onDidChangeSelection(() => this.refresh()),
      host.document.onDidChange(() => this.refresh()),
    ];
    this.refresh();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  get(): Format {
    return this.format;
  }

  /** Run a verb of the shared ones, in turn with what is typed. */
  async run(verb: TextVerb): Promise<void> {
    const { text, log } = this.host;
    // Through the turn's own host: what comes too late is not written.
    const out = await text.inTurn((turn) =>
      runTextVerb(
        {
          read: async (path) =>
            read(
              (await turn.text.properties([path as PropertyPath]))?.[
                path as PropertyPath
              ],
            ),
          format: (writes) => turn.text.format(writes as never),
        },
        verb,
      ),
    );
    if (out && !out.applied && out.error) {
      log.warn(`paged.slide: ${out.error}`);
    }
    this.refresh();
  }

  dispose(): void {
    for (const sub of this.subs) sub.dispose();
    this.listeners.clear();
  }

  /** One read for the changes of a moment. */
  private refresh(): void {
    if (this.waiting) return;
    this.waiting = true;
    setTimeout(() => {
      this.waiting = false;
      void this.readFormat();
    }, 0);
  }

  private async readFormat(): Promise<void> {
    const mine = ++this.asked;
    const props = this.host.text.selection()
      ? await this.host.text.properties([...PATHS]).catch(() => null)
      : null;
    if (mine !== this.asked) return;
    const next: Format = {};
    for (const path of PATHS) next[path] = read(props?.[path]);
    if (PATHS.every((path) => next[path] === this.format[path])) return;
    this.format = next;
    for (const listener of this.listeners) listener();
  }
}

const read = (
  p: { value: unknown } | "mixed" | null | undefined,
): Read<unknown> => (p === "mixed" ? "mixed" : (p?.value ?? null));

const SPACINGS = [
  [1, "lineSpacing1"],
  [1.5, "lineSpacing15"],
  [2, "lineSpacing2"],
] as const;

function textBar(format: TextFormat): {
  groups: ControlGroupContribution[];
  controls: ControlContribution[];
} {
  const contexts = [TEXT];

  function Verb(p: { verb: TextVerb; label: string; children: ReactNode }) {
    const live = useLive(format, subscribeOf);
    const on = textVerbState(p.verb, (path) => live.get()[path] ?? null);
    return (
      <BarToggle
        data-slide-text={p.verb}
        label={p.label}
        on={on === null ? undefined : on === true}
        onClick={() => void format.run(p.verb)}
      >
        {p.children}
      </BarToggle>
    );
  }

  function Steps(_props: ControlProps) {
    const strings = useStrings();
    return (
      <BarJoined label={strings.t(M.steps)}>
        <Verb verb="growFont" label={strings.t(M.larger)}>
          <span style={{ fontSize: 16 }}>A</span>
        </Verb>
        <Verb verb="shrinkFont" label={strings.t(M.smaller)}>
          <span style={{ fontSize: 11 }}>A</span>
        </Verb>
      </BarJoined>
    );
  }

  function Emphasis(_props: ControlProps) {
    const strings = useStrings();
    return (
      <BarJoined label={strings.t(M.emphasis)}>
        <Verb verb="bold" label={strings.t(M.bold)}>
          <b>B</b>
        </Verb>
        <Verb verb="italic" label={strings.t(M.italic)}>
          <i style={{ fontFamily: "serif" }}>I</i>
        </Verb>
        <Verb verb="underline" label={strings.t(M.underline)}>
          <u>U</u>
        </Verb>
      </BarJoined>
    );
  }

  function Lists(_props: ControlProps) {
    const strings = useStrings();
    return (
      <BarJoined label={strings.t(M.lists)}>
        <Verb verb="bullets" label={strings.t(M.bullets)}>
          <span>•≡</span>
        </Verb>
        <Verb verb="numbering" label={strings.t(M.numbering)}>
          <span>1≡</span>
        </Verb>
      </BarJoined>
    );
  }

  function LineSpacing(_props: ControlProps) {
    const strings = useStrings();
    const live = useLive(format, subscribeOf);
    const now = lineSpacingOf(
      live.get().characterLeading as Read<number>,
      live.get().characterFontSize as Read<number>,
    );
    return (
      <FieldSelect
        data-slide-text="lineSpacing"
        aria-label={strings.t(M.lineSpacing)}
        value={now === null ? "" : String(now)}
        onChange={(e) => {
          const to = SPACINGS.find(([n]) => String(n) === e.target.value);
          if (to) void format.run(to[1]);
        }}
        onKeyDown={keepFieldKeys}
        className="pg-select"
        style={{ flexShrink: 0, width: 72 }}
      >
        {now === null && (
          <option value="" disabled>
            —
          </option>
        )}
        {SPACINGS.map(([n]) => (
          <option key={n} value={String(n)}>
            {formatFixed(n, 1)}
          </option>
        ))}
      </FieldSelect>
    );
  }

  const group = (
    id: string,
    label: string,
    order: number,
    priority: number,
  ): ControlGroupContribution => ({
    id: `${NS}.${id}`,
    label,
    contexts,
    order,
    priority,
  });
  const control = (
    id: string,
    label: string,
    to: string,
    render: ControlContribution["render"],
    minWidth: number,
  ): ControlContribution => ({
    id: `${NS}.${id}`,
    label,
    contexts,
    group: to,
    type: "custom",
    render,
    minWidth,
  });
  return {
    groups: [
      group("emphasis", t(M.emphasis), 32, 88),
      group("lists", t(M.lists), 34, 78),
      group("spacing", t(M.lineSpacing), 55, 60),
    ],
    controls: [
      control("steps", t(M.steps), SIZE_GROUP, Steps, 68),
      control("emphasis", t(M.emphasis), `${NS}.emphasis`, Emphasis, 100),
      control("lists", t(M.lists), `${NS}.lists`, Lists, 68),
      control("spacing", t(M.lineSpacing), `${NS}.spacing`, LineSpacing, 76),
    ],
  };
}

/** The text's part of the bar in an application of decks; nothing on a host
 *  that formats no text. */
export function contributeTextBar(host: BundleHost): Disposable {
  if (
    !host.supports("contribute.control@1") ||
    !host.supports("text.format@1") ||
    !host.supports("text.selection@1")
  )
    return { dispose() {} };
  const format = new TextFormat(host);
  const bar = textBar(format);
  const handles: Disposable[] = [
    format,
    ...bar.groups.map((g) => host.contribute.controlGroup(g)),
    ...bar.controls.map((c) => host.contribute.control(c)),
  ];
  return {
    dispose() {
      for (const h of handles.splice(0).reverse()) h.dispose();
    },
  };
}
