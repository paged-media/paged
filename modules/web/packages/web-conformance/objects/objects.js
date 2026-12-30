// What a script gets of the web module's objects and commands, on a document
// with one empty page. The editor's host and a host without one run it and
// log the same lines, `objects.log` (web ADR 420).

const WEB = "plugin:media.paged.web/";
const names = new Map();
const label = (value) => {
  let text = typeof value === "string" ? value : JSON.stringify(value);
  for (const [id, name] of names)
    text = text.replace(new RegExp(`(?<![\\w-])${id}(?![\\w-])`, "g"), name);
  return text;
};
const say = (...values) => console.log(values.map(label).join(" "));
const name = (address, as) => names.set(address.split(/[:/]/).pop(), as);

const attempt = async (what, work) => {
  try {
    say(what, "->", await work());
  } catch (e) {
    say(
      what,
      "-> refused",
      e.code,
      String(e.message).replace(`${e.code}: `, ""),
    );
  }
};
const run = async (command, args) =>
  JSON.parse(await paged.invoke(`media.paged.web.command.${command}`, args));
const invoke = (command, args) =>
  attempt(`${command} ${label(args)}`, () => run(command, args));
const get = (id, ...paths) =>
  Promise.all(
    paths.map(async (path) => [
      path,
      JSON.parse(await paged.get(WEB + id, path)),
    ]),
  ).then((rows) => rows.forEach(([path, value]) => say(id, path, value)));
const batch = (ops) => attempt(`batch ${label(ops)}`, () => paged.batch(ops));
const set = (id, path, value) =>
  batch([{ op: "set", address: WEB + id, path, value }]);
const all = async (selector) =>
  say(selector, JSON.parse(await paged.query(selector)));

const EVERY = [
  "html",
  "css",
  "media",
  "overflow",
  "viewportWidth",
  "vars",
  "flow",
  "frame",
  "storage",
  "boundNames",
  "cssVars",
  "page",
  "diagnostics",
];
const frame = async (as, args) => {
  const made = await run("insertWebFrame", {
    page: "page:#1",
    bounds: [60, 60, 160, 260],
    html: "",
    css: "",
    ...args,
  });
  name(made.webFrame, as);
  say(`insertWebFrame ${as}`, made);
  return made.webFrame.slice(WEB.length);
};

for (const kind of ["webFrame", "templateVar", "cssVar"])
  say(kind, JSON.parse(await paged.schema(WEB + kind)));
// Only a host with an editor lists the command that opens a panel.
for (const command of JSON.parse(await paged.commands("media.paged.web")))
  if (!command.id.endsWith(".openWebSource")) say(command);

// ------------------------------------------------------------- web frames
await all(`${WEB}webFrame`);
const a = await frame("A", {
  html: '<p style="color:var(--ink)">{{greeting}} from {{doc.city}}, page {{frame.page}}</p>',
  css: ":root { --ink: #036; --gap: 2px }\n@media print { p { --gap: 4px !important } }",
});
await get(a, ...EVERY);
const b = await frame("B", { bounds: [200, 60, 300, 260] });
await get(b, "html", "css", "content");
await all(`${WEB}webFrame`);
await all(`page:#1 > ${WEB}webFrame`);
await all(`${WEB}webFrame[overflow=clip]`);
await attempt("get of none", () => paged.get(`${WEB}webFrame/none`, "html"));

await batch([
  { op: "set", address: WEB + a, path: "vars", value: { greeting: "Hello" } },
  { op: "set", address: WEB + a, path: "overflow", value: "shrink" },
  {
    op: "set",
    address: `${WEB}cssVar/${a.split("/")[1]}/--ink`,
    path: "value",
    value: "teal",
  },
  {
    op: "set",
    address: `${WEB}templateVar/doc.city`,
    path: "value",
    value: "Vienna",
  },
]);
await get(a, "html", "css", "vars", "overflow", "boundNames", "diagnostics");
paged.undo();
await get(a, "css", "vars", "overflow");
await set(b, "content", "<p>Whole</p>");
await get(b, "html");
await set(a, "overflow", "spill");
await set(a, "storage", "part");
await set(a, "colour", "red");
await set("webFrame/none", "html", "x");
await set(a, "vars", { "not a name": "x" });

const long = `<p>${"long ".repeat(15000)}</p>`;
await paged.batch([{ op: "set", address: WEB + b, path: "html", value: long }]);
await get(b, "storage");
say("comes back", JSON.parse(await paged.get(WEB + b, "html")) === long);
paged.undo();
await get(b, "storage");

// ----------------------------------------------------------------- values
await all(`${WEB}templateVar`);
await get(
  "templateVar/doc.city",
  "name",
  "scope",
  "value",
  "writable",
  "usedBy",
);
await get("templateVar/doc.pages", "value", "writable");
await set("templateVar/doc.city", "value", "Graz & more");
await get("templateVar/doc.city", "value");
await set("templateVar/doc.city", "value", null);
await get("templateVar/doc.city", "value");
await set("templateVar/doc.pages", "value", "9");
await set("templateVar/data.row", "value", "9");
await set("templateVar/doc.two words", "value", "9");

// ---------------------------------------------------------- CSS variables
await all(`${WEB}cssVar`);
await all(`${WEB}${a} > ${WEB}cssVar`);
const css = `cssVar/${a.split("/")[1]}`;
await get(
  `${css}/--gap`,
  "name",
  "value",
  "declarations",
  "context",
  "important",
  "frame",
);
await get(`${css}/--none`, "value", "declarations");
await set(`${css}/--gap`, "value", "3px");
await set(`${css}/--new`, "value", '"a;b"');
await get(a, "css");
await set(`${css}/--gap`, "value", "3px; color: red");
await set(`${css}/--gap`, "value", "");

