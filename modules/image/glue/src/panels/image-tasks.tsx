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

// THE IMAGE PANEL'S TASKS (Direct Layout 25.01): Adjust, Layers, Select,
// Retouch and Output, one at a time, with a search across all five. All
// tasks (every section, as the panel was before) is the starting choice,
// so automation that reaches a section without choosing a task first
// still finds it. The
// panel's sections are wrapped in `TaskSection`s; a section outside the
// chosen task (or the search's matches) is hidden, never unmounted, so
// every section keeps its own state (a dragged curve point, an open
// disclosure) while another task is shown. Each task keeps its own scroll
// position. The target line says what the next edit lands on: the
// image, the layer and whether its pixels or its mask, the selection and
// the zoom.

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { defineMessages, t } from "@paged-media/strings";
import {
  FieldInput,
  FieldSelect,
  Tab,
  TabList,
  space,
  useContainerWidth,
} from "@paged-media/panel-kit";

import type { LayerStackInfo, SelectionStats } from "../engine";
import { note, row } from "./sections/styles";

export type ImageTask =
  "all" | "adjust" | "layers" | "select" | "retouch" | "output";

export const IMAGE_TASKS: readonly ImageTask[] = [
  "all",
  "adjust",
  "layers",
  "select",
  "retouch",
  "output",
];

const M = defineMessages("image.tasks", {
  all: "All tasks",
  adjust: "Adjust",
  layers: "Layers",
  select: "Select",
  retouch: "Retouch",
  output: "Output",
  task: "Task",
  tasks: "Image tasks",
  find: "Find an adjustment or tool",
  noMatch: "Nothing matches “{query}”.",
  pixels: "Pixels",
  mask: "Layer mask",
  filterMask: "Filter mask",
  selected: "{percent}% selected",
  zoom: "{percent}% zoom",
  point: "Input {input} · Output {output}",
});

const LABEL: Record<ImageTask, (typeof M)[keyof typeof M]> = {
  all: M.all,
  adjust: M.adjust,
  layers: M.layers,
  select: M.select,
  retouch: M.retouch,
  output: M.output,
};

/** Below this width the task tabs give way to a Task chooser. */
const NARROW_IMAGE_PANEL = 360;

interface TaskView {
  task: ImageTask;
  /** The sections the search matched; null without a search. */
  matches: ReadonlySet<string> | null;
}

const TaskContext = createContext<TaskView>({ task: "all", matches: null });

export const TaskProvider = TaskContext.Provider;

/** A run of the panel's sections that belongs to one task. */
export function TaskSection({
  id,
  task,
  children,
}: {
  id: string;
  task: Exclude<ImageTask, "all">;
  children: ReactNode;
}) {
  const view = useContext(TaskContext);
  const shown = view.matches
    ? view.matches.has(id)
    : view.task === "all" || view.task === task;
  return (
    <div hidden={!shown} data-image-task-section={id} data-image-task={task}>
      {children}
    </div>
  );
}

/** The element that scrolls the panel: the nearest ancestor that scrolls,
 *  else the document's. */
function scrollerOf(el: Element | null): Element | null {
  for (let a = el?.parentElement ?? null; a; a = a.parentElement) {
    const cs = getComputedStyle(a);
    const overflow = [
      cs.overflowY,
      cs.overflow,
      a.style.overflowY,
      a.style.overflow,
    ];
    if (overflow.some((o) => o === "auto" || o === "scroll")) return a;
  }
  return document.scrollingElement;
}

/** The panel's task state: the task, the search and each task's scroll. */
export function useImageTasks() {
  const [task, setTask] = useState<ImageTask>("all");
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<ReadonlySet<string> | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const scrolls = useRef(new Map<ImageTask, number>());
  // Each task comes back where it was left (a new one at the top).
  useLayoutEffect(() => {
    const scroller = scrollerOf(anchor.current);
    if (scroller) scroller.scrollTop = scrolls.current.get(task) ?? 0;
  }, [task]);
  const choose = (next: ImageTask) => {
    const scroller = scrollerOf(anchor.current);
    if (scroller) scrolls.current.set(task, scroller.scrollTop);
    setTask(next);
  };
  const find = (text: string) => {
    setQuery(text);
    const q = text.trim().toLowerCase();
    const root = anchor.current?.closest("[data-image-tasks-root]");
    if (!q || !root) {
      setMatches(null);
      return;
    }
    const found = new Set<string>();
    for (const el of root.querySelectorAll<HTMLElement>(
      "[data-image-task-section]",
    ))
      if ((el.textContent ?? "").toLowerCase().includes(q))
        found.add(el.dataset.imageTaskSection ?? "");
    setMatches(found);
  };
  return {
    view: { task, matches },
    chooser: { task, query, matches, anchor, choose, find },
  };
}

