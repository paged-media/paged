// The lighting publication's product card for Repeat with data (engine ADR
// 1385): one card made of Data Merge placeholders, repeated once per record
// by `paged data compose`. Run on a blank document:
//
//   paged new --size a5 --out blank.paged
//   paged script blank.paged author-cards.js -o cards.paged
//   paged data compose cards.paged --group <printed id> --query lighting \
//     --source products=rows-v2.csv --columns 2 --column-gap 12 -o out.paged
//
// The card: a background with a hairline, a title frame one 12 pt line tall that grows to
// its text (auto-sizing height), and a price frame below it. No binding: the
// label on the background declares the source and the queries the
// composition reads. Prints the card's group address.

const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
const must = (ok, what) => {
  if (!ok) throw new Error(`author-cards.js: ${what} was refused`);
  return ok;
};
const pid = parse(paged.pages())[0].selfId;

// [top, left, bottom, right] in points.
const CARD = [72, 72, 132, 212];
const TITLE = [78, 78, 92, 206];
const PRICE = [98, 78, 112, 206];

const SOURCES = [
  {
    id: "products",
    kind: { kind: "file", format: "csv", name: "products.csv" },
    capability: "fs.read",
    refresh: { policy: "manual" },
  },
];
const QUERIES = [
  {
    id: "lighting",
    sql: "SELECT sku, name, category, price FROM products WHERE category = 'Lighting' ORDER BY sku",
    params: [],
    shape: { shape: "recordStream" },
    key: ["sku"],
  },
  {
    id: "catalogue",
    sql: "SELECT sku, name, category, price FROM products ORDER BY sku",
    params: [],
    shape: { shape: "recordStream" },
    key: ["sku"],
  },
];

function textFrame(bounds, text) {
  const before = new Set(parse(paged.stories()).map((s) => s.selfId));
  const frame = must(paged.insertTextFrame(pid, bounds), "insertTextFrame");
  const story = parse(paged.stories())
    .map((s) => s.selfId)
    .find((s) => !before.has(s));
  must(story, "the new frame's story");
  must(paged.insertText(story, 0, text) !== false, "insertText");
  return frame;
}

const card = must(paged.insertFrame(pid, CARD), "insertFrame");
must(paged.set(String(card), "frameStrokeWeight", 0.5), "frameStrokeWeight");
must(
  paged.set(String(card), "frameStrokeColor", "Color/Black"),
  "frameStrokeColor",
);
const title = textFrame(TITLE, "<<name>>");
must(
  paged.set(String(title), "textFrameAutoSizing", "HeightOnly"),
  "textFrameAutoSizing",
);
const price = textFrame(PRICE, "<<price>> EUR");
must(
  paged.setPluginMetadata(
    String(card),
    "x-paged:media.paged.data",
    JSON.stringify({
      v: 1,
      data: {
        oid: "pd-0000c001",
        bind: [],
        queries: QUERIES,
        sources: SOURCES,
      },
    }),
  ) !== false,
  "setPluginMetadata",
);
must(
  paged.createGroup([String(card), String(title), String(price)]),
  "createGroup",
);
console.log(parse(paged.query("group"))[0]);
