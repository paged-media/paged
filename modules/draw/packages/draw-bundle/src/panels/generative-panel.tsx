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

// The GENERATIVE panel (WP8.3, draw ADR 369): the prompt field the two
// generative commands need (the contract has no modal dialog door; the
// menu rows "Text to vector…" and "Generative recolor…" raise this panel).
//   · TEXT TO VECTOR — what to draw, and by which route: the Claude agent
//     writes an SVG that the engine imports, or a generated picture is
//     traced;
//   · GENERATIVE RECOLOR — how to recolour the selection; the agent answers
//     with a colour map that Recolor Artwork applies.
// Each button runs the command with the prompt, so the panel adds no logic
// of its own, and a refusal (no agent, no model) is shown as the host said
// it. One undo step per click (two for the picture route: place, trace).
//
// Direct Layout 24.12: the two are tabs, and each says where its data
// goes. Every route names its way beside its choice (Claude through the
// editor's proxy, or the image model on this device); Recolor lists the
// swatch ids, names, values and use counts it would send, before sending.
// When the picture route placed its picture and the trace failed, the
// result says so step by step and offers Retry trace (the same picture),
// Keep image and Remove placed image.

import type { BundleHost, PanelProps } from "@paged-media/plugin-api";
import {
  About,
  ChoiceGroup,
  ChoiceRow,
  color,
  FieldTextarea,
  font,
  Refusal,
  Tab,
  TabList,
  TabPanel,
  useActionFeedback,
} from "@paged-media/panel-kit";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import * as React from "react";

import {
  applyGenerativeRecolor,
  applyTextToVector,
  type GenerativeOutcome,
  type GenerativeRoute,
} from "../commands/generative";
import {
  pageNameOf,
  recolorDisclosure,
  removePlacedPicture,
  retryPlacedTrace,
  type RecolorDisclosureRow,
} from "../commands/generative-result";
import { PanelIntro } from "./panel-parts";

const M = defineMessages("draw.generativePanel", {
  title: "Generative",
  summary:
    "Draw from a prompt: the Claude agent writes vector artwork, or recolors the selection. Nothing is drawn until you press the button.",
  tasks: "Generative tasks",
  textToVector: "Text to vector",
  recolorTab: "Recolor",
  subject: "Prompt",
  subjectHint: "A lighthouse on a cliff at dusk",
  route: "Route",
  routeAuto: "Automatic",
  routeAgent: "Claude writes an SVG",
  routeImage: "Local image + trace",
  routeAutoWay:
    "Claude first, through the editor's proxy; if that fails, the image model on this device.",
  routeAgentWay: "Through the editor's proxy · The prompt is sent to Claude.",
  routeImageWay: "On this device · The prompt stays on this device.",
  draw: "Draw",
  result: "Result",
  stepPlace: "Place image",
  stepTrace: "Trace outlines",
  complete: "Complete",
  failed: "Failed",
  alreadyPlacedOn:
    "The image is already on page {page}. Retry tracing to use the same picture.",
  alreadyPlaced:
    "The image is already placed. Retry tracing to use the same picture.",
  removePlaced: "Remove placed image",
  keepImage: "Keep image",
  retryTrace: "Retry trace",
  recolor: "Generative recolor",
  wish: "How to recolor the selection",
  wishHint: "Warm autumn colors, keep the outlines dark",
  sends: "Sent to Claude through the editor's proxy",
  sendsWhat:
    "Your prompt and, for each color of the selection, its swatch id, name, value and use count:",
  sendsNothing: "The selection carries no color to recolor.",
  uses: "{count, plural, one {# use} other {# uses}}",
  apply: "Recolor",
  working: "Working…",
  note: "Route one sends your prompt, and the list of the selection's colors for a recolor, to Claude through the editor's proxy. The picture route runs the local image model and never leaves this machine. Both are one undo step, except tracing a picture, which is two.",
});

export const GENERATIVE_PANEL_NOTE = M.note;

