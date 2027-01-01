// What the pages show of a workbook the document had before (sheet ADR 543).
//
// A workbook that takes the place of another does not take over what the pages
// show of it: a placement names its workbook by number, and is live only while
// that is the one the document has. A relink makes it show the one there is.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";

import { parseBinding, type BindingData } from "../../sheet-host-model/src";

import type { FormerPlacement, SheetEngine } from "./engine";
import { stampedItems } from "./page-reads";

/** The items that carry this plugin's metadata, as read from the pages. */
export type Stamped = Awaited<ReturnType<typeof stampedItems>>;

/** Which placements a read of the pages takes, by their binding and the id of
 *  the item that carries it. */
export type Takes = (data: BindingData, id: string) => boolean;

/** The placements of the workbook `engine` holds. */
export function shownBy(engine: SheetEngine): Takes {
  const own = engine.workbook?.();
  return ({ workbook }) => workbook === own;
}

function bindingOf(value: string): BindingData | undefined {
  try {
    return parseBinding(JSON.parse(value))?.data;
  } catch {
    return undefined;
  }
}

/** What shows a workbook on a page, as `textFrame:<id>` or `group:<id>`. */
export interface PagePlacement {
  /** The item that carries the binding. */
  id: string;
  own: string;
  /** What it is on the page: its group, where it stands in one. */
  item: string;
  /** Of a workbook the document had before; null: of the one it has. */
  former: FormerPlacement | null;
}

/** What the pages show of the workbook, and of those before it. */
export async function pagePlacements(
  host: BundleHost,
  engine: SheetEngine,
  /** Read already; else the pages are read. */
  items?: Stamped,
): Promise<PagePlacement[]> {
  const found: PagePlacement[] = [];
  for (const { element, value, parent } of items ??
    (await stampedItems(host))) {
    const data = bindingOf(value);
    if (!data) continue;
    const group = parent?.id?.kind === "group" ? parent.id : null;
    const address = ({ kind, id }: ElementId) => `${kind}:${String(id)}`;
    found.push({
      id: String(element.id),
      own: address(element),
      item: address(group ?? element),
      former: engine.former?.(value) ?? null,
    });
  }
  return found;
}

/** What a relink did. */
export interface Relinked {
  /** What shows the workbook now, as `textFrame:<id>` or `group:<id>`. */
  relinked: string[];
  /** What stays as it is: the workbook does not have what it shows. */
  left: { item: string; sheet: string; chart?: number }[];
}
