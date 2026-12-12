// The lighting publication's template: one page holding one product card,
// bound to the `lighting` query by paged.data's element labels
// (`x-paged:media.paged.data`, data ADR 559; read and applied headless by
// engine ADR 1014). Run on a blank document:
//
//   paged new --size a5 --out blank.paged
//   paged script blank.paged author.js -o template.paged
//
// The card: an artwork rectangle with an embedded picture (no image column
// exists), a one-line title frame too narrow for a long product name, and a
// price frame. The title and price frames each hold an instance of a text
// variable (`paged:title`, `paged:price`) that a variable binding of the
// same id writes, as the editor's record drop places them.

const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
const must = (ok, what) => {
  if (!ok) throw new Error(`author.js: ${what} was refused`);
  return ok;
};
const pid = parse(paged.pages())[0].selfId;

// [top, left, bottom, right] in points.
const ARTWORK = [72, 72, 192, 212];
const TITLE = [204, 72, 224, 212]; // 140 pt wide, one 12 pt line tall
const PRICE = [230, 72, 250, 212];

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
  },
];

/** A text frame and the story it made. */
function textFrame(bounds) {
  const before = new Set(parse(paged.stories()).map((s) => s.selfId));
  const frame = must(paged.insertTextFrame(pid, bounds), "insertTextFrame");
  const story = parse(paged.stories())
    .map((s) => s.selfId)
    .find((s) => !before.has(s));
  must(story, "the new frame's story");
  return { frame, story };
}

/** A slot: a text frame holding text variable `paged:<id>`, and the label
 *  that binds the variable to `expr` over the `lighting` query. */
function slot(id, oid, bounds, expr) {
  const { frame, story } = textFrame(bounds);
  must(
    paged.createTextVariable(`paged:${id}`, `<${id}>`),
    "createTextVariable",
  );
  must(
    paged.insertField(story, 0, {
      textVariable: { variableId: `dTextVariablenpaged:${id}` },
    }),
    "insertField",
  );
  const label = {
    v: 1,
    data: {
      oid,
      bind: [
        {
          id,
          kind: "variable",
          target: id,
          query: "lighting",
          expr,
          missing: { missing: "blank" },
        },
      ],
      queries: QUERIES,
      sources: SOURCES,
      extra: { [id]: { variable: id } },
    },
  };
  must(
    paged.setPluginMetadata(
      String(frame),
      "x-paged:media.paged.data",
      JSON.stringify(label),
    ) !== false,
    "setPluginMetadata",
  );
}

// The artwork: an 8 × 8 two-tone PNG (brass over linen), made here and
// embedded in the document, so the card carries its picture with no link.
const PNG = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 8, 0,
  0, 0, 8, 8, 2, 0, 0, 0, 75, 109, 41, 220, 0, 0, 0, 24, 73, 68, 65, 84, 120,
  218, 99, 216, 208, 27, 142, 21, 49, 80, 81, 226, 253, 179, 107, 88, 17, 21,
  37, 0, 85, 122, 135, 225, 131, 244, 118, 18, 0, 0, 0, 0, 73, 69, 78, 68, 174,
  66, 96, 130,
];
const artwork = must(paged.insertFrame(pid, ARTWORK), "insertFrame");
must(paged.replaceImageBytes(String(artwork), PNG), "replaceImageBytes");

// The title shows the product's name; the price its price, formatted by the
// binding DSL's CURRENCY (two decimals, the euro sign named: the session's
// locale is `en`, whose own symbol is `$`; en-IE is not a locale the DSL
// knows, see README.md).
slot("title", "pd-0000a101", TITLE, "name");
slot("price", "pd-0000a102", PRICE, 'CURRENCY(price, 2, "€")');
