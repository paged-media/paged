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

//! Changes to what lies on a sheet: an object put elsewhere, taken off,
//! moved among the ones it overlaps, a picture and a chart laid on it. Each
//! is made in the drawing part of the package.

use paged_ooxml::media;
use paged_ooxml::units::EMU_PER_PT;
use sheet_grid::Tracks;
use sheet_xlsx::error::XlsxError;
use sheet_xlsx::parts::drawing::{ItemPlace, Order};

use super::super::charts::ChartRanges;
use super::*;

/// The smallest side an object is given, in points; a line may have none.
const SMALLEST: f64 = 0.75;

/// Where a picture goes, in points from the sheet's corner. Without a side it
/// keeps its proportions, without both its size at 96 pixels to the inch.
#[derive(serde::Deserialize, Debug, Clone, Copy, PartialEq)]
pub struct PictureAt {
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub w: Option<f64>,
    #[serde(default)]
    pub h: Option<f64>,
}

/// What a new chart may be given beside its data.
#[derive(serde::Deserialize, Debug, Clone, Default, PartialEq)]
pub struct ChartOptions {
    /// Where it goes, in points from the sheet's corner; beside its data
    /// without.
    #[serde(default)]
    pub rect: Option<SheetRect>,
    /// The cells that name its series, one each. The chart follows them.
    #[serde(default)]
    pub names: Option<String>,
}

fn failed(e: XlsxError) -> SessionError {
    SessionError(e.to_string())
}

fn emu(pt: f64) -> i64 {
    (pt * EMU_PER_PT).round() as i64
}

/// What an object takes of the columns or the rows, in EMU.
struct Along {
    start: i64,
    size: i64,
    /// The track it starts and ends in, and how far into that.
    corners: [(u32, i64); 2],
}

/// A start and a length in points, kept on the sheet.
fn along(tracks: &Tracks, from: f64, size: f64, smallest: f64) -> Result<Along, SessionError> {
    if !from.is_finite() || !size.is_finite() {
        return Err(SessionError("The place of an object is a number.".into()));
    }
    if size < 0.0 {
        return Err(SessionError(
            "The width and the height of an object are not negative.".into(),
        ));
    }
    let end = tracks.end();
    let size = size.max(smallest).min(end);
    let from = from.max(0.0).min(end - size);
    let corner = |pt: f64| {
        let (track, into) = tracks.at(pt);
        (track, emu(into))
    };
    Ok(Along {
        start: emu(from),
        size: emu(size),
        corners: [corner(from), corner(from + size)],
    })
}

impl SheetSession {
    fn item_place(
        &self,
        sheet: u16,
        rect: &SheetRect,
        smallest: f64,
    ) -> Result<ItemPlace, SessionError> {
        let tracks = self.tracks_of(sheet);
        let x = along(&tracks.cols, rect.x, rect.w, smallest)?;
        let y = along(&tracks.rows, rect.y, rect.h, smallest)?;
        let corner = |(col, col_off), (row, row_off)| CellOffset {
            col,
            col_off,
            row,
            row_off,
        };
        Ok(ItemPlace {
            from: corner(x.corners[0], y.corners[0]),
            to: corner(x.corners[1], y.corners[1]),
            at: (x.start, y.start),
            size: (x.size, y.size),
        })
    }

    /// The object `id` of a sheet, as its index in the list.
    fn object_named(&self, sheet: u16, id: &str) -> Result<(Rc<Lying>, usize), SessionError> {
        self.check_sheet(sheet)?;
        let lying = self.lying_on(sheet);
        let at = lying.objects.iter().position(|o| o.id == id);
        let at =
            at.ok_or_else(|| SessionError(format!("There is no object {id:?} on the sheet.")))?;
        Ok((lying, at))
    }

    /// What the drawing part calls an object that may be placed.
    fn item_to_place(&self, sheet: u16, id: &str) -> Result<(String, bool), SessionError> {
        let (lying, at) = self.object_named(sheet, id)?;
        let object = &lying.objects[at];
        let may = self.allowed(sheet, object);
        if let Some(why) = may.why.filter(|_| !may.place) {
            return Err(SessionError(why));
        }
        match &object.what {
            What::Item(item) => Ok((item.id.clone(), object.is_line())),
            What::InCell(_) => Err(SessionError(format!("{id:?} has no place of its own."))),
        }
    }

    /// Lay a new chart on its sheet; answers its index.
    pub(in crate::session) fn lay_chart(
        &mut self,
        sheet: SheetId,
        chart: ChartModel,
        rect: &SheetRect,
    ) -> Result<u32, SessionError> {
        let to = self.item_place(sheet, rect, SMALLEST)?;
        let engine = self.engine.as_ref().expect("the engine is there");
        let (model, removed) = (engine.model(), &self.removed_charts);
        let made = self.doc.add_chart(sheet, chart, &to, model, removed);
        let index = made.map_err(failed)?;
        self.structure_changed = true;
        Ok(index)
    }

