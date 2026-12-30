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

//! The slide module without an editor (slide ADR 729): the deck's objects and
//! commands of `slide-model`, answered from the document, and its exports.

use std::borrow::Cow;
use std::sync::LazyLock;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use paged_canvas::channel::{CollectionName, MainToWorkerKind, Mutation, WorkerToMainKind};
use paged_canvas::review::iso_date;
use paged_canvas::{ElementId, PageId};
use serde_json::{json, Map, Value};
use slide_model::{Around, Ask, Step, Then};

use super::manifest::Manifest;
use super::{failed, invalid, refused, Answer, Module, Object, Op, Read};
use crate::DocSession;

const ID: &str = "media.paged.slide";

macro_rules! schemas {
    ($($file:literal),* $(,)?) => {
        &[$((
            concat!("schema/", $file),
            include_str!(concat!(
                "../../../../../../modules/slide/packages/slide-bundle/schema/",
                $file
            )),
        )),*]
    };
}

static MANIFEST: LazyLock<Manifest> = LazyLock::new(|| {
    Manifest::read(
        include_str!("../../../../../../modules/slide/packages/slide-bundle/manifest.json"),
        schemas![
            "add-animation.args.json",
            "add-animation.result.json",
            "add-comment.args.json",
            "add-comment.result.json",
            "add-section.args.json",
            "applied.result.json",
            "apply-theme.args.json",
            "browse-themes.args.json",
            "change-layout.args.json",
            "custom-show.args.json",
            "custom-show.result.json",
            "custom-shows.result.json",
            "deck.json",
            "delete-comment.args.json",
            "delete-section.args.json",
            "duplicate-slide.args.json",
            "duplicate-slide.result.json",
            "empty.json",
            "export-outline.args.json",
            "export-outline.result.json",
            "export-pdf.args.json",
            "export-pdf.result.json",
            "export-pptx.args.json",
            "export-pptx.result.json",
            "export-template.result.json",
            "export-video.args.json",
            "export-video.result.json",
            "format.args.json",
            "import-pptx.args.json",
            "import-pptx.result.json",
            "insert-media.args.json",
            "insert-media.result.json",
            "insert-picture.args.json",
            "insert-picture.result.json",
            "insert-placeholder.args.json",
            "insert-shape.args.json",
            "insert-shape.result.json",
            "layout-ref.args.json",
            "layout.json",
            "layouts.result.json",
            "list-animations.args.json",
            "list-animations.result.json",
            "move-animation.args.json",
            "move-section.args.json",
            "named.args.json",
            "new-slide.args.json",
            "new-slide.result.json",
            "placeholder.json",
            "presented.result.json",
            "preview-animations.args.json",
            "remap-theme-reference.args.json",
            "remove-animation.args.json",
            "rename-layout.args.json",
            "rename-section.args.json",
            "reply-comment.args.json",
            "reply-comment.result.json",
            "resolve-comment.args.json",
            "section.result.json",
            "sections.result.json",
            "set-animation-timing.args.json",
            "set-placeholder-style.args.json",
            "set-preserve.args.json",
            "set-smartart-text.args.json",
            "slide-ref.args.json",
            "slide.json",
            "smartart.args.json",
            "smartart.result.json",
            "themes.result.json",
        ],
    )
});

pub(super) struct Slide;

const PRESENTS: &str = "it presents on the screen";
const EDITORS_PAGE: &str = "it moves the editor's view; a program names the slide it works on";
const OPENS: &str = "it opens a view of the editor";

