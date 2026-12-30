-- 0026: Skylar's board games are shown as "!Sky", Jamie's books as "Jamie".
--
-- Owner, 2026-12-30: "Change Skylar's board games to !Sky / And change just the
-- Bamie in books to Jamie". See 0023 for why a rename is a migration.
--
-- ⚠️ Two shelves now share each name (library + games, library3 + games2), on
-- purpose. Offered "!Sky games" to tell them apart, the owner said: "Remove
-- games just show our names". So a label is not unique: key on id or host.
--
-- ⚠️ `library3` was inserted by the provisioner, not by 0020. On a rebuild from
-- git alone that row does not exist yet and its UPDATE changes nothing.
--
-- Hosts and owner_name stay. Idempotent: keyed on id.

UPDATE estate_catalog SET label = '!Sky' WHERE id = 'games';
UPDATE estate_catalog SET label = 'Jamie' WHERE id = 'library3';
