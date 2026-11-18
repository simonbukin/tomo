//! Local usage insights: which commands, settings, and controls a person used, kept on this machine only.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// One use of a feature: `kind` is `command`, `ui`, `click`, or `open`; `name` is a command id, a setting, or a
/// control's label; `detail` is a short value or the surface it sits in. Never a path, a branch, or typed text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct InsightEvent {
    pub at_ms: u64,
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct InsightCount {
    pub kind: String,
    pub name: String,
    pub detail: Option<String>,
    pub count: u64,
    pub last_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct InsightsReport {
    pub since_ms: u64,
    pub first_ms: Option<u64>,
    pub counts: Vec<InsightCount>,
    /// Catalog entries (`kind:name`) with no use since `since_ms`.
    pub unused: Vec<String>,
}
