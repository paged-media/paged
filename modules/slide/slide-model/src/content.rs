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

//! What a slide is filled with: shapes, pictures, movies and sounds, and the
//! text of a SmartArt diagram.

use base64::Engine as _;
use pptx_core::media;
use serde_json::{json, Value};

use crate::deck::{Item, Slide};
use crate::{
    failed, item, item_address, number, one, op, text, unknown, Answer, Args, From, Then, Write,
};

fn center(args: &Args, slide: &Slide) -> [f64; 2] {
    let at = number(args, "x").zip(number(args, "y"));
    let [w, h] = slide.size;
    at.map_or([w / 2.0, h / 2.0], |(x, y)| [x, y])
}

pub(crate) fn insert_shape(from: &From, args: &Args) -> Answer<Write> {
    let deck = from.deck()?;
    let slide = deck.slide_of(from, args)?;
    let items = from.items()?;
    let free = |n: &u64| {
        let key = format!("new:{n}");
        items.iter().all(|i| i.shape() != Some(key.as_str()))
    };
    let key = (1..).find(free).unwrap_or_default();
    let prst = text(args, "prst").unwrap_or_default();
    let (w, h) = (number(args, "w"), number(args, "h"));
    let shape = slide_native::live::new_shape(
        prst,
        w.unwrap_or(108.0),
        h.unwrap_or(72.0),
        &format!("new:{key}"),
    );
    let shape = shape.ok_or_else(|| failed(format!("there is no preset shape {prst}")))?;
    let args = json!({
        "snippet": shape.snippet, "pageId": slide.id, "center": center(args, slide),
    });
    Ok(one("pasteElements", args, Then::Item("shape")))
}

/// Insert the picture file `data` (its first 64 KiB as `head` will do).
pub(crate) fn insert_picture(from: &From, args: &Args, icon: bool) -> Answer<Write> {
    let head = text(args, "head").or(text(args, "data"));
    let head = head.ok_or_else(|| failed("name the picture: its bytes are `data`"))?;
    let head = &head[..head.len().min(88 * 1024)];
    let head = base64::engine::general_purpose::STANDARD.decode(head);
    let head = head.map_err(|e| failed(format!("data: {e}")))?;
    let format = media::sniff(&head)
        .ok_or_else(|| failed("not a picture format the engine reads"))?
        .extension();
    if icon && format != "svg" {
        return Err(failed("an icon is an SVG"));
    }
    let deck = from.deck()?;
    let slide = deck.slide_of(from, args)?;
    // 96 pixels an inch; an EPS says its size in points.
    let scale = if format == "eps" { 1.0 } else { 0.75 };
    let own = media::pixel_size(&head);
    let (own_w, own_h) = own.map_or((288.0, 216.0), |(w, h)| {
        (f64::from(w) * scale, f64::from(h) * scale)
    });
    let (w, h) = match (number(args, "w"), number(args, "h")) {
        (Some(w), Some(h)) => (w, h),
        (Some(w), None) => (w, w * own_h / own_w),
        (None, Some(h)) => (h * own_w / own_h, h),
        (None, None) => {
            let fit = (slide.size[0] / own_w).min(slide.size[1] / own_h).min(1.0);
            (own_w * fit, own_h * fit)
        }
    };
    let [x, y] = center(args, slide);
    let bounds = [y - h / 2.0, x - w / 2.0, y + h / 2.0, x + w / 2.0];
    let ops = vec![
        op(
            "insertFrame",
            json!({ "pageId": slide.id, "bounds": bounds }),
        ),
        op("bindCreated", json!({ "handle": "picture" })),
        op(
            "replaceImageBytes",
            json!({ "elementId": "$h:picture", "bytes": [] }),
        ),
    ];
    Ok(Write {
        ops,
        bytes: true,
        then: Then::Item("picture"),
    })
}

/// The type of the movie or sound file `name`, and which it is, by its name.
pub(crate) fn media_type(args: &Args) -> Answer<Value> {
    let name = text(args, "name").unwrap_or_default();
    let extension = name.rsplit('.').next().unwrap_or_default();
    let (mime, kind) = match extension.to_ascii_lowercase().as_str() {
        "mp4" => ("video/mp4", "movie"),
        "m4v" => ("video/x-m4v", "movie"),
        "mov" => ("video/quicktime", "movie"),
        "webm" => ("video/webm", "movie"),
        "ogv" => ("video/ogg", "movie"),
        "mp3" => ("audio/mpeg", "sound"),
        "m4a" => ("audio/mp4", "sound"),
        "wav" => ("audio/wav", "sound"),
        "aac" => ("audio/aac", "sound"),
        "ogg" | "oga" => ("audio/ogg", "sound"),
        "flac" => ("audio/flac", "sound"),
        "weba" => ("audio/webm", "sound"),
        _ => return Err(failed(format!("{name} is no video or audio file"))),
    };
    Ok(json!({ "mime": mime, "kind": kind }))
}