    /// Put the chart of a part elsewhere on its sheet.
    pub(in crate::session) fn put_chart(
        &mut self,
        sheet: SheetId,
        part: Option<&str>,
        rect: &SheetRect,
    ) -> Result<(), SessionError> {
        let items = self.doc.drawing_items(sheet);
        let shows = |i: &&DrawingItem| matches!(&i.item.content, Content::Chart(p) if Some(p.as_str()) == part);
        let Some(item) = items.iter().find(shows) else {
            return Ok(());
        };
        let to = self.item_place(sheet, rect, SMALLEST)?;
        self.doc.place_drawing_item(&item.id, &to).map_err(failed)
    }

    /// Put an object at `rect`, in points from the sheet's corner. How it is
    /// fixed to the cells stays: an object between two cells gets other
    /// cells, one of a fixed size another size.
    pub fn set_object_rect(
        &mut self,
        sheet: u16,
        id: &str,
        rect: &SheetRect,
    ) -> Result<(), SessionError> {
        let (item, line) = self.item_to_place(sheet, id)?;
        let to = self.item_place(sheet, rect, if line { 0.0 } else { SMALLEST })?;
        self.doc.place_drawing_item(&item, &to).map_err(failed)?;
        self.structure_changed = true;
        Ok(())
    }

    /// Take an object off its sheet, with the picture's file when nothing
    /// else shows it. A chart leaves its number empty, as
    /// [`Self::delete_chart`] does.
    pub fn delete_object(&mut self, sheet: u16, id: &str) -> Result<(), SessionError> {
        let (lying, at) = self.object_named(sheet, id)?;
        let object = &lying.objects[at];
        let may = self.allowed(sheet, object);
        if let Some(why) = may.why.filter(|_| !may.delete) {
            return Err(SessionError(why));
        }
        match &object.what {
            What::Item(item) => {
                let charts = self.doc.remove_drawing_item(&item.id).map_err(failed)?;
                self.removed_charts.extend(charts);
            }
            What::InCell(_) => {}
        }
        self.structure_changed = true;
        Ok(())
    }

    /// Move an object among the ones of its sheet: `front`, `forward`,
    /// `backward` or `back`. Answers its id, which a picture's place in the
    /// order is part of.
    pub fn order_object(&mut self, sheet: u16, id: &str, to: &str) -> Result<String, SessionError> {
        let order = match to {
            "front" => Order::Front,
            "forward" => Order::Forward,
            "backward" => Order::Backward,
            "back" => Order::Back,
            _ => {
                return Err(SessionError(format!(
                    "{to:?} is no place in the order (front, forward, backward, back)."
                )))
            }
        };
        let (item, _) = self.item_to_place(sheet, id)?;
        let moved = self.doc.order_drawing_item(&item, order).map_err(failed)?;
        self.structure_changed = true;
        Ok(match id.starts_with("chart:") {
            true => id.to_string(),
            false => moved,
        })
    }

    /// A sheet something new may be laid on.
    fn guard_new_object(&self, sheet: u16) -> Result<(), SessionError> {
        self.check_sheet(sheet)?;
        self.guard_allow(sheet, Allow::EditObjects)?;
        if self.doc.chartsheets.contains(&sheet) {
            return Err(SessionError(
                "This sheet is a chart. Go to a worksheet first.".into(),
            ));
        }
        Ok(())
    }

    /// Lay a picture over the cells, on top of what is there; answers its id.
    /// It moves with the cells under it and keeps its size. What kind of
    /// picture it is, its bytes say; one Excel does not show is refused.
    pub fn add_picture(
        &mut self,
        sheet: u16,
        bytes: &[u8],
        at: &PictureAt,
        name: &str,
    ) -> Result<String, SessionError> {
        self.guard_new_object(sheet)?;
        let (w, h) = match (at.w, at.h) {
            (Some(w), Some(h)) => (w, h),
            sides => {
                let (w, h) = media::pixel_size(bytes)
                    .map(|(w, h)| (f64::from(w) * 0.75, f64::from(h) * 0.75))
                    .filter(|(w, h)| *w > 0.0 && *h > 0.0)
                    .ok_or_else(|| {
                        SessionError("The file does not say how large the picture is.".into())
                    })?;
                match sides {
                    (Some(wide), _) => (wide, wide * h / w),
                    (_, Some(high)) => (high * w / h, high),
                    _ => (w, h),
                }
            }
        };
        let rect = SheetRect {
            x: at.x,
            y: at.y,
            w,
            h,
        };
        let to = self.item_place(sheet, &rect, SMALLEST)?;
        let id = self
            .doc
            .add_drawing_picture(sheet, bytes, name, &to)
            .map_err(failed)?;
        self.structure_changed = true;
        Ok(id)
    }

    /// [`Self::add_chart`] with the chart where the host wants it, and with
    /// series that are named by cells ([`Self::chart_data`] finds them).
    #[allow(clippy::too_many_arguments)]
    pub fn add_chart_at(
        &mut self,
        sheet: u16,
        values: &str,
        categories: &str,
        kind: &str,
        title: &str,
        series_in: &str,
        options: &ChartOptions,
    ) -> Result<u32, SessionError> {
        self.guard_new_object(sheet)?;
        let ranges = ChartRanges {
            values,
            categories,
            series_in,
            names: options.names.as_deref().unwrap_or_default(),
        };
        self.author_chart(sheet, &ranges, kind, title, options.rect)
    }
}
