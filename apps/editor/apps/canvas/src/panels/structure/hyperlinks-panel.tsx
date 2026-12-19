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

// Hyperlinks (Direct Layout 20.04), a member of the References family.
//
// Every link with where it goes, in words: an address, a page by its
// folio, a text anchor. A link is made from the selected words (their text
// seeds it) to a web address or a page. Choosing a link shows the links
// that share its destination and changes it: this link only by default, or
// every link to the same place in one step. An address is checked locally
// as it is typed; nothing is requested, so the panel says the format is
// valid and that the site has not been checked. Open site is the only way
// the panel leaves the editor, and only on a click.
//
// A link to a text anchor is listed and can be sent elsewhere, but not made
// or re-aimed at an anchor here: `insertHyperlink` and `editHyperlink` take
// an address or a page, so that choice states the reason instead.

import { useEffect, useState } from "react";

import {
  ListRows,
  useCanvasClient,
  useCollectionRead,
  useContentSelection,
} from "@paged-media/shell";
import type {
  HyperlinkSummary,
  Mutation,
  PageSummary,
} from "@paged-media/client";
import { refusalText } from "@paged-media/panel-kit";
import { KitSelect } from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";
import { M as PANEL_TITLES } from "../panel-titles";

import { FamilyTabs } from "../panel-family";
import { REFERENCE_PANELS, REFERENCES_FAMILY } from "./references/family";
import {
  checkAddress,
  hyperlinkDestination,
  hyperlinkName,
  linkKind,
  sameDestination,
  type LinkKind,
} from "./references/hyperlink-model";
import {
  readSelectedWords,
  type SelectedWords,
} from "./references/selected-words";
import {
  button,
  field,
  folioOf,
  heading,
  line,
  Outcome,
  ReadStates,
  Reason,
  section,
} from "./references/shared";

export { hyperlinkDestination, hyperlinkName };

const M = defineMessages("app.hyperlinksPanel", {
  loading: "Loading hyperlinks…",
  failed: "The hyperlinks could not be read.",
  empty: "No hyperlinks in this document.",
  newLink: "Link the selected words",
  linkText: "Link text: “{text}”",
  selectWords: "Select words in a text frame to make a link from them.",
  kind: "Goes to",
  kindUrl: "Web address",
  kindPage: "Page",
  kindAnchor: "Anchor",
  anchorGated:
    "A link to a text anchor cannot be made here yet: the engine has no operation that aims a link at an anchor.",
  address: "Address",
  create: "Create link",
  created: "The link was made.",
  sameCount:
    "{count, plural, one {No other link goes here.} other {# links go to the same place:}}",
  linksHere: "{count, plural, one {# link} other {# links}}",
  thisLinkOnly: "This link only",
  allLinks:
    "{count, plural, one {The link to this place} other {All # links to this place}}",
  update: "Update link",
  updated: "The link was updated.",
  openSite: "Open site",
  delete: "Delete link",
  deleted: "The link was deleted.",
  anchorHere: "Goes to a text anchor.",
});

/** One engine change (or a batch of them as one undo step); the
 *  engine's refusal in words, or null. */
async function apply(
  client: ReturnType<typeof useCanvasClient>,
  ops: Mutation[],
): Promise<string | null> {
  if (ops.length === 0) return null;
  const mutation =
    ops.length === 1
      ? ops[0]
      : ({ op: "batch", args: { ops } } as unknown as Mutation);
  const reply = await client.mutate(mutation);
  return reply.kind === "mutationFailed"
    ? refusalText(reply.payload.error, "Hyperlink")
    : null;
}

interface Destination {
  kind: LinkKind;
  address: string;
  page: string;
}

