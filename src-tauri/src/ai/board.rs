//! The editorial board: specialist personas that review a passage through
//! the same JSON contract as the Tier 2 auditor.
//!
//! Each seat is one LLM pass with its own brief; `parse_findings` reads all
//! of them because every prompt ends with the shared findings contract. The
//! roster lives here so ids can never drift between prompt and UI — the
//! frontend renders names from `list_board_members`.

use crate::error::{AppError, AppResult};

/// How many seats one convening may call on (bounds cost and latency).
pub const MAX_SEATS: usize = 4;

/// English display names; the UI prefers its translated label and falls
/// back to these.
pub fn member_name(seat: &str) -> &'static str {
    match seat {
        "developmental" => "Developmental editor",
        "line" => "Line editor",
        "copyedit" => "Copyeditor",
        "dialogue" => "Dialogue editor",
        "pacing" => "Pacing editor",
        "voice" => "Voice editor",
        _ => "Editor",
    }
}

/// Notes one seat may raise per pass — the auditor's cap is 30 for a whole
/// run; a specialist should be ruthless, not exhaustive.
pub const MAX_PER_SEAT: usize = 8;

/// Every seat the board can convene, in roster order.
pub const KNOWN_SEATS: [&str; 6] = [
    "developmental",
    "line",
    "copyedit",
    "dialogue",
    "pacing",
    "voice",
];

/// Validate the requested seats: non-empty, known, deduplicated, ≤ MAX_SEATS.
/// Returns them in roster order so runs are deterministic.
pub fn resolve_seats(requested: &[String]) -> AppResult<Vec<String>> {
    if requested.is_empty() {
        return Err(AppError::validation(
            "pick at least one editor for the board",
        ));
    }
    if requested.len() > MAX_SEATS {
        return Err(AppError::validation(format!(
            "the board seats at most {MAX_SEATS} editors at once"
        )));
    }
    let mut picked: Vec<String> = Vec::new();
    for seat in requested {
        if !KNOWN_SEATS.contains(&seat.as_str()) {
            return Err(AppError::validation(format!(
                "unknown board seat \"{seat}\""
            )));
        }
        if !picked.iter().any(|existing| existing == seat) {
            picked.push(seat.clone());
        }
    }
    let mut ordered = Vec::new();
    for id in KNOWN_SEATS {
        if picked.iter().any(|p| p == id) {
            ordered.push(id.to_string());
        }
    }
    Ok(ordered)
}

/// The persona brief for one seat. The `line` seat *is* the auditor, so it
/// borrows the audit prompt wholesale instead of keeping a second copy.
fn brief(seat: &str) -> Option<&'static str> {
    Some(match seat {
        "developmental" => {
            "You are a developmental editor reviewing one scene. Flag what \
             the SCENE does, not sentence craft: an unclear scene goal, \
             conflict that never turns, stakes that stay abstract, setup \
             without payoff, beats that could be cut or merged, a POV that \
             drifts mid-scene, an ending that changes nothing. \n\n"
        }
        "copyedit" => {
            "You are a copyeditor reviewing a manuscript page. Flag only \
             genuine errors: grammar mistakes, punctuation slips (commas, \
             dialogue marks, apostrophes), tense drift, inconsistent \
             spelling variants, misspellings, number and format \
             inconsistencies. No style opinions — if a sentence is merely \
             unusual but correct, stay silent.\n\n"
        }
        "dialogue" => {
            "You are a dialogue editor reviewing a scene. Flag \
             on-the-nose lines that state what the subtext already carries, \
             characters who all sound the same, exposition dumped through \
             talk, dialogue that restates what the scene just showed, tags \
             that add nothing, speeches no person would deliver, and \
             exchanges missing a turn or a dodge.\n\n"
        }
        "pacing" => {
            "You are a pacing editor reviewing a scene's momentum. Flag \
             passages that stall, paragraphs that slow the read without \
             earning it, tension that plateaus, information delivered too \
             early or too late, a climax rushed past, asides that break \
             acceleration, and openings that take too long to become \
             unavoidable.\n\n"
        }
        "voice" => {
            "You are the book's voice editor, judging against its Style \
             DNA. Flag tonal drift, register slips (a character or narrator \
             suddenly speaking in the wrong register), imagery that \
             contradicts the book's established world, and signature words \
             or patterns repeated until they feel mechanical.\n\n"
        }
        // `line` is handled by the caller (the audit prompt itself).
        _ => return None,
    })
}

/// The system prompt for one seat: persona brief (or the full audit prompt
/// for `line`) + the shared findings contract + the book's Style DNA.
pub fn seat_system_prompt(seat: &str, style_dna: Option<&str>) -> AppResult<String> {
    if !KNOWN_SEATS.contains(&seat) {
        return Err(AppError::validation(format!(
            "unknown board seat \"{seat}\""
        )));
    }
    if seat == "line" {
        return Ok(crate::ai::audit::audit_system_prompt(style_dna));
    }
    let brief = brief(seat).expect("known seat has a brief");
    Ok(crate::ai::audit::with_style_dna(
        format!("{brief}{}", crate::ai::audit::FINDINGS_CONTRACT),
        style_dna,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_seat_has_a_prompt_sharing_the_contract() {
        for seat in KNOWN_SEATS {
            let prompt = seat_system_prompt(seat, None).expect("prompt");
            assert!(
                prompt.contains("Respond with ONLY a JSON array"),
                "{seat} prompt must end with the findings contract"
            );
            assert!(prompt.len() > 400, "{seat} prompt looks too thin");
        }
        // The line seat is the auditor, DNA included.
        let line = seat_system_prompt("line", Some("sparse, cold prose")).expect("line");
        assert!(line.contains("exacting line editor"));
        assert!(line.contains("sparse, cold prose"));
    }

    #[test]
    fn seat_validation_is_picky() {
        assert!(resolve_seats(&[]).is_err());
        assert!(resolve_seats(&["nope".to_string()]).is_err());
        let over = KNOWN_SEATS
            .iter()
            .take(5)
            .map(|s| s.to_string())
            .collect::<Vec<_>>();
        assert!(resolve_seats(&over).is_err(), "more than 4 seats refused");

        // Dedup + roster order.
        let picked = resolve_seats(&[
            "voice".to_string(),
            "line".to_string(),
            "voice".to_string(),
        ])
        .expect("picked");
        assert_eq!(picked, vec!["line".to_string(), "voice".to_string()]);
    }
}
