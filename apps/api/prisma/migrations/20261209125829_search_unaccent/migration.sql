-- Recherche insensible aux accents (§4.1) : « reception » doit trouver « réception ».
-- Les saisies sur mobile omettent souvent les accents.
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE TEXT SEARCH CONFIGURATION fasorent_fr (COPY = french);
ALTER TEXT SEARCH CONFIGURATION fasorent_fr
  ALTER MAPPING FOR hword, hword_part, word WITH unaccent, french_stem;

CREATE TEXT SEARCH CONFIGURATION fasorent_simple (COPY = simple);
ALTER TEXT SEARCH CONFIGURATION fasorent_simple
  ALTER MAPPING FOR hword, hword_part, word WITH unaccent, simple;

-- PostgreSQL 16 ne permet pas de changer l'expression d'une colonne générée : on la recrée.
DROP INDEX "listings_searchVector_idx";
ALTER TABLE "listings" DROP COLUMN "searchVector";
ALTER TABLE "listings" ADD COLUMN "searchVector" tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('fasorent_fr', coalesce("title", '')), 'A') ||
  setweight(to_tsvector('fasorent_fr', coalesce("description", '')), 'B') ||
  setweight(to_tsvector('fasorent_simple', coalesce("city", '') || ' ' || coalesce("commune", '') || ' ' || coalesce("district", '')), 'C')
) STORED;
CREATE INDEX "listings_searchVector_idx" ON "listings" USING GIN ("searchVector");
