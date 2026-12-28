#![allow(dead_code,unused_variables)]

use crate::pos::*;
use std::collections::HashSet;
use std::ops::Range;

#[derive(Debug)]
pub enum MoveType {
	Normal,
	Leap,
	Hop,
	Locust,
}

#[derive(Debug)]
pub struct Moveset {
	moves: Vec<Vec<Move>>,
}

#[derive(Debug)]
pub struct Move {
	capture_friend: bool,
	capture_enemy:  bool,
	capture_none:   bool,
	initial_only:   bool,

	move_type:  MoveType,
	num_steps:  Range<i8>,
	diff_poses: HashSet<Pos>,
}

impl Moveset {
	pub fn new(move_set_str: impl Into<String>) -> Moveset {
		let moves = Vec::new();

		// let re = 

		Moveset {moves}
	}
}