/// Put the movie or sound at `source` on a slide. What only a player knows
/// (`width` and `height` in pixels, `durationMs`, a `poster`) comes with it
/// where there is one.
pub(crate) fn insert_media(from: &From, args: &Args) -> Answer<Write> {
    let deck = from.deck()?;
    let slide = deck.slide_of(from, args)?;
    let named = text(args, "name").unwrap_or_default();
    let name = named.rsplit(['/', '\\']).next().unwrap_or(named);
    let mut media = media_type(args)?;
    media["source"] = args.get("source").cloned().unwrap_or_default();
    media["name"] = json!(name);
    media["play"] = json!(text(args, "play").unwrap_or("onClick"));
    if let Some(duration) = number(args, "durationMs") {
        media["durationMs"] = json!(duration);
    }
    let given = number(args, "w").zip(number(args, "h"));
    let own = number(args, "width").zip(number(args, "height"));
    let own = own.filter(|(w, _)| *w > 0.0 && media["kind"] == "movie");
    let size = given.or(own.map(|(w, h)| (w * 0.75, h * 0.75)));
    let poster = args.get("poster") == Some(&Value::Bool(true));
    let args = json!({
        "pageId": slide.id,
        "media": media,
        "poster": poster.then(|| json!([])),
        "size": size.map(|(w, h)| [w, h]),
        "center": number(args, "x").zip(number(args, "y")).map(|(x, y)| [x, y]),
    });
    Ok(Write {
        bytes: poster,
        ..one("insertMedia", args, Then::Item("media"))
    })
}

/// What the shapes of a diagram show of a point.
struct Shown {
    point: String,
    text: String,
    /// The first frame that shows it.
    frame: Value,
}

/// The SmartArt diagram the item `address` is, or is in: its points, each with
/// what its shapes show of it, `None` for one that no shape shows.
fn diagram(from: &From, address: &str) -> Answer<Vec<(Value, Option<Shown>)>> {
    let none = || unknown(format!("{address} is no SmartArt diagram"));
    let items = from.items()?;
    let by_id = |id: &str| items.iter().find(|i| i.self_id() == id);
    let is_diagram = |i: &Item| {
        let label = i.label.as_ref();
        label.is_some_and(|l| {
            l.get("frame") == Some(&json!("diagram")) && l.contains_key("smartart")
        })
    };
    let around = |item: &Item| Some(item.group?["id"].as_str()?.to_string());
    let mut at = by_id(address.split_once(':').map_or(address, |(_, id)| id));
    while let Some(item) = at {
        if is_diagram(item) {
            break;
        }
        at = around(item).and_then(|id| by_id(&id));
    }
    let group = at.ok_or_else(none)?;
    let inside = |item: &Item| {
        let mut up = around(item);
        while let Some(id) = up {
            if id == group.self_id() {
                return true;
            }
            up = by_id(&id).and_then(around);
        }
        false
    };
    let shows = |i: &Item| {
        let points = i.label.as_ref()?.get("dgm")?.get("points")?.as_array()?;
        let point = |p: &Value| {
            Some((
                p.get(0)?.as_str()?.to_string(),
                p.get(1)?.as_u64()? as usize,
            ))
        };
        Some(points.iter().filter_map(point).collect::<Vec<_>>())
    };
    let frames: Vec<_> = items
        .iter()
        .filter(|i| i.is_text() && inside(i))
        .filter_map(|i| Some((i.id, shows(i)?)))
        .collect();
    let places = from.geometry(frames.iter().map(|(id, _)| (*id).clone()).collect())?;
    let mut shown: Vec<Shown> = Vec::new();
    for (id, points) in &frames {
        let place = places.iter().find(|row| row["id"] == **id);
        let Some(story) = place.and_then(|row| row["storyId"].as_str()) else {
            continue;
        };
        let paragraphs = from.paragraphs(story)?;
        let mut rest = paragraphs.as_slice();
        for (point, count) in points {
            let count = if points.len() == 1 {
                rest.len()
            } else {
                (*count).min(rest.len())
            };
            let (own, after) = rest.split_at(count);
            rest = after;
            if shown.iter().all(|s| s.point != *point) {
                shown.push(Shown {
                    point: point.clone(),
                    text: own.join("\n"),
                    frame: (*id).clone(),
                });
            }
        }
    }
    let outline = group.label.as_ref().and_then(|l| l.get("smartart"));
    let outline = outline
        .and_then(|s| s["points"].as_array())
        .into_iter()
        .flatten();
    let points: Vec<Value> = outline.cloned().collect();
    let with_shown = |point: Value| {
        let at = shown.iter().position(|s| point["id"] == s.point.as_str());
        (point, at.map(|at| shown.swap_remove(at)))
    };
    Ok(points.into_iter().map(with_shown).collect())
}

pub(crate) fn smart_art_points(from: &From, args: &Args) -> Answer<Value> {
    let points = diagram(from, text(args, "diagram").unwrap_or_default())?;
    let rows = points.into_iter().map(|(point, shown)| {
        let mut row = json!({
            "id": point["id"], "depth": point["depth"], "text": point["text"],
            "shown": shown.is_some(),
        });
        if let Some(shown) = shown {
            row["text"] = json!(shown.text);
            row["shape"] = json!(item_address(&shown.frame));
        }
        row
    });
    Ok(json!({ "points": rows.collect::<Vec<_>>() }))
}

pub(crate) fn set_smart_art_text(from: &From, args: &Args) -> Answer<Write> {
    let address = text(args, "diagram").unwrap_or_default();
    let wanted = text(args, "point").unwrap_or_default();
    let points = diagram(from, address)?;
    let point = points.iter().find(|(p, _)| p["id"] == wanted);
    let (_, shown) = point.ok_or_else(|| unknown(format!("no point {wanted}")))?;
    if shown.is_none() {
        return Err(failed(
            "no shape of the diagram shows this point (there is no SmartArt layout engine)",
        ));
    }
    let said = args.get("text").and_then(Value::as_str).unwrap_or_default();
    let args = json!({ "item": item(address), "point": wanted, "text": said });
    Ok(one("setSmartArtText", args, Then::Applied))
}
