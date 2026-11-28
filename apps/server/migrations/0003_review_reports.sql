-- Daily review agent: one row per review, with what it found and changed.
CREATE TABLE IF NOT EXISTS review_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  lookback_days INTEGER NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'schedule',
  summary TEXT NOT NULL,
  changes TEXT NOT NULL,
  explanation TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_review_reports_created ON review_reports(created_at);
