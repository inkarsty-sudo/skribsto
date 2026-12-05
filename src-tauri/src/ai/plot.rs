//! Plot architect: prompt building and resilient parsing for scene→beat
//! placement suggestions. Same discipline as the other AI readers — the
//! model's JSON arrives fenced, truncated, or half-forgotten, and none of
//! that may crash the board.

use serde_json::Value;

use crate::error::{AppError, AppResult};
use crate::models::PlotSuggestion;

/// One placement per scene at most; a blueprint bigger than this has
/// deeper problems than the model can solve.
const MAX_SUGGESTIONS: usize = 40;

pub fn plot_system_prompt() -> String {
    String::from(
        "You are a plot doctor placing scenes on a plot blueprint. You \
         receive the blueprint (ordered beats with ids and intents) and \
         the manuscript's scenes (ids, titles, synopses). Assign each \
         scene to the single beat it best serves; leave a scene out when \
         it serves no beat. Judge by the synopsis and title only.\n\n\
         Respond with ONLY a JSON array. Each element:\n\
         {\"documentId\": \"exact id from the scenes list\", \"beatId\": \
         \"exact id from the beats list\", \"reason\": \"one short \
         sentence\"}\n\
         Rules: every id must appear verbatim in the lists you were \
         given; at most one entry per scene; at most 40 entries; if \
         nothing fits, return []. No prose before or after the JSON, no \
         code fences.",
    )
}

/// Read the model's reply into validated suggestions. Unknown ids,
/// duplicate scenes and hollow rows are dropped; the order the model
/// chose is kept.
pub fn parse_suggestions(
    raw: &str,
    known_documents: &[String],
    known_beats: &[String],
) -> AppResult<Vec<PlotSuggestion>> {
    let value = super::audit::extract_json(raw).ok_or_else(|| {
        AppError::ai("the model's reply held no readable JSON — run it again")
    })?;

    let array: &[Value] = match &value {
        Value::Array(items) => items,
        Value::Object(map) => map
            .get("suggestions")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]),
        _ => {
            return Err(AppError::ai(
                "the model returned an unexpected shape — run it again",
            ))
        }
    };

    let mut suggestions = Vec::new();
    let mut seen_documents: Vec<String> = Vec::new();
    for item in array {
        if suggestions.len() >= MAX_SUGGESTIONS {
            break;
        }
        let Some(obj) = item.as_object() else {
            continue;
        };
        let document_id = obj
            .get("documentId")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let beat_id = obj
            .get("beatId")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let reason = obj
            .get("reason")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if document_id.is_empty() || beat_id.is_empty() {
            continue;
        }
        if !known_documents.iter().any(|id| *id == document_id) {
            continue; // Hallucinated scene id.
        }
        if !known_beats.iter().any(|id| *id == beat_id) {
            continue; // Hallucinated beat id.
        }
        if seen_documents.contains(&document_id) {
            continue; // One placement per scene.
        }
        seen_documents.push(document_id.clone());
        suggestions.push(PlotSuggestion {
            document_id,
            beat_id,
            reason,
        });
    }
    Ok(suggestions)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn docs() -> Vec<String> {
        vec!["d1".to_string(), "d2".to_string()]
    }

    fn beats() -> Vec<String> {
        vec!["b1".to_string(), "b2".to_string()]
    }

    #[test]
    fn parses_fenced_arrays_and_wrappers() {
        let fenced = "```json\n[{\"documentId\":\"d1\",\"beatId\":\"b1\",\
                      \"reason\":\"opens the story\"}]\n```";
        let got = parse_suggestions(fenced, &docs(), &beats()).expect("fenced");
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].document_id, "d1");

        let wrapped = "{\"suggestions\":[{\"documentId\":\"d2\",\
                       \"beatId\":\"b2\",\"reason\":\"the turn\"}]}";
        let got = parse_suggestions(wrapped, &docs(), &beats()).expect("wrapped");
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].beat_id, "b2");
    }

    #[test]
    fn drops_hallucinated_and_duplicate_rows() {
        let raw = "[\
            {\"documentId\":\"d1\",\"beatId\":\"b1\",\"reason\":\"ok\"},\
            {\"documentId\":\"d1\",\"beatId\":\"b2\",\"reason\":\"dup\"},\
            {\"documentId\":\"ghost\",\"beatId\":\"b1\",\"reason\":\"fake\"},\
            {\"documentId\":\"d2\",\"beatId\":\"nope\",\"reason\":\"fake\"},\
            {\"documentId\":\"\",\"beatId\":\"b1\",\"reason\":\"hollow\"}\
        ]";
        let got = parse_suggestions(raw, &docs(), &beats()).expect("parse");
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].document_id, "d1");
        assert_eq!(got[0].beat_id, "b1");
    }

    #[test]
    fn garbage_is_a_kind_error() {
        assert!(parse_suggestions("sorry, no JSON here", &docs(), &beats()).is_err());
        assert!(parse_suggestions("\"just a string\"", &docs(), &beats()).is_err());
    }
}