impl Module for Slide {
    fn manifest(&self) -> &'static Manifest {
        &MANIFEST
    }

    fn editor_only(&self) -> &'static [(&'static str, &'static str)] {
        &[
            (
                "importPptx",
                "it puts another document in the editor's window; a program opens a file by its \
                 path (`paged.open`, or the document a `paged` command names)",
            ),
            ("previousSlide", EDITORS_PAGE),
            ("nextSlide", EDITORS_PAGE),
            ("slideShowFromBeginning", PRESENTS),
            ("slideShowFromCurrent", PRESENTS),
            ("presenterView", PRESENTS),
            ("rehearseTimings", PRESENTS),
            ("playCustomShow", PRESENTS),
            ("previewAnimations", PRESENTS),
            ("slideSorter", OPENS),
            ("export", OPENS),
            ("smartArtText", OPENS),
            ("design", OPENS),
            ("slideMaster", OPENS),
            (
                "copyFormat",
                "the editor's painter keeps the look of what is selected until it is pasted; a \
                 program reads an item's properties and sets them on another",
            ),
            (
                "pasteFormat",
                "it pastes what the editor's painter keeps; a program sets an item's properties",
            ),
            ("exportVideo", "the browser's own encoder writes the video"),
        ]
    }

    fn get(&self, doc: &mut DocSession, object: &Object, path: &str) -> Answer<Read> {
        let ask = Ask::Get {
            kind: object.kind.clone(),
            id: object.id.clone(),
            path: path.to_string(),
        };
        let mut found = answer(doc, &ask, &mut Deck::default())?;
        Ok(match found["kind"].as_str() {
            Some("value") => Read::Value(found["value"].take()),
            _ => Read::Absent,
        })
    }

    fn list(&self, doc: &mut DocSession, kind: &str, within: Option<&str>) -> Answer<Vec<String>> {
        let ask = Ask::List {
            kind: kind.to_string(),
            within: within.map(str::to_string),
        };
        let ids = answer(doc, &ask, &mut Deck::default())?;
        serde_json::from_value(ids).map_err(failed)
    }

    fn host_of(&self, doc: &mut DocSession, object: &Object) -> Option<String> {
        let id = &object.id;
        match object.kind.as_str() {
            "deck" => Some("doc".to_string()),
            "slide" => Some(format!("page:{id}")),
            "layout" => Some(format!("master:{id}")),
            _ => match self.get(doc, object, "target") {
                Ok(Read::Value(Value::String(item))) => Some(item),
                _ => None,
            },
        }
    }

    fn write(&self, doc: &mut DocSession, ops: &[Op]) -> Answer<Vec<String>> {
        let address = |o: &Object| format!("plugin:{ID}/{}/{}", o.kind, o.id);
        let ops = ops.iter().map(|op| match op {
            Op::Set {
                object,
                path,
                value,
            } => json!({ "op": "set", "address": address(object), "path": path, "value": value }),
            Op::Create { kind, props } => json!({ "op": "create", "kind": kind, "props": props }),
            Op::Delete { object } => json!({ "op": "delete", "address": address(object) }),
        });
        let ask = Ask::Write { ops: ops.collect() };
        answer(doc, &ask, &mut Deck::default())?;
        Ok(Vec::new())
    }

    fn invoke(&self, doc: &mut DocSession, name: &str, args: Map<String, Value>) -> Answer<Value> {
        match name {
            "exportPptx" => deck_file(doc, slide_file::Format::Pptx, "pptx"),
            "saveAsTemplate" => deck_file(doc, slide_file::Format::Potx, "potx"),
            "exportOutline" => outline(doc, args),
            "exportPdf" => pdf(doc, args),
            "insertVideo" | "insertAudio" => insert_media(doc, args),
            name => run(doc, name, args),
        }
    }
}

/// What the model has read of the document while it answers one call.
#[derive(Default)]
struct Deck {
    reads: Vec<(slide_model::Read, Value)>,
    /// The file the call brought (its `data`).
    data: Vec<u8>,
}

fn run(doc: &mut DocSession, name: &str, args: Map<String, Value>) -> Answer<Value> {
    let mut deck = Deck::default();
    if let Some(data) = args.get("data").and_then(Value::as_str) {
        deck.data = STANDARD
            .decode(data)
            .map_err(|e| invalid(format!("data: {e}")))?;
    }
    ask(doc, name, args, &mut deck)
}

fn ask(
    doc: &mut DocSession,
    name: &str,
    args: Map<String, Value>,
    deck: &mut Deck,
) -> Answer<Value> {
    let ask = Ask::Run {
        command: name.to_string(),
        args,
    };
    answer(doc, &ask, deck)
}

/// Have the model answer `ask`: read what it asks for, write what it says.
fn answer(doc: &mut DocSession, ask: &Ask, deck: &mut Deck) -> Answer<Value> {
    let since_epoch = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    let around = Around {
        now: Some(iso_date(since_epoch.unwrap_or_default().as_millis() as f64)),
        ..Around::default()
    };
    let mut ask = Cow::Borrowed(ask);
    loop {
        match slide_model::step(&ask, &around, &deck.reads) {
            Step::Read(wanted) => {
                for read in wanted {
                    let found = read_document(doc, &read)?;
                    deck.reads.push((read, found));
                }
            }
            Step::Done(value) => return Ok(value),
            Step::Refused(why) => return Err(refused(why.code, why.reason)),
            Step::Write(write) => {
                let made = apply(
                    doc,
                    write.ops,
                    write.bytes.then(|| std::mem::take(&mut deck.data)),
                )?;
                deck.reads.clear();
                match write.then {
                    Then::Value(value) => return Ok(value),
                    Then::Slide(name) => return Ok(json!({ name: made.slide()? })),
                    Then::Item(name) => return Ok(json!({ name: made.item()? })),
                    Then::Applied => return Ok(json!({ "applied": made.changed })),
                    Then::Run { command, args } => {
                        ask = Cow::Owned(Ask::Run {
                            command: command.to_string(),
                            args: args.as_object().cloned().unwrap_or_default(),
                        });
                    }
                }
            }
        }
    }
}

