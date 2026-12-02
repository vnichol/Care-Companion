-- Blood pressure, heart rate and oxygen readings. Any of them can be left out.
CREATE TABLE IF NOT EXISTS vitals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  systolic INTEGER,
  diastolic INTEGER,
  pulse INTEGER,
  spo2 INTEGER,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT ''
);
