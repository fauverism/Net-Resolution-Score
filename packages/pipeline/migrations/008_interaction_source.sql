-- Where each interaction came from: synthetic seed data or a real import.
-- Keeps the two from mixing, and stops `seed` from wiping imported conversations.
ALTER TABLE interactions ADD COLUMN source TEXT NOT NULL DEFAULT 'seed'
  CHECK (source IN ('seed', 'import'));
