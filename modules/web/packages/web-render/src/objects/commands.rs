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
//! The module's commands: what each makes of its arguments and the document,
//! and the step the host then takes.

use super::{address, item, refused, texts, Answer, Document, Item};
use super::{with_recipient, without_recipient};
use crate::flow_syntax::named_flows;
use crate::import_html::source_from_html;
use crate::json::{object, string, Json};
use crate::sanitize::sanitize_html;
use crate::source::Source;
use crate::starters::{starter, template};

/// What the host does, as one undo step.
#[derive(Debug, Clone, PartialEq)]
pub enum Step {
    /// Make a rectangle at `bounds` on the page `page` that holds `source`,
    /// and add `webFrame` and `frame`, its addresses, to the answer.
    Insert {
        page: String,
        bounds: Vec<Json>,
        source: Source,
    },
    /// Have a page item hold `source`.
    Hold { item: Item, source: Source },
    /// Lay the web frame out and show it; the answer is the host's.
    Render(Item),
    /// Lay its flow out over its frames and show them.
    RenderFlow(Item),
    /// Make page items of its content, and of that of the frames it
    /// continues in.
    Bake { item: Item, chain: Vec<Item> },
    /// Nothing is left to do.
    Nothing,
}

/// A command's step and its answer.
#[derive(Debug, Clone, PartialEq)]
pub struct Run {
    pub step: Step,
    pub answer: Json,
}

/// Run the command `name`, its arguments of the types the manifest names and
/// its defaults filled in.
pub fn command(doc: &dyn Document, name: &str, args: &Json) -> Answer<Run> {
    let text = |key: &str| args.get(key).and_then(Json::as_str).unwrap_or("");
    let targets = match args.get("targets") {
        Some(Json::Arr(targets)) => targets.iter().filter_map(Json::as_str).collect(),
        _ => Vec::new(),
    };
    let no_answer = Json::Obj(Vec::new());
    Ok(match name {
        "insertWebFrame" => {
            let mut source = starter();
            if !(text("html").is_empty() && text("css").is_empty()) {
                source.html = text("html").to_string();
                source.css = text("css").to_string();
            }
            insert(doc, args, source, no_answer)?
        }
        // A whole file is split into its HTML and CSS; with `css` given,
        // `html` is the HTML alone. What would run never comes in.
        "importHtml" => {
            let (source, removed) = match args.get("css").and_then(Json::as_str) {
                None => source_from_html(text("html")),
                Some(css) => {
                    let (html, removed) = sanitize_html(text("html"));
                    let source = Source {
                        html,
                        css: css.to_string(),
                        ..starter()
                    };
                    (source, removed)
                }
            };
            let removed = texts(removed.into_iter().map(str::to_string));
            insert(doc, args, source, object([("removed", removed)]))?
        }
        "makeWebFrame" => {
            let reference = text("frame");
            let item = item(doc, reference).ok_or_else(|| {
                refused("invalidValue", format!("{reference} is not a page item"))
            })?;
            if doc.frame(&item.id).is_some() {
                let why = format!("{reference} is a web frame already");
                return Err(refused("invalidValue", why));
            }
            let mut source = starter();
            if let Some(id) = args.get("template").and_then(Json::as_str) {
                let template = template(id).ok_or_else(|| {
                    refused("invalidValue", format!("no starter template \"{id}\""))
                })?;
                source.html = template.html.into();
                source.css = template.css.into();
            }
            let made = string(address("webFrame", &item.id));
            Run {
                step: Step::Hold { item, source },
                answer: object([("webFrame", made)]),
            }
        }
        "renderWebFrame" => {
            let (item, _) = held(doc, text("frame"))?;
            Run {
                step: Step::Render(item),
                answer: no_answer,
            }
        }
        "renderWebFlow" => {
            let (item, source) = held(doc, text("frame"))?;
            if source.flow.is_some() {
                Run {
                    step: Step::RenderFlow(item),
                    answer: no_answer,
                }
            } else {
                let why = "select a web frame plus one or more target frames to thread the flow";
                Run {
                    step: Step::Nothing,
                    answer: object([
                        ("rendered", Json::Bool(false)),
                        ("submitted", Json::Num(0.0)),
                        ("overset", Json::Bool(false)),
                        ("diagnostics", texts([why.to_string()])),
                    ]),
                }
            }
        }
        "threadWebFlow" => {
            let (step, added) = thread(doc, text("frame"), &targets, |source, id, to| {
                with_recipient(source, id, to, text("flow"))
            })?;
            Run {
                step,
                answer: object([("added", added)]),
            }
        }
        "threadWebFlowNamed" => {
            let (_, source) = held(doc, text("frame"))?;
            let flows = named_flows(&source.css, "flow-into");
            let Some(second) = flows.get(1) else {
                let why = "the source declares no secondary named flow (a second flow-into rule)";
                return Err(refused("failed", why));
            };
            let (step, added) = thread(doc, text("frame"), &targets, |source, id, to| {
                with_recipient(source, id, to, &second.name)
            })?;
            Run {
                step,
                answer: object([("flow", string(&second.name)), ("added", added)]),
            }
        }
        "unthreadWebFlow" => {
            let (step, removed) = thread(doc, text("frame"), &targets, |source, _, to| {
                without_recipient(source, &to.id)
            })?;
            Run {
                step,
                answer: object([("removed", removed)]),
            }
        }
        "bakeWebFrame" => {
            let (item, source) = held(doc, text("frame"))?;
            let chain = source.flow.into_iter().flatten().map(|r| Item {
                kind: r.kind,
                id: r.id,
            });
            Run {
                step: Step::Bake {
                    item,
                    chain: chain.collect(),
                },
                answer: no_answer,
            }
        }
        _ => {
            let why = format!("{name} has no implementation without an editor");
            return Err(refused("failed", why));
        }
    })
}