// ------------------------------------------------------ created and deleted
await batch([{ op: "create", kind: `${WEB}cssVar`, props: {} }]);
await batch([
  { op: "create", kind: `${WEB}webFrame`, within: "page:#7", props: {} },
]);
await batch([
  { op: "create", kind: `${WEB}webFrame`, props: { storage: "inline" } },
]);
const [made] = JSON.parse(
  JSON.stringify(
    await paged.batch([
      {
        op: "create",
        kind: `${WEB}webFrame`,
        within: "page:#1",
        props: { html: "<p>made</p>", overflow: "grow" },
      },
    ]),
  ),
);
say("create", typeof made);
await all(`${WEB}webFrame[overflow=grow]`.replace("grow", "none"));
const grown = JSON.parse(await paged.query(`${WEB}webFrame[overflow=grow]`))[0];
name(grown, "C");
const c = grown.slice(WEB.length);
await get(c, "html", "css", "overflow", "page");
await batch([{ op: "delete", address: `${WEB}${css}/--gap` }]);
await batch([{ op: "delete", address: grown }]);
await all(`${WEB}webFrame`);
paged.undo();
await all(`${WEB}webFrame`);

// ------------------------------------------------------------------ flows
const box = JSON.parse(
  await paged.invoke("core.insertFrame", {
    pageId: "page:#1",
    bounds: [320, 60, 420, 260],
  }),
).created[0];
name(box, "BOX");
await invoke("threadWebFlow", {
  frame: WEB + a,
  targets: [WEB + b, box, WEB + a],
  flow: "",
});
await invoke("threadWebFlow", { frame: WEB + a, targets: [box], flow: "" });
await get(a, "flow", "overflow");
await invoke("unthreadWebFlow", { frame: WEB + a, targets: [box] });
await get(a, "flow");
await set(a, "flow", []);
await get(a, "flow");
await set(a, "flow", [{ frame: box, flow: "" }]);
await get(a, "flow");
await set(a, "flow", [{ frame: "rectangle:none", flow: "" }]);
await invoke("threadWebFlow", { frame: box, targets: [WEB + b], flow: "" });
await invoke("threadWebFlow", {
  frame: WEB + a,
  targets: ["rectangle:none"],
  flow: "",
});
await invoke("threadWebFlowNamed", { frame: WEB + a, targets: [WEB + b] });
const two = await frame("TWO", {
  bounds: [440, 60, 540, 260],
  html: "<article>Main text</article><aside>Notes</aside>",
  css: "article { flow-into: main } aside { flow-into: notes }",
});
await get(two, "diagnostics");
await invoke("threadWebFlowNamed", { frame: WEB + two, targets: [WEB + b] });
await get(two, "flow");

// -------------------------------------------------------- made web frames
await invoke("makeWebFrame", { frame: WEB + a });
await invoke("makeWebFrame", { frame: "rectangle:none" });
await invoke("makeWebFrame", { frame: box, template: "poster" });
await invoke("makeWebFrame", { frame: box, template: "card" });
await get(`webFrame/${box.split(":")[1]}`, "html", "css");
const imported = await run("importHtml", {
  page: "page:#1",
  bounds: [560, 60, 660, 260],
  html:
    "<!doctype html><html><head><style>p { color: red }</style></head>" +
    '<body><p onclick="go()">In</p><script>go()</script></body></html>',
});
name(imported.webFrame, "IN");
say("importHtml", imported);
await get(imported.webFrame.slice(WEB.length), "html", "css");
await invoke("importHtml", {
  page: "page:none",
  bounds: [0, 0, 9, 9],
  html: "",
});
await invoke("insertWebFrame", { page: "page:#1", html: "" });

// --------------------------------------------------------------- rendered
await invoke("renderWebFrame", { frame: "rectangle:none" });
await invoke("renderWebFrame", { frame: WEB + b });
await invoke("renderWebFlow", { frame: WEB + b });
await invoke("renderWebFrame", { frame: WEB + a });
await invoke("renderWebFlow", { frame: WEB + a });
await invoke("renderWebFlow", { frame: WEB + two });
const tall = (as, overflow, top) =>
  frame(as, {
    bounds: [top, 300, top + 30, 400],
    html: `<div style="height:100px;background:#036"></div><p>{{missing}}</p>`,
    css: "body { margin: 0 }",
  }).then(async (id) => {
    await paged.batch([
      { op: "set", address: WEB + id, path: "vars", value: {} },
      { op: "set", address: WEB + id, path: "overflow", value: overflow },
    ]);
    await invoke("renderWebFrame", { frame: WEB + id });
    return id;
  });
await tall("CLIP", "clip", 60);
await tall("SHRINK", "shrink", 100);
await tall("THREAD", "thread", 140);
const grow = await tall("GROW", "grow", 180);
say(
  "grown",
  JSON.parse(paged.get(`rectangle:${grow.split("/")[1]}`, "frameBounds")),
);
const wanting = await frame("WANTING", {
  bounds: [400, 300, 500, 400],
  html: '<img src="a.png"><img src="https://example.org/b.png"><p>Text</p>',
  css: 'p { font-family: "No Such Face" }',
});
await invoke("renderWebFrame", { frame: WEB + wanting });

// ------------------------------------------------------------------ baked
await invoke("bakeWebFrame", { frame: WEB + wanting });
await invoke("bakeWebFrame", { frame: WEB + a });
await invoke("bakeWebFrame", { frame: WEB + two });
await invoke("bakeWebFrame", { frame: "page:#1" });