/** Where a link goes: the kind, then its address or its page. */
function DestinationFields({
  value,
  onChange,
  pages,
}: {
  value: Destination;
  onChange: (next: Destination) => void;
  pages: readonly PageSummary[];
}) {
  const strings = useStrings();
  const check = checkAddress(value.address);
  return (
    <>
      <label className="text-xs text-muted-foreground flex items-center gap-2">
        {strings.t(M.kind)}
        <KitSelect
          value={value.kind}
          onChange={(e) =>
            onChange({ ...value, kind: e.target.value as LinkKind })
          }
          data-link-kind
        >
          <option value="url">{strings.t(M.kindUrl)}</option>
          <option value="page">{strings.t(M.kindPage)}</option>
          <option value="anchor" disabled>
            {strings.t(M.kindAnchor)}
          </option>
        </KitSelect>
      </label>
      <Reason attr="data-anchor-gated">{strings.t(M.anchorGated)}</Reason>
      {value.kind === "url" ? (
        <>
          <input
            className={field}
            style={line}
            aria-label={strings.t(M.address)}
            placeholder="https://"
            value={value.address}
            onChange={(e) => onChange({ ...value, address: e.target.value })}
            spellCheck={false}
            data-link-address
          />
          {value.address.trim() !== "" && (
            <div
              className={`text-[11px] ${check.ok ? "text-muted-foreground" : ""}`}
              style={check.ok ? undefined : { color: "var(--status-error-fg)" }}
              data-address-check={check.ok ? "valid" : "invalid"}
            >
              {check.message}
            </div>
          )}
        </>
      ) : value.kind === "page" ? (
        <label className="text-xs text-muted-foreground flex items-center gap-2">
          {strings.t(M.kindPage)}
          <KitSelect
            value={value.page}
            onChange={(e) => onChange({ ...value, page: e.target.value })}
            data-link-page
          >
            {pages.map((p) => (
              <option key={p.selfId} value={p.selfId}>
                {folioOf(p)}
              </option>
            ))}
          </KitSelect>
        </label>
      ) : null}
    </>
  );
}

/** `d` with its page defaulting to the first page (the select shows it). */
function withPage(d: Destination, pages: readonly PageSummary[]): Destination {
  return d.page !== "" ? d : { ...d, page: pages[0]?.selfId ?? "" };
}

type Report = (outcome: { ok: boolean; text: string }) => void;

/** Is `d` a destination the engine can take? */
function ready(d: Destination): boolean {
  if (d.kind === "url") return checkAddress(d.address).ok;
  return d.kind === "page" && d.page !== "";
}

/** `d` as the `url` / `page` arguments of the link ops. */
function target(d: Destination): { url: string; page?: string } {
  return d.kind === "page"
    ? { url: "", page: d.page }
    : { url: checkAddress(d.address).address };
}

