CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  sid TEXT
);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_name_at ON shipsite_events(name, occurred_at);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_path_at ON shipsite_events(path, occurred_at);