fn sent(doc: &mut DocSession, kind: MainToWorkerKind) -> Answer<WorkerToMainKind> {
    doc.send(kind).map_err(failed)
}

fn odd<T>(reply: &WorkerToMainKind) -> Answer<T> {
    Err(failed(format!("the engine answered {reply:?}")))
}

fn read_document(doc: &mut DocSession, read: &slide_model::Read) -> Answer<Value> {
    use slide_model::Read as R;
    use MainToWorkerKind as K;
    use WorkerToMainKind as W;
    let json = |value: serde_json::Result<Value>| value.map_err(failed);
    match read {
        R::Collection(name) => {
            let name: CollectionName = serde_json::from_value(json!(name)).map_err(failed)?;
            match sent(doc, K::RequestCollection { name })? {
                W::CollectionReply { items, .. } => Ok(items),
                other => odd(&other),
            }
        }
        R::DeckLabel => {
            let WorkerToMainKind::DocumentMetaReply { meta } = sent(doc, K::RequestDocumentMeta)?
            else {
                return Err(failed(
                    "the engine did not answer the document's properties",
                ));
            };
            let entries = meta.plugin_metadata.into_iter().flatten();
            let own = entries.into_iter().find(|e| e.key == paged_deck::LABEL_KEY);
            Ok(json!(own.map(|e| e.value)))
        }
        R::Report => {
            let path = slide_file::parts::REPORT.to_string();
            match sent(doc, K::ReadPagedPart { path })? {
                // One that does not read is a cache lost.
                W::PagedPartRead { found, bytes } if found => {
                    Ok(serde_json::from_slice(&bytes.0).unwrap_or_default())
                }
                W::PagedPartRead { .. } => Ok(Value::Null),
                other => odd(&other),
            }
        }
        R::Tree => json(serde_json::to_value(
            doc.model().map_err(failed)?.scene_tree(),
        )),
        R::Geometry(ids) => {
            let ids: Vec<ElementId> = serde_json::from_value(json!(ids)).map_err(failed)?;
            let model = doc.model().map_err(failed)?;
            json(serde_json::to_value(model.element_geometry(&ids)))
        }
        R::Story(story) => {
            match sent(
                doc,
                K::RequestStoryContent {
                    story_id: story.clone(),
                    cell: None,
                },
            )? {
                W::StoryContentResult { content } => json(serde_json::to_value(content)),
                other => odd(&other),
            }
        }
    }
}

/// What an applied write made.
struct Made {
    slides: Vec<PageId>,
    items: Vec<ElementId>,
    changed: bool,
}

impl Made {
    fn slide(&self) -> Answer<String> {
        let made = self.slides.first();
        let made = made.ok_or_else(|| failed("the engine reported no new page"))?;
        Ok(format!("plugin:{ID}/slide/{}", made.0))
    }

    fn item(&self) -> Answer<String> {
        let made = self.items.first().cloned();
        let made = made.ok_or_else(|| failed("the engine reported no new item"))?;
        Ok(paged_wire::Address::from(made).to_string())
    }
}

/// Apply `ops` as one batch, `data` in the operation that takes a file's bytes.
fn apply(doc: &mut DocSession, ops: Vec<Value>, data: Option<Vec<u8>>) -> Answer<Made> {
    if ops.is_empty() {
        return Ok(Made {
            slides: Vec::new(),
            items: Vec::new(),
            changed: false,
        });
    }
    let mut ops: Vec<Mutation> = serde_json::from_value(Value::Array(ops)).map_err(failed)?;
    if let Some(data) = data {
        let room = ops.iter_mut().find_map(|op| match op {
            Mutation::ReplaceImageBytes { bytes, .. } => bytes.as_mut(),
            _ => None,
        });
        if let Some(room) = room {
            *room = data.into();
        }
    }
    match sent(
        doc,
        MainToWorkerKind::Mutate(Mutation::Batch { ops, label: None }),
    )? {
        WorkerToMainKind::MutationApplied {
            minted,
            created_pages,
            changed_ids,
            ..
        } => Ok(Made {
            slides: created_pages,
            items: minted.into_iter().map(|m| m.element).collect(),
            changed: !changed_ids.is_some_and(|c| c.is_empty()),
        }),
        WorkerToMainKind::MutationFailed { error } => Err(failed(error)),
        other => odd(&other),
    }
}

/// `args` of a plan, with the document's own name.
fn titled(doc: &DocSession, mut args: Map<String, Value>) -> Map<String, Value> {
    args.insert("title".into(), json!(doc.title));
    args
}

