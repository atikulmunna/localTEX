//! Runs the first-launch LaTeX setup from a terminal, printing its progress.
//! Usage: cargo run --example setup [-- <LaTeX bin folder>]
use localtex_core::setup::{self, Event};
use std::sync::atomic::AtomicBool;

fn main() {
    let directory = std::env::args().nth(1);
    let started = std::time::Instant::now();
    let result = setup::run(
        &directory,
        &AtomicBool::new(false),
        &mut |event| match event {
            Event::Step { step, state, text } => println!(
                "{:6.1}s [{step:?}] {state:?}: {text}",
                started.elapsed().as_secs_f32()
            ),
            Event::Progress {
                step,
                done,
                total,
                bytes,
                text,
            } => {
                let amount = if bytes {
                    format!("{}/{} MB", done / 1_000_000, total / 1_000_000)
                } else {
                    format!("{done}/{total}")
                };
                println!("{:6.1}s [{step:?}] {amount} {text}", started.elapsed().as_secs_f32())
            }
            Event::Line { .. } => {}
        },
    );
    let seconds = started.elapsed().as_secs_f32();
    match result {
        Ok(outcome) => println!(
            "Ready in {seconds:.1}s: {} (installed: {:?}, left for later: {:?})",
            outcome.distribution, outcome.installed, outcome.later
        ),
        Err(failure) => {
            println!(
                "Failed after {seconds:.1}s at {:?} ({:?}): {}",
                failure.step, failure.problem, failure.text
            );
            std::process::exit(1);
        }
    }
}
