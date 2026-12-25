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
//! Where the session's presenters live: the one bound to the viewer's
//! canvas and a headless one for readbacks. Two places, because each may
//! come first and neither may hide the other: a thumbnail asked for before
//! the canvas is bound, or while its device is lost, runs on a headless
//! device, and the canvas can still be bound or recovered after it.
//!
//! Generic over the presenter, so the rules are tested natively (the
//! presenter itself exists on wasm32 only).

/// What the slots ask of a presenter.
pub trait Presents {
    /// Its device is gone: it draws nothing until it is recovered.
    fn is_lost(&self) -> bool;
    /// Give its surface a new size, in device pixels.
    fn resize(&mut self, width: u32, height: u32);
}

/// Why there is no presenter for the canvas.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotBound {
    /// No canvas was bound yet.
    Never,
    /// A new device for it is on its way.
    Recovering,
}

pub struct GpuSlots<P> {
    canvas: Option<P>,
    headless: Option<P>,
    recovering: bool,
    /// The size the canvas was given while it recovered.
    size: Option<(u32, u32)>,
}

impl<P> Default for GpuSlots<P> {
    fn default() -> Self {
        GpuSlots {
            canvas: None,
            headless: None,
            recovering: false,
            size: None,
        }
    }
}

impl<P: Presents> GpuSlots<P> {
    /// Whether a canvas is bound, its device lost or not.
    pub fn is_bound(&self) -> bool {
        self.canvas.is_some() || self.recovering
    }

    /// `presenter` draws the canvas; readbacks use it too from now on.
    pub fn bind(&mut self, presenter: P) {
        self.canvas = Some(presenter);
        self.headless = None;
    }

    /// The canvas's presenter.
    pub fn canvas(&mut self) -> Result<&mut P, NotBound> {
        let missing = if self.recovering {
            NotBound::Recovering
        } else {
            NotBound::Never
        };
        self.canvas.as_mut().ok_or(missing)
    }

    /// Resize the canvas's surface; one that is recovering gets the size
    /// with its new device. Nothing before a canvas is bound.
    pub fn resize(&mut self, width: u32, height: u32) {
        match self.canvas.as_mut() {
            Some(p) => p.resize(width, height),
            None if self.recovering => self.size = Some((width, height)),
            None => {}
        }
    }

    /// Take the canvas's presenter to ask for a new device. `None` when no
    /// canvas is bound or a recovery is under way.
    pub fn begin_recovery(&mut self) -> Option<P> {
        let presenter = self.canvas.take()?;
        self.recovering = true;
        Some(presenter)
    }

    /// The recovery ended: with the recovered presenter, or with the lost
    /// one when the browser gave no device, so that it can be tried again.
    pub fn end_recovery(&mut self, presenter: P) {
        self.recovering = false;
        let size = self.size.take();
        let bound = self.canvas.insert(presenter);
        if let Some((width, height)) = size {
            bound.resize(width, height);
        }
    }

    /// The presenter a readback runs on: the canvas's while its device
    /// works, else the headless one. `None`: make one and give it to
    /// [`GpuSlots::set_headless`].
    pub fn for_readback(&mut self) -> Option<&mut P> {
        let live = |p: &Option<P>| p.as_ref().is_some_and(|p| !p.is_lost());
        if live(&self.canvas) {
            self.canvas.as_mut()
        } else if live(&self.headless) {
            self.headless.as_mut()
        } else {
            None
        }
    }

    /// Keep `presenter` for readbacks, unless one that works came first.
    pub fn set_headless(&mut self, presenter: P) {
        if self.for_readback().is_none() {
            self.headless = Some(presenter);
        }
    }

    /// The canvas's presenter, to ask it something.
    pub fn bound(&self) -> Option<&P> {
        self.canvas.as_ref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Debug, Default, PartialEq)]
    struct Fake {
        name: &'static str,
        lost: bool,
        size: (u32, u32),
    }

    impl Presents for Fake {
        fn is_lost(&self) -> bool {
            self.lost
        }
        fn resize(&mut self, width: u32, height: u32) {
            self.size = (width, height);
        }
    }

    fn fake(name: &'static str) -> Fake {
        Fake {
            name,
            ..Fake::default()
        }
    }

    #[test]
    fn a_readback_before_the_canvas_leaves_it_to_be_bound() {
        let mut slots = GpuSlots::default();
        assert!(slots.for_readback().is_none());
        slots.set_headless(fake("headless"));
        assert!(!slots.is_bound(), "a headless device is no canvas");
        assert_eq!(slots.canvas().unwrap_err(), NotBound::Never);
        slots.bind(fake("canvas"));
        assert_eq!(slots.canvas().unwrap().name, "canvas");
        assert_eq!(slots.for_readback().unwrap().name, "canvas");
    }

    #[test]
    fn a_headless_presenter_that_comes_second_is_not_used() {
        let mut slots = GpuSlots::default();
        slots.bind(fake("canvas"));
        slots.set_headless(fake("headless"));
        assert_eq!(slots.for_readback().unwrap().name, "canvas");
    }

    #[test]
    fn a_resize_during_a_recovery_reaches_the_recovered_presenter() {
        let mut slots = GpuSlots::default();
        slots.bind(fake("canvas"));
        slots.resize(10, 10);
        let old = slots.begin_recovery().unwrap();
        assert!(slots.is_bound());
        assert_eq!(slots.canvas().unwrap_err(), NotBound::Recovering);
        assert!(slots.begin_recovery().is_none(), "one at a time");
        slots.resize(20, 30);
        slots.end_recovery(old);
        assert_eq!(slots.canvas().unwrap().size, (20, 30));
    }

    #[test]
    fn a_failed_recovery_can_be_tried_again_and_a_readback_does_not_hide_it() {
        let mut slots = GpuSlots::default();
        slots.bind(Fake {
            lost: true,
            ..fake("canvas")
        });
        let old = slots.begin_recovery().unwrap();
        slots.end_recovery(old);
        assert!(slots.for_readback().is_none(), "its device is lost");
        slots.set_headless(fake("headless"));
        assert_eq!(slots.for_readback().unwrap().name, "headless");
        assert!(slots.canvas().unwrap().lost, "presents still say so");
        let old = slots.begin_recovery().unwrap();
        slots.end_recovery(Fake { lost: false, ..old });
        assert_eq!(slots.for_readback().unwrap().name, "canvas");
    }
}