/// The deck as a PowerPoint file or template.
fn deck_file(doc: &mut DocSession, format: slide_file::Format, extension: &str) -> Answer<Value> {
    let args = Map::from_iter([("format".to_string(), json!(extension))]);
    let args = titled(doc, args);
    let plan = ask(doc, "filePlan", args, &mut Deck::default())?;
    let out = crate::files::presentation(doc, format).map_err(failed)?;
    let lines = |losses: &[paged_model::report::LossEntry]| -> Vec<String> {
        losses.iter().map(|loss| loss.sentence()).collect()
    };
    let not_exported = lines(&out.not_exported);
    let mut diagnostics = lines(&out.diagnostics);
    diagnostics.extend(not_exported.iter().cloned());
    let mut file = json!({
        "bytes": STANDARD.encode(&out.bytes),
        "fileName": plan["fileName"],
        "diagnostics": diagnostics,
    });
    if format == slide_file::Format::Pptx {
        file["notExported"] = json!(not_exported);
    }
    Ok(file)
}

/// The deck's titles and body text as an outline.
fn outline(doc: &mut DocSession, args: Map<String, Value>) -> Answer<Value> {
    let args = titled(doc, args);
    let rich = args.get("format").is_some_and(|f| f == "rtf");
    let plan = ask(doc, "filePlan", args, &mut Deck::default())?;
    let slides: Vec<String> = serde_json::from_value(plan["slides"].clone()).map_err(failed)?;
    let paged = crate::export::export_paged(doc).map_err(failed)?;
    let outline = pptx_export::outline::outline(&paged, &slides).map_err(failed)?;
    let text = match rich {
        true => slide_output::outline_rtf(&outline),
        false => slide_output::outline_txt(&outline),
    };
    Ok(json!({ "bytes": STANDARD.encode(text), "fileName": plan["fileName"] }))
}

/// A PDF of the slides, handouts or notes pages.
fn pdf(doc: &mut DocSession, args: Map<String, Value>) -> Answer<Value> {
    use slide_output::pdf;
    let args = titled(doc, args);
    let mut plan = ask(doc, "pdfPlan", args, &mut Deck::default())?;
    let paper = plan["paper"].as_str().unwrap_or_default();
    let paper = paged_host_api::options::parse_page_size(paper);
    let mut options = plan["options"].take();
    options["paper"] = json!(paper);
    let options: pdf::Options = serde_json::from_value(options).map_err(failed)?;
    let dpi = plan["dpi"].as_f64().unwrap_or(150.0) as f32;
    let mut slides = Vec::new();
    for row in plan["slides"].as_array().into_iter().flatten() {
        let page = PageId(row["page"].as_str().unwrap_or_default().to_string());
        let number = row["number"].as_u64().unwrap_or_default() as u32;
        let (width, height, rgba) = crate::render::page_pixels(doc, &page, dpi).map_err(failed)?;
        slides.push(pdf::Slide {
            image: pdf::image_from_rgba(&rgba, width, height).map_err(failed)?,
            number,
            notes: row["notes"].as_str().unwrap_or_default().to_string(),
        });
    }
    let written = pdf::write(&slides, &options).map_err(failed)?;
    Ok(json!({
        "bytes": STANDARD.encode(written.bytes),
        "fileName": plan["fileName"],
        "pages": written.pages,
        "replaced": written.replaced,
    }))
}

/// Put the movie or sound `data` on a slide, its bytes in the document.
fn insert_media(doc: &mut DocSession, mut args: Map<String, Value>) -> Answer<Value> {
    use paged_model::media::{extension_for, MediaKind, MEDIA_PART_PREFIX};
    use sha2::{Digest as _, Sha256};
    let data = args.remove("data");
    let data = data
        .as_ref()
        .and_then(Value::as_str)
        .filter(|d| !d.is_empty());
    let data = data.ok_or_else(|| invalid("name the video or audio file: its bytes are `data`"))?;
    let data = STANDARD
        .decode(data)
        .map_err(|e| invalid(format!("data: {e}")))?;
    let mut deck = Deck::default();
    let kind = ask(doc, "mediaType", args.clone(), &mut deck)?;
    let mime = kind["mime"].as_str().unwrap_or_default();
    let kind = match kind["kind"].as_str() {
        Some("sound") => MediaKind::Sound,
        _ => MediaKind::Movie,
    };
    let name = Sha256::digest(&data);
    let name: String = name.iter().map(|b| format!("{b:02x}")).collect();
    let path = format!("{MEDIA_PART_PREFIX}{name}.{}", extension_for(mime, kind));
    args.insert("source".into(), json!({ "type": "part", "path": path }));
    let stored = MainToWorkerKind::WritePagedPart {
        path,
        bytes: data.into(),
        caller: Some(ID.to_string()),
    };
    match sent(doc, stored)? {
        WorkerToMainKind::PagedPartWritten {} => ask(doc, "insertMedia", args, &mut deck),
        WorkerToMainKind::PagedPartFailed { error } => Err(failed(error)),
        other => odd(&other),
    }
}
