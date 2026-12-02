-- SOS button: which phones get SOS alerts, and each time SOS is pressed (with who answered).
ALTER TABLE subscriptions ADD COLUMN sos INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS sos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  by TEXT NOT NULL DEFAULT '',
  test INTEGER NOT NULL DEFAULT 0,
  lat REAL,
  lon REAL,
  accuracy INTEGER,
  alerts INTEGER NOT NULL DEFAULT 0,
  last_sent_at TEXT,
  acked_at TEXT,
  acked_by TEXT,
  ended_at TEXT
);