/// The web frame `reference` names, and its source.
fn held(doc: &dyn Document, reference: &str) -> Answer<(Item, Source)> {
    let frame = item(doc, reference).filter(|item| doc.frame(&item.id).is_some());
    let frame =
        frame.ok_or_else(|| refused("invalidValue", format!("{reference} is not a web frame")))?;
    let source = doc.source(&frame.id).ok_or_else(|| {
        let at = address("webFrame", &frame.id);
        let why = format!("{at}: the frame's source part is missing");
        refused("failed", why)
    })?;
    Ok((frame, source))
}

fn insert(doc: &dyn Document, args: &Json, source: Source, answer: Json) -> Answer<Run> {
    let reference = args.get("page").and_then(Json::as_str).unwrap_or("");
    let page = doc.page_id(Some(reference)).ok_or_else(|| {
        let why = format!("{reference} is not a page of this document");
        refused("invalidValue", why)
    })?;
    let bounds = match args.get("bounds") {
        Some(Json::Arr(bounds)) => bounds.clone(),
        _ => Vec::new(),
    };
    Ok(Run {
        step: Step::Insert {
            page,
            bounds,
            source,
        },
        answer,
    })
}

/// Edit the chain of the web frame `reference` target by target; answers how
/// many of them changed it.
fn thread(
    doc: &dyn Document,
    reference: &str,
    targets: &[&str],
    edit: impl Fn(&mut Source, &str, &Item) -> bool,
) -> Answer<(Step, Json)> {
    let (from, mut source) = held(doc, reference)?;
    let mut changed = 0;
    for target in targets {
        let to = item(doc, target)
            .ok_or_else(|| refused("invalidValue", format!("{target} is not a page item")))?;
        changed += usize::from(edit(&mut source, &from.id, &to));
    }
    let step = match changed {
        0 => Step::Nothing,
        _ => Step::Hold { item: from, source },
    };
    Ok((step, super::number(changed)))
}
