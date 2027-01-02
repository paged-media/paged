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

//! The pictures a surface that is no page was given, by the keys its scenes
//! name them with, and what their filters make of them.

use std::cell::RefCell;
use std::collections::HashMap;

use bytes::Bytes;
use paged_compose::DecodedImage;
use paged_model::RasterOp;
use paged_view_scene::ViewPicture;

use crate::pipeline::{decode_image_bytes, image_adjust};

/// The pixels a point has when filters are applied: a screen of two pixels a
/// point at 200 %.
const PX_PER_PT: f32 = 5.0;

/// How many filtered pictures are kept.
const KEEP_FILTERED: usize = 24;

struct Filtered {
    picture: String,
    /// The filters, the scale they were applied at and the opacity.
    how: String,
    image: DecodedImage,
}

#[derive(Default)]
pub struct ViewPictures {
    /// `None`: it was given and cannot be read.
    given: HashMap<String, Option<DecodedImage>>,
    filtered: RefCell<Vec<Filtered>>,
}

impl ViewPictures {
    /// Keep the picture in `bytes` under `key`, in place of one that was
    /// there. `false` when it is of a kind the engine does not read.
    pub fn set(&mut self, key: &str, bytes: &[u8]) -> bool {
        self.forget(Some(key));
        let image = decode_image_bytes(bytes, Default::default());
        let readable = image.is_some();
        self.given.insert(key.to_string(), image);
        readable
    }

    /// Let one picture go, or all of them.
    pub fn forget(&mut self, key: Option<&str>) {
        let filtered = self.filtered.get_mut();
        match key {
            Some(key) => {
                self.given.remove(key);
                filtered.retain(|f| f.picture != key);
            }
            None => {
                self.given.clear();
                filtered.clear();
            }
        }
    }

    /// Whether a picture was given under `key`, readable or not.
    pub fn has(&self, key: &str) -> bool {
        self.given.contains_key(key)
    }

    /// The pixels `picture` shows.
    pub fn image(&self, picture: &ViewPicture) -> Option<DecodedImage> {
        let image = self.given.get(&picture.key)?.as_ref()?;
        let filters: Vec<RasterOp> = match picture.filters.as_str() {
            "" => Vec::new(),
            json => serde_json::from_str(json).unwrap_or_default(),
        };
        if filters.is_empty() && picture.opacity >= 1.0 {
            return Some(image.clone());
        }
        let shown = picture.src.map_or(1.0, |s| s.w.max(1e-3));
        let pt_per_px = picture.dest.w / (shown * image.width.max(1) as f32);
        let scale = image_adjust::display_scale(Some(PX_PER_PT), pt_per_px);
        let opacity = picture.opacity.clamp(0.0, 1.0);
        let how = format!("{}@{scale}@{opacity}", picture.filters);
        let mut kept = self.filtered.borrow_mut();
        let at = kept
            .iter()
            .position(|f| f.picture == picture.key && f.how == how);
        let found = match at {
            Some(at) => kept.remove(at),
            None => Filtered {
                picture: picture.key.clone(),
                how,
                image: faded(
                    image_adjust::adjust_decoded(image, &filters, scale)?,
                    opacity,
                ),
            },
        };
        let image = found.image.clone();
        // The one used last is the last to go.
        kept.push(found);
        if kept.len() > KEEP_FILTERED {
            kept.remove(0);
        }
        Some(image)
    }
}

fn faded(image: DecodedImage, opacity: f32) -> DecodedImage {
    if opacity >= 1.0 {
        return image;
    }
    let mut rgba = image.rgba.to_vec();
    for px in rgba.as_chunks_mut::<4>().0 {
        px[3] = (f32::from(px[3]) * opacity).round() as u8;
    }
    DecodedImage {
        rgba: Bytes::from(rgba),
        ..image
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use paged_view_scene::ViewRect;

    fn png(rgb: [u8; 3]) -> Vec<u8> {
        let mut out = std::io::Cursor::new(Vec::new());
        image::RgbImage::from_pixel(8, 4, image::Rgb(rgb))
            .write_to(&mut out, image::ImageFormat::Png)
            .expect("a png");
        out.into_inner()
    }

    #[test]
    fn a_picture_is_kept_until_it_is_forgotten() {
        let mut pictures = ViewPictures::default();
        let asked = ViewPicture::new("a", ViewRect::new(0.0, 0.0, 8.0, 4.0));
        assert!(pictures.image(&asked).is_none());
        assert!(pictures.set("a", &png([200, 100, 0])));
        assert!(!pictures.set("b", b"no picture"));
        // It was given: there is no use in asking for it again.
        assert!(pictures.has("b"));
        let image = pictures.image(&asked).expect("a picture");
        assert_eq!((image.width, image.height), (8, 4));
        pictures.forget(Some("a"));
        assert!(!pictures.has("a") && pictures.has("b"));
        pictures.forget(None);
        assert!(!pictures.has("b"));
    }

    #[test]
    fn filters_and_opacity_change_the_pixels_once() {
        let mut pictures = ViewPictures::default();
        pictures.set("a", &png([200, 100, 0]));
        let inverted = ViewPicture {
            filters: r#"[{"op":"invert"}]"#.to_string(),
            opacity: 0.5,
            ..ViewPicture::new("a", ViewRect::new(0.0, 0.0, 8.0, 4.0))
        };
        let image = pictures.image(&inverted).expect("a picture");
        assert_eq!(image.rgba[..4], [55, 155, 255, 128]);
        let again = pictures.image(&inverted).expect("a picture");
        assert_eq!(image.rgba.as_ptr(), again.rgba.as_ptr());
        // The picture of the same name that came later is another one.
        pictures.set("a", &png([0, 0, 0]));
        let image = pictures.image(&inverted).expect("a picture");
        assert_eq!(image.rgba[..3], [255, 255, 255]);
    }

    #[test]
    fn no_more_filtered_pictures_are_kept_than_allowed() {
        let mut pictures = ViewPictures::default();
        pictures.set("a", &png([200, 100, 0]));
        for i in 0..2 * KEEP_FILTERED {
            let faded = ViewPicture {
                opacity: i as f32 / 100.0,
                ..ViewPicture::new("a", ViewRect::new(0.0, 0.0, 8.0, 4.0))
            };
            pictures.image(&faded).expect("a picture");
        }
        assert_eq!(pictures.filtered.borrow().len(), KEEP_FILTERED);
    }
}
