-- estate_auth 0024 — two visibility columns for Jamie's two catalogs,
-- provisioned 2026-12-08 from catalog_request #4 (games, bamie-games.heygabi.ai)
-- and #5 (books, bamie.heygabi.ai). Design: request-a-catalog-design.md §7.6a
-- row 9; the precedent is 0007_vis_library2.sql, whose header carries the
-- reasoning in full.
--
-- ⚠️ Named for the CATALOG (`games2`, `library3`), never the person or the
-- hostname: hostnames are temporary, columns are forever.
--
-- ⚠️ DEFAULT 0 — the deliberate opposite of 0002's DEFAULT 1. These are another
-- household's shelves: nobody sees them until switched on by hand, and the
-- backfill of every existing row is 0. An approval that does not deliberately
-- widen grants NOTHING here.
--
-- Purely additive: two ADD COLUMNs, no DROP, no rebuild.
ALTER TABLE estate_user ADD COLUMN vis_games2 INTEGER NOT NULL DEFAULT 0 CHECK (vis_games2 IN (0, 1));
ALTER TABLE estate_user ADD COLUMN vis_library3 INTEGER NOT NULL DEFAULT 0 CHECK (vis_library3 IN (0, 1));
