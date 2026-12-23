-- CreateTable
CREATE TABLE "invoice_sequences" (
    "series" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "invoice_sequences_pkey" PRIMARY KEY ("series","year")
);

ALTER TABLE "invoice_sequences" ADD CONSTRAINT "invoice_sequences_last_chk" CHECK ("last" >= 0);

-- Une facture émise ne change plus de montant ni de numéro (seuls statut et paiement évoluent).
CREATE FUNCTION fasorent_invoice_issued_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'DRAFT' AND (NEW."number" IS DISTINCT FROM OLD."number" OR NEW."amount" IS DISTINCT FROM OLD."amount"
      OR NEW."taxAmount" IS DISTINCT FROM OLD."taxAmount" OR NEW."lines"::text IS DISTINCT FROM OLD."lines"::text) THEN
    RAISE EXCEPTION 'facture % émise : numéro, montants et lignes non modifiables', OLD."number";
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invoices_issued_guard BEFORE UPDATE ON "invoices" FOR EACH ROW EXECUTE FUNCTION fasorent_invoice_issued_guard();
CREATE TRIGGER invoices_no_delete BEFORE DELETE ON "invoices" FOR EACH ROW EXECUTE FUNCTION fasorent_append_only();
