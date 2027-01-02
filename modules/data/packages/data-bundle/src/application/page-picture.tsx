// Data Merge (campaign Wave 5; engine ADR 1350). The merge is the engine's:
// `doc.dataMerge({ records }, options)` on paged's object model (`host.model`,
// one `paged.*` run) reads the record TEMPLATE off its page, lays the records
// out with paged.data's planner (InDesign's Single / Multiple Record layout,
// verified against the recordings in conformance/indesign-merge), writes the
// pages, frames, text, formatting, images and labels as ONE batch (one undo
// step) and measures every merged text for overset. The command line
// (`paged data merge`), scripts and the servers merge through the same
// function (`paged-merge`), so there is one implementation.
//
// What stays here: handing the engine the query's records (data-js's
// `merge_records`) and the session's choices (the template page, the image
// placeholders, the labels and the mutations that clear an earlier run of the
// merge), and turning the engine's report into this bundle's `MergeResult`.
// The measure of placed text (data ADR 564: `storyFont`, `storyFaces`,
// `measureWords`) is the issues lane's, beside it.

// One page as a picture, drawn when it is first seen: a job may make many.

import { useEffect, useRef, useState, type ReactElement } from "react";

import type { PageId, RenderedPage } from "@paged-media/plugin-api";

import { paper } from "@paged-media/panel-kit";

import type { MadePage } from "./copy";

export type Draw = (
  page: PageId,
  widthPx: number,
) => Promise<RenderedPage | null>;

/** Seen once: near enough to the part of the list on screen. */
function useSeen(): [(at: HTMLElement | null) => void, boolean] {
  const [at, setAt] = useState<HTMLElement | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!at || seen) return;
    const watch = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setSeen(true),
      { rootMargin: "300px" },
    );
    watch.observe(at);
    return () => watch.disconnect();
  }, [at, seen]);
  return [setAt, seen];
}

export function PagePicture({
  page,
  draw,
  made,
  width,
  alt,
}: {
  page: MadePage;
  draw: Draw;
  /** Names the pages: a picture of other ones is drawn again. */
  made: number | string;
  /** How wide it is shown at most, CSS px. */
  width: number;
  alt: string;
}): ReactElement {
  const [place, seen] = useSeen();
  const [url, setUrl] = useState<string | null>(null);
  const drawing = useRef(draw);
  useEffect(() => {
    drawing.current = draw;
  });
  const { id, sizePt } = page;
  useEffect(() => {
    if (!seen) return;
    let left = false;
    let mine: string | null = null;
    const px = Math.round(width * Math.min(2, window.devicePixelRatio || 1));
    drawing.current(id, px).then(
      (picture) => {
        if (left || !picture) return;
        const bytes = new Uint8Array(picture.png);
        mine = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
        setUrl(mine);
      },
      // The pages were let go meanwhile.
      () => {},
    );
    return () => {
      left = true;
      // The picture shown stays until the next one is there.
      if (mine) setTimeout(URL.revokeObjectURL, 1000, mine);
    };
  }, [seen, made, id, width]);
  const [w, h] = sizePt;
  return (
    <div
      ref={place}
      data-data-page-picture={url ? "drawn" : "waiting"}
      style={{
        aspectRatio: `${w} / ${h}`,
        width: "100%",
        maxWidth: width,
        background: paper.surface,
        boxShadow: "0 1px 4px rgb(0 0 0 / 0.25)",
      }}
    >
      {url && (
        <img
          src={url}
          alt={alt}
          draggable={false}
          style={{ display: "block", width: "100%", height: "100%" }}
        />
      )}
    </div>
  );
}
