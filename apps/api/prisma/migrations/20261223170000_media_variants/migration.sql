-- Dérivés WebP des photos publiques (miniature, affichage), produits après le contrôle antivirus.
ALTER TABLE "media_files" ADD COLUMN "variants" JSONB;
