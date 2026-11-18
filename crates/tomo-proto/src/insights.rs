//! Local usage insights: product events, kept on this machine only, that an agent can query.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use ts_rs::TS;

/// One thing a person or an agent did: `name` is a dotted event (`menu.opened`) or a daemon call (`call.pane_swap`).
/// `props` are short words that describe it (`via: "palette"`), never a path, a branch, or typed text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct InsightEvent {
    pub at_ms: u64,
    pub name: String,
    /// `app`, `cli`, `agent`, or `daemon`. The daemon sets it for the calls it records.
    #[serde(default = "app_source")]
    pub source: String,
    #[serde(default)]
    #[ts(type = "Record<string, string | number | boolean>")]
    pub props: BTreeMap<String, serde_json::Value>,
}

fn app_source() -> String {
    "app".into()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct InsightCount {
    pub name: String,
    pub count: u64,
    pub last_ms: u64,
    #[ts(type = "Record<string, number>")]
    pub by_source: BTreeMap<String, u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct InsightsReport {
    pub since_ms: u64,
    pub first_ms: Option<u64>,
    pub counts: Vec<InsightCount>,
    /// Catalog entries with no event since `since_ms`: an event name, or `command:<id>` for a command never run.
    pub unused: Vec<String>,
}

/// The result of a read-only SQL query over the insights.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct InsightsTable {
    pub columns: Vec<String>,
    #[ts(type = "Array<Array<unknown>>")]
    pub rows: Vec<Vec<serde_json::Value>>,
    /// True when the query had more rows than the limit.
    pub truncated: bool,
}