/** Make a link of the selected words. */
function NewLink({
  pages,
  onOutcome,
}: {
  pages: readonly PageSummary[];
  onOutcome: Report;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const { contentSelection } = useContentSelection();
  const span =
    contentSelection &&
    !contentSelection.cell &&
    contentSelection.end !== contentSelection.start
      ? {
          storyId: contentSelection.storyId,
          start: Math.min(contentSelection.start, contentSelection.end),
          end: Math.max(contentSelection.start, contentSelection.end),
        }
      : null;
  const spanKey = span ? `${span.storyId}:${span.start}:${span.end}` : "";
  const [words, setWords] = useState<{
    key: string;
    words: SelectedWords;
  } | null>(null);
  const [draft, setDest] = useState<Destination>({
    kind: "url",
    address: "",
    page: "",
  });
  const dest = withPage(draft, pages);
  useEffect(() => {
    if (!spanKey) return;
    const [storyId, start, end] = spanKey.split(":");
    let live = true;
    void readSelectedWords(client, {
      storyId: storyId!,
      start: Number(start),
      end: Number(end),
    })
      .then((w) => {
        if (live && w) setWords({ key: spanKey, words: w });
      })
      .catch(() => {
        // The story cannot be read: no seed, and Create stays off.
      });
    return () => {
      live = false;
    };
  }, [client, spanKey]);
  const seeded = words !== null && words.key === spanKey ? words.words : null;
  const create = async () => {
    if (!seeded) return;
    const refusal = await apply(client, [
      {
        op: "insertHyperlink",
        args: {
          storyId: seeded.storyId,
          start: seeded.start,
          end: seeded.end,
          ...target(dest),
        },
      } as Mutation,
    ]);
    onOutcome(
      refusal
        ? { ok: false, text: refusal }
        : { ok: true, text: strings.t(M.created) },
    );
    if (!refusal) setDest({ ...draft, address: "" });
  };
  return (
    <div className={section} style={line} data-new-link>
      <div className={heading}>{strings.t(M.newLink)}</div>
      {span === null ? (
        <Reason attr="data-select-words">{strings.t(M.selectWords)}</Reason>
      ) : (
        <>
          <div className="text-xs truncate" data-link-text>
            {seeded ? strings.t(M.linkText, { text: seeded.text }) : "…"}
          </div>
          <DestinationFields value={dest} onChange={setDest} pages={pages} />
          <button
            type="button"
            className={button}
            style={line}
            disabled={!seeded || !ready(dest)}
            onClick={() => void create()}
            data-create-link
          >
            {strings.t(M.create)}
          </button>
        </>
      )}
    </div>
  );
}

/** The chosen link: the links that share its destination, change it (this
 *  link only, or all of them), open its site, delete it. */
function LinkDetail({
  link,
  all,
  pages,
  onDeleted,
  onOutcome,
}: {
  link: HyperlinkSummary;
  all: readonly HyperlinkSummary[];
  pages: readonly PageSummary[];
  onDeleted: () => void;
  onOutcome: Report;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const group = sameDestination(link, all);
  const kind = linkKind(link);
  const [draft, setDest] = useState<Destination>(() => ({
    kind: kind === "page" ? "page" : "url",
    address: link.destinationUrl ?? "",
    page: link.destinationPage ?? "",
  }));
  const dest = withPage(draft, pages);
  const [scope, setScope] = useState<"one" | "all">("one");
  const check = checkAddress(dest.address);
  const site =
    dest.kind === "url" && check.ok && /^https?:/i.test(check.address)
      ? check.address
      : null;
  const changed =
    dest.kind === "url"
      ? check.address !== (link.destinationUrl ?? "")
      : dest.page !== (link.destinationPage ?? "");
  const report = (refusal: string | null, done: string) =>
    onOutcome(
      refusal ? { ok: false, text: refusal } : { ok: true, text: done },
    );
  const update = async () => {
    const links = scope === "all" ? group : [link];
    const to = target(dest);
    const refusal = await apply(
      client,
      links.map(
        (l) =>
          ({
            op: "editHyperlink",
            args: {
              hyperlinkId: l.selfId,
              ...(to.page ? { page: to.page } : { url: to.url }),
            },
          }) as Mutation,
      ),
    );
    report(refusal, strings.t(M.updated));
  };
  const remove = async () => {
    const refusal = await apply(client, [
      { op: "deleteHyperlink", args: { hyperlinkId: link.selfId } } as Mutation,
    ]);
    report(refusal, strings.t(M.deleted));
    if (!refusal) onDeleted();
  };
  return (
    <div className={section} style={line} data-link-detail={link.selfId}>
      <div className={heading}>
        {hyperlinkName(
          link,
          all.findIndex((l) => l.selfId === link.selfId),
        )}
      </div>
      {kind === "anchor" && (
        <div className="text-xs text-muted-foreground">
          {strings.t(M.anchorHere)}
        </div>
      )}
      <div className="text-xs" data-same-destination={group.length}>
        {strings.t(M.sameCount, { count: group.length })}
        {group.length > 1 && (
          <ul className="list-disc pl-4 mt-1">
            {group.map((g) => (
              <li key={g.selfId} data-same-destination-link={g.selfId}>
                {hyperlinkName(
                  g,
                  all.findIndex((l) => l.selfId === g.selfId),
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <DestinationFields value={dest} onChange={setDest} pages={pages} />
      {group.length > 1 && (
        <div className="flex flex-col gap-1 text-xs" data-change-scope={scope}>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={`scope-${link.selfId}`}
              checked={scope === "one"}
              onChange={() => setScope("one")}
              data-scope-one
            />
            {strings.t(M.thisLinkOnly)}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={`scope-${link.selfId}`}
              checked={scope === "all"}
              onChange={() => setScope("all")}
              data-scope-all
            />
            {strings.t(M.allLinks, { count: group.length })}
          </label>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={button}
          style={line}
          disabled={!ready(dest) || !changed}
          onClick={() => void update()}
          data-update-link
        >
          {strings.t(M.update)}
        </button>
        <button
          type="button"
          className={button}
          style={line}
          disabled={site === null}
          onClick={() => {
            if (site) window.open(site, "_blank", "noopener,noreferrer");
          }}
          data-open-site
        >
          {strings.t(M.openSite)}
        </button>
        <button
          type="button"
          className={button}
          style={line}
          onClick={() => void remove()}
          data-delete-link
        >
          {strings.t(M.delete)}
        </button>
      </div>
    </div>
  );
}

export function HyperlinksPanel() {
  const strings = useStrings();
  const read = useCollectionRead<HyperlinkSummary>("hyperlinks");
  const pagesRead = useCollectionRead<PageSummary>("pages");
  const pages = pagesRead.items ?? [];
  const [chosen, setChosen] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  return (
    <div className="flex flex-col">
      <FamilyTabs
        family={REFERENCES_FAMILY}
        current={REFERENCE_PANELS.hyperlinks}
      />
      <ReadStates
        read={read}
        panel="data-hyperlinks-panel"
        loading={strings.t(M.loading)}
        failed={strings.t(M.failed)}
      >
        {(items) => {
          const link = items.find((h) => h.selfId === chosen) ?? null;
          return (
            <div data-hyperlinks-panel="ready">
              {items.length === 0 ? (
                <div
                  className="p-3 text-xs text-muted-foreground"
                  data-empty-hyperlinks
                >
                  {strings.t(M.empty)}
                </div>
              ) : (
                <div data-hyperlink-list>
                  <ListRows
                    label={strings.t(PANEL_TITLES.hyperlinks)}
                    rows={items.map((h, i) => {
                      const name = hyperlinkName(h, i);
                      const to = hyperlinkDestination(h, pagesRead.items);
                      const shared = sameDestination(h, items).length;
                      const clipped =
                        to && to.length > 40 ? `${to.slice(0, 40)}…` : to;
                      return {
                        key: h.selfId,
                        icon: "panel-hyperlinks",
                        primary: name,
                        secondary: clipped
                          ? `→ ${clipped}${
                              shared > 1
                                ? ` · ${strings.t(M.linksHere, { count: shared })}`
                                : ""
                            }`
                          : undefined,
                        searchText: `${name} ${to ?? ""}`,
                        selected: h.selfId === chosen,
                        onClick: () =>
                          setChosen(h.selfId === chosen ? null : h.selfId),
                      };
                    })}
                  />
                </div>
              )}
              {link && (
                <LinkDetail
                  key={`${link.selfId}:${link.destination ?? ""}:${link.destinationUrl ?? ""}:${link.destinationPage ?? ""}`}
                  link={link}
                  all={items}
                  pages={pages}
                  onDeleted={() => setChosen(null)}
                  onOutcome={setOutcome}
                />
              )}
              <Outcome text={outcome?.text ?? null} ok={outcome?.ok ?? true} />
              <NewLink pages={pages} onOutcome={setOutcome} />
            </div>
          );
        }}
      </ReadStates>
    </div>
  );
}
