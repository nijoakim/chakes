#![allow(dead_code,unused_variables)]

use chakes_engine::*;

fn main() {
	let board = Board::new_orthodox();
	println!("Hello, Chakes!");
	println!("{}", board);
	let moveset = Moveset::new("1*");
	println!("{:?}", moveset);
}