const ROUTES: readonly {
  id: GenerativeRoute;
  label: string;
  way: string;
}[] = [
  { id: "auto", label: M.routeAuto, way: M.routeAutoWay },
  { id: "agent", label: M.routeAgent, way: M.routeAgentWay },
  { id: "image", label: M.routeImage, way: M.routeImageWay },
];

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "2px 0",
  font: `12px ${font.sans}`,
};
const tabStyle = (on: boolean): React.CSSProperties => ({
  border: "none",
  background: "none",
  cursor: "pointer",
  padding: "0 4px",
  font: `12px ${font.sans}`,
  fontWeight: on ? 600 : 400,
  color: color.fg,
});
const wayStyle: React.CSSProperties = {
  font: `11px ${font.sans}`,
  opacity: 0.7,
  paddingLeft: 18,
};

type Task = "vector" | "recolor";

/** The picture route's run, step by step. */
interface PictureResult {
  outcome: GenerativeOutcome;
  page: string | null;
}

export function makeGenerativePanel(host: BundleHost): {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: "right";
} {
  const Component: React.FC<PanelProps> = () => {
    const s = useStrings();
    const [task, setTask] = React.useState<Task>("vector");
    const [subject, setSubject] = React.useState("");
    const [wish, setWish] = React.useState("");
    const [route, setRoute] = React.useState<GenerativeRoute>("auto");
    const [busy, setBusy] = React.useState<
      "draw" | "recolor" | "retry" | "remove" | null
    >(null);
    const [result, setResult] = React.useState<PictureResult | null>(null);
    const [sent, setSent] = React.useState<RecolorDisclosureRow[] | null>(null);
    const { refusal, run } = useActionFeedback(
      host,
      () => undefined,
      "draw generative",
    );
    const go = (
      which: "draw" | "recolor" | "retry" | "remove",
      work: () => Promise<unknown>,
    ) => {
      setBusy(which);
      void run(work).finally(() => setBusy(null));
    };
    /** Keep what a picture-route run left: the steps and the page. */
    const settle = async (out: GenerativeOutcome) => {
      if (out.route !== "image") {
        setResult(null);
        return;
      }
      const page = out.placed
        ? await pageNameOf(host, out.placed.pageId)
        : null;
      setResult({ outcome: out, page });
    };

    // The Recolor tab discloses what it would send: read when the tab is
    // shown and again when the selection changes while it is.
    React.useEffect(() => {
      if (task !== "recolor") return;
      let live = true;
      const read = () =>
        void recolorDisclosure(host)
          .catch(() => [])
          .then((rows) => {
            if (live) setSent(rows);
          });
      read();
      const sub = host.selection.onDidChange(read);
      return () => {
        live = false;
        sub.dispose();
      };
    }, [task]);

    const placed = result?.outcome.placed ?? null;
    const traced = result !== null && result.outcome.applied;
    const vectorView = (
      <>
        <FieldTextarea
          aria-label={s.t(M.subject)}
          style={{ width: "100%" }}
          rows={3}
          data-draw-generative-subject
          value={subject}
          placeholder={s.t(M.subjectHint)}
          onChange={(e) => setSubject(e.target.value)}
        />
        <ChoiceGroup label={s.t(M.route)} data-draw-generative-route={route}>
          {ROUTES.map((r) => (
            <ChoiceRow
              key={r.id}
              checked={route === r.id}
              data-draw-generative-route-option={r.id}
              onChoose={() => setRoute(r.id)}
            >
              <div>
                <div style={{ fontWeight: route === r.id ? 600 : 400 }}>
                  {s.t(r.label)}
                </div>
                <div style={wayStyle} data-draw-generative-route-way={r.id}>
                  {s.t(r.way)}
                </div>
              </div>
            </ChoiceRow>
          ))}
        </ChoiceGroup>
        <button
          type="button"
          data-draw-generative-draw
          disabled={busy !== null || subject.trim() === ""}
          onClick={() =>
            go("draw", async () => {
              setResult(null);
              await settle(
                await applyTextToVector(host, { prompt: subject, route }),
              );
            })
          }
        >
          {s.t(busy === "draw" ? M.working : M.draw)}
        </button>
        {result && (
          <div data-draw-generative-result={traced ? "complete" : "failed"}>
            <div style={{ ...rowStyle, fontWeight: 600 }}>{s.t(M.result)}</div>
            {[
              [M.stepPlace, true],
              [M.stepTrace, traced],
            ].map(([label, ok], k) => (
              <div
                key={k}
                style={rowStyle}
                data-draw-generative-step={k + 1}
                data-state={ok ? "complete" : "failed"}
              >
                {k + 1} · {s.t(label as string)} ·{" "}
                {s.t(ok ? M.complete : M.failed)}
              </div>
            ))}
            {placed && (
              <>
                <div style={{ ...rowStyle, opacity: 0.8 }}>
                  {result.page
                    ? s.t(M.alreadyPlacedOn, { page: result.page })
                    : s.t(M.alreadyPlaced)}
                </div>
                <div style={{ ...rowStyle, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    data-draw-generative-remove-placed
                    disabled={busy !== null}
                    onClick={() =>
                      go("remove", async () => {
                        if (await removePlacedPicture(host, placed))
                          setResult(null);
                      })
                    }
                  >
                    {s.t(M.removePlaced)}
                  </button>
                  <button
                    type="button"
                    data-draw-generative-keep-image
                    disabled={busy !== null}
                    onClick={() => setResult(null)}
                  >
                    {s.t(M.keepImage)}
                  </button>
                  <button
                    type="button"
                    data-draw-generative-retry-trace
                    disabled={busy !== null}
                    onClick={() =>
                      go("retry", async () =>
                        settle(await retryPlacedTrace(host, placed)),
                      )
                    }
                  >
                    {s.t(busy === "retry" ? M.working : M.retryTrace)}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </>
    );

    const recolorView = (
      <>
        <FieldTextarea
          aria-label={s.t(M.wish)}
          style={{ width: "100%" }}
          rows={3}
          data-draw-generative-wish
          value={wish}
          placeholder={s.t(M.wishHint)}
          onChange={(e) => setWish(e.target.value)}
        />
        <div data-draw-generative-recolor-disclosure>
          <div style={{ ...rowStyle, fontWeight: 600 }}>{s.t(M.sends)}</div>
          {sent !== null && sent.length === 0 ? (
            <div style={{ ...rowStyle, opacity: 0.7 }}>
              {s.t(M.sendsNothing)}
            </div>
          ) : (
            <>
              <div style={{ ...rowStyle, opacity: 0.8 }}>
                {s.t(M.sendsWhat)}
              </div>
              {(sent ?? []).map((c) => (
                <div
                  key={c.ref}
                  style={rowStyle}
                  data-draw-generative-sends={c.ref}
                >
                  <span
                    aria-hidden
                    style={{
                      width: 10,
                      height: 10,
                      background: c.hex,
                      border: `1px solid ${color.border}`,
                    }}
                  />
                  <span style={{ flex: 1 }}>
                    {c.ref} · {c.name} · {c.hex}
                  </span>
                  <span style={{ opacity: 0.7 }}>
                    {s.t(M.uses, { count: c.uses })}
                  </span>
                </div>
              ))}
            </>
          )}
        </div>
        <button
          type="button"
          data-draw-generative-recolor
          disabled={busy !== null || wish.trim() === ""}
          onClick={() =>
            go("recolor", () => applyGenerativeRecolor(host, { prompt: wish }))
          }
        >
          {s.t(busy === "recolor" ? M.working : M.apply)}
        </button>
      </>
    );

    return (
      <div style={{ padding: 12 }} data-draw-generative-panel={busy ?? "idle"}>
        <PanelIntro
          summary={s.t(M.summary)}
          attr="data-draw-generative-intro"
        />
        <TabList label={s.t(M.tasks)} style={{ ...rowStyle, paddingTop: 6 }}>
          {(
            [
              ["vector", M.textToVector],
              ["recolor", M.recolorTab],
            ] as const
          ).map(([k, label]) => (
            <Tab
              key={k}
              selected={task === k}
              style={tabStyle(task === k)}
              data-draw-generative-tab={k}
              onClick={() => setTask(k)}
            >
              {s.t(label)}
            </Tab>
          ))}
        </TabList>
        <TabPanel selected={task === "vector"}>{vectorView}</TabPanel>
        <TabPanel selected={task === "recolor"}>{recolorView}</TabPanel>
        <Refusal text={refusal} />
        <About attr="data-draw-generative-note">
          {s.t(GENERATIVE_PANEL_NOTE)}
        </About>
      </div>
    );
  };
  return { title: t(M.title), component: Component, defaultDock: "right" };
}
