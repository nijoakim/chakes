#![allow(dead_code,unused_variables)]

use std::fmt;

pub enum Player {
	White,
	Black,
	Neutral,
}

impl Player {
	pub fn other(&self) -> Self {
		match self {
			Player::White   => Player::Black,
			Player::Black   => Player::White,
			Player::Neutral => Player::Neutral,
		}
	}
}

pub struct Piece {
	name:  String,
	owner: Player,
}

impl fmt::Display for Piece {
	fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
		// Set color and boldface
		match self.owner {
			Player::White   => write!(f, "\x1b[1;37m")?,
			Player::Black   => write!(f, "\x1b[1;34m")?,
			Player::Neutral => write!(f, "\x1b[1;32m")?,
		}

		// Write character
		if self.name == "Knight" {
			write!(f, "N")?;
		} else {
			match self.name.chars().next() {
				Some(c) => write!(f, "{c}")?,
				None    => write!(f, "?")?,
			}
		}

		// Restore color and boldface
		write!(f, "\x1b[0m")
	}
}

impl Piece {
	pub fn new(name: impl Into<String>, owner: Player) -> Self {
		Piece{name: name.into(), owner}
	}
}
