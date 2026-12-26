-- 0025: padhard's shelf is shown as "Diva".
--
-- Owner, 2026-12-26, looking at the heygabi.ai catalogue cards: "change
-- Samantha to Diva". The label is what a person is SHOWN (card link, search
-- hit, series holder, GABI's shelf name, /status rows); see 0023 for why a
-- rename is a migration and not a hand UPDATE: a rebuild from git must keep it.
--
-- ⚠️ `owner_name` stays 'Samantha'. The designation line ("Samantha's ·
-- physical copies") names the PERSON; the link names the SHELF. Two columns.
--
-- Idempotent: keyed on id.

UPDATE estate_catalog SET label = 'Diva' WHERE id = 'library2';
