-- index_catalog 0007 — entry.source widens to Jamie's two catalogs, provisioned 2026-12-08:
-- library3 (bamie.heygabi.ai, books) and games2 (bamie-games.heygabi.ai, games).
-- Owner, 2026-12-08: "Yes, now" (put her catalogs in the estate search index).
--
-- A verbatim copy of 0006 with ONE line changed: SQLite cannot ALTER a CHECK, so
-- the table is rebuilt. Column-NAMED copy (verified against the live remote
-- PRAGMA table_info(entry) the same day: 18 columns, identical order) and all
-- four PARTIAL indexes re-created after the rename. Widened, never dropped — the
-- constraint is what makes a typo'd source loud.
--
-- ⚠️ "wrangler d1 migrations list --remote" saying "No migrations to apply" is
-- TRUE and not the question for a NEW source: nothing pending, one required.

CREATE TABLE entry_new (
  source          TEXT NOT NULL CHECK (source IN ('game','library','audiobook','library2','library3','games2')),
  source_id       TEXT NOT NULL,           -- id in the owning catalog
  title           TEXT NOT NULL,           -- display, the source's spelling
  creator         TEXT,                    -- author (books); NULL for games
  title_fold      TEXT,                    -- computed on write; NULL when the fold is empty
  work_fold       TEXT,                    -- books only; NULL for games and degenerate folds
  universe        TEXT,                    -- from universes.json, resolved on write
  series          TEXT,
  series_index    REAL,
  year            INTEGER,                 -- identity component for games
  publisher       TEXT,                    -- identity component for games
  format          TEXT NOT NULL,           -- 'boardgame' / 'audiobook' / 'hardcover' / …
  kind            TEXT,                    -- games: base/expansion/accessory/promo/upgrade
  parent_source_id TEXT,                   -- expansions point at their base game
  cover_url       TEXT,
  detail_url      TEXT,
  pushed_at       TEXT NOT NULL,
  series_slug     TEXT,                    -- 0004's registry key; NULL is a real answer
  PRIMARY KEY (source, source_id)
);

INSERT INTO entry_new (
  source, source_id, title, creator, title_fold, work_fold, universe,
  series, series_index, year, publisher, format, kind, parent_source_id,
  cover_url, detail_url, pushed_at, series_slug
)
SELECT
  source, source_id, title, creator, title_fold, work_fold, universe,
  series, series_index, year, publisher, format, kind, parent_source_id,
  cover_url, detail_url, pushed_at, series_slug
FROM entry;

DROP TABLE entry;

ALTER TABLE entry_new RENAME TO entry;

-- The indexes went with the dropped table. Re-created verbatim from 0001 and
-- 0004 — all four PARTIAL, so the NULL-fold refusals stay out of the join
-- indexes entirely, which is 0001's own point and not a detail to re-derive.
CREATE INDEX ix_entry_title_fold  ON entry(title_fold)  WHERE title_fold  IS NOT NULL;
CREATE INDEX ix_entry_work_fold   ON entry(work_fold)   WHERE work_fold   IS NOT NULL;
CREATE INDEX ix_entry_universe    ON entry(universe)    WHERE universe    IS NOT NULL;
CREATE INDEX ix_entry_series_slug ON entry(series_slug) WHERE series_slug IS NOT NULL;
