// What a script gets of the PDF module's commands, on a document with one
// empty page. The editor's host and a host without one run it and log the
// same lines, `artwork.log` (publish ADR 662).

const names = new Map();
const label = (value) => {
  let text = typeof value === "string" ? value : JSON.stringify(value);
  for (const [id, name] of names)
    text = text.replace(new RegExp(`(?<![\\w-])${id}(?![\\w-])`, "g"), name);
  return text;
};
const say = (...values) => console.log(values.map(label).join(" "));

const run = async (command, args) =>
  JSON.parse(await paged.invoke(`media.paged.pdf.${command}`, args));
const attempt = async (what, command, args) => {
  try {
    const answer = await run(command, args);
    if (answer.root) names.set(answer.root.id, "ROOT");
    say(what, "->", answer);
    return answer;
  } catch (e) {
    say(
      what,
      "-> refused",
      e.code,
      String(e.message).replace(`${e.code}: `, ""),
    );
  }
};

// A file of `sizes.length` pages: on each a red bar, a mesh of squares cut
// by a triangle, and a line of Helvetica.
const CONTENT = [
  "1 0 0 rg 20 20 60 30 re f",
  "q 100 90 m 180 90 l 140 10 l h W n 0 1 0 rg 100 10 40 80 re f 0 0 1 rg 140 10 40 80 re f Q",
  "0 g BT /F0 12 Tf 20 70 Td (Placed text) Tj ET",
].join("\n");
const pdf = (...sizes) => {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${sizes.length} /Kids [${sizes.map((_, i) => `${5 + i} 0 R`).join(" ")}] >>`,
    `<< /Length ${CONTENT.length} >>\nstream\n${CONTENT}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...sizes.map(
      ([w, h]) =>
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /TrimBox [10 10 ${w - 10} ${h - 10}] ` +
        "/Resources << /Font << /F0 4 0 R >> >> /Contents 3 0 R >>",
    ),
  ];
  let out = "%PDF-1.7\n";
  const at = objects.map((body, i) => {
    const place = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return place;
  });
  const xref = out.length;
  out += `xref\n0 ${at.length + 1}\n0000000000 65535 f \n`;
  for (const place of at)
    out += `${String(place).padStart(10, "0")} 00000 n \n`;
  return (
    out +
    `trailer << /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  );
};
const base64 = (text) => {
  const digits =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < text.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => text.charCodeAt(i + k));
    const n = (a << 16) | ((b || 0) << 8) | (c || 0);
    out += digits[n >> 18] + digits[(n >> 12) & 63];
    out += Number.isNaN(b) ? "=" : digits[(n >> 6) & 63];
    out += Number.isNaN(c) ? "=" : digits[n & 63];
  }
  return out;
};

const [page] = JSON.parse(await paged.query("page"));
names.set(page.split(":").pop(), "PAGE");
const file = pdf([200, 100], [2000, 1000]);
const bytes = base64(file);

// ----------------------------------------------------------------- the file
// Only a host with an editor lists the two that need its window.
for (const command of JSON.parse(await paged.commands("media.paged.pdf")))
  if (!/\.(importPdf|choosePage)$/.test(command.id)) say(command);
await attempt("inspect", "inspectPdf", { bytes });
await attempt("inspect text", "inspectPdf", { bytes: base64("no artwork") });
await attempt("inspect what is not base64", "inspectPdf", { bytes: "no!" });
await attempt("inspect an Illustrator file without a PDF", "inspectPdf", {
  bytes: base64("%!PS-Adobe-3.0\n%%Creator: Adobe Illustrator(R) 24.0\n"),
});

// ------------------------------------------------------------ a page placed
const KINDS = ["group", "polygon", "rectangle", "textFrame"];
const items = async () => {
  for (const kind of KINDS)
    for (const id of JSON.parse(await paged.query(kind)))
      say(" ", kind, paged.get(id, "visibleBounds"));
};
for (const [what, args] of [
  ["as it is", {}],
  ["shrunk to fit", { page: 2 }],
  ["in place", { scale: 50, x: 30, y: 40, text: "frames", pageId: "page:#1" }],
  ["its trim box", { pageBox: "trim", x: 0, y: 0, text: "outlines" }],
]) {
  const made = await attempt(what, "placeVectors", {
    bytes,
    ...args,
  });
  if (!made) continue;
  await items();
  paged.undo();
  say("after undo:");
  await items();
}
for (const args of [
  { page: 3 },
  { page: 1.5 },
  { page: 0 },
  { scale: 0.5 },
  { pageId: "page:none" },
  { pageBox: "slug" },
  { name: 4 },
])
  await attempt(`placeVectors ${label(args)}`, "placeVectors", {
    bytes,
    ...args,
  });

// ------------------------------------------------- a placed frame converted
const place = async (as, content, pageId = "page:#1") => {
  const made = JSON.parse(
    await paged.invoke("core.insertFrame", {
      pageId,
      bounds: [100, 100, 150, 300],
    }),
  );
  const id = made.created[0].split(":").pop();
  names.set(id, as);
  if (content)
    say(
      as,
      paged.replaceImageBytes(
        id,
        [...content].map((c) => c.charCodeAt(0)),
      ),
    );
  return id;
};
const frame = await place("FRAME", file);
await attempt("convert", "convertPlacedToVectors", { elementId: frame });
await items();
paged.undo();
await attempt("convert by address", "convertPlacedToVectors", {
  elementId: `rectangle:${frame}`,
  text: "outlines",
});
const empty = await place("EMPTY");
await attempt("convert an empty frame", "convertPlacedToVectors", {
  elementId: empty,
});
await attempt("convert no frame", "convertPlacedToVectors", {
  elementId: "none",
});
await attempt("convert nothing selected", "convertPlacedToVectors", {});

// On another page than the first.
await paged.invoke("core.setFacingPages", { facing: true });
await paged.invoke("core.insertPage", {});
await paged.invoke("core.insertPage", {});
const right = await place("RIGHT", file, "page:#3");
say(paged.get(`rectangle:${right}`, "visibleBounds"));
await attempt("convert on page 3", "convertPlacedToVectors", {
  elementId: right,
});
const outer = JSON.parse(await paged.query("page:#3 > group"));
say(outer.length, paged.get(outer[0], "visibleBounds"));