/** The task tabs (a Task chooser on a narrow dock) and the search. */
export function ImageTaskChooser({
  task,
  query,
  matches,
  anchor,
  choose,
  find,
}: ReturnType<typeof useImageTasks>["chooser"]) {
  const width = useContainerWidth(anchor);
  const narrow = width !== null && width < NARROW_IMAGE_PANEL;
  return (
    <div ref={anchor} data-image-tasks={task}>
      {narrow ? (
        <div style={row}>
          <span style={{ flex: 1 }}>{t(M.task)}</span>
          <FieldSelect
            aria-label={t(M.task)}
            value={task}
            data-image-task-choice
            onChange={(e) => choose(e.target.value as ImageTask)}
          >
            {IMAGE_TASKS.map((k) => (
              <option key={k} value={k}>
                {t(LABEL[k])}
              </option>
            ))}
          </FieldSelect>
        </div>
      ) : (
        <TabList
          label={t(M.tasks)}
          style={{ display: "flex", gap: space[1], flexWrap: "wrap" }}
        >
          {IMAGE_TASKS.map((k) => (
            <Tab
              key={k}
              selected={k === task}
              data-image-task-tab={k}
              onClick={() => choose(k)}
            >
              {t(LABEL[k])}
            </Tab>
          ))}
        </TabList>
      )}
      <FieldInput
        type="search"
        aria-label={t(M.find)}
        placeholder={t(M.find)}
        value={query}
        data-image-task-find
        style={{ width: "100%", boxSizing: "border-box", marginTop: space[1] }}
        onChange={(e) => find(e.target.value)}
      />
      {matches && matches.size === 0 ? (
        <div style={note} data-image-task-no-match>
          {t(M.noMatch, { query: query.trim() })}
        </div>
      ) : null}
    </div>
  );
}

/** How often the zoom is read: the host has no camera event. */
const ZOOM_POLL_MS = 250;

/** What the next edit lands on: image · layer · pixels or mask · the
 *  selection · the zoom. */
export function ImageTargetLine({
  source,
  layers,
  selection,
  zoom,
}: {
  source: { name: string } | null;
  layers: LayerStackInfo;
  selection: SelectionStats | null;
  zoom?: () => number;
}) {
  const [scale, setScale] = useState(() => zoom?.() ?? null);
  useEffect(() => {
    if (!zoom) return;
    const timer = setInterval(() => setScale(zoom()), ZOOM_POLL_MS);
    return () => clearInterval(timer);
  }, [zoom]);
  if (!source) return null;
  const layer = layers.layers[layers.active] ?? null;
  const parts = [
    source.name,
    layer?.name ?? null,
    layer
      ? t(
          layers.filterMask
            ? M.filterMask
            : layers.editTarget === "mask"
              ? M.mask
              : M.pixels,
        )
      : null,
    selection
      ? t(M.selected, { percent: Math.round(selection.coverage * 100) })
      : null,
    scale !== null ? t(M.zoom, { percent: Math.round(scale * 100) }) : null,
  ].filter((x): x is string => x !== null);
  return (
    <div style={{ ...note, opacity: 1 }} data-image-target-line>
      {parts.join(" · ")}
    </div>
  );
}

/** The curve's inner points in levels (0–255): "Input 167 · Output 206". */
export function CurvePointReadout({
  points,
}: {
  points: ReadonlyArray<readonly [number, number]>;
}) {
  const inner = points.slice(1, -1);
  if (inner.length === 0) return null;
  return (
    <div style={note} data-image-curve-points>
      {inner
        .map(([x, y]) =>
          t(M.point, {
            input: Math.round(x * 255),
            output: Math.round(y * 255),
          }),
        )
        .join("; ")}
    </div>
  );
}
