-- FasoRent — contraintes métier non exprimables dans le schéma Prisma.
-- Chaque bloc cite l'exigence qu'il garantit (FASORENT-SPEC-001).

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS postgis;

-- ───────────── 1. Recherche et géolocalisation (§4.1) ─────────────
ALTER TABLE "listings"
  ADD COLUMN "location" geography(Point,4326) GENERATED ALWAYS AS (
    CASE WHEN "latitude" IS NOT NULL AND "longitude" IS NOT NULL
      THEN ST_SetSRID(ST_MakePoint("longitude"::float8, "latitude"::float8), 4326)::geography
    END) STORED,
  ADD COLUMN "searchVector" tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('french', coalesce("title", '')), 'A') ||
    setweight(to_tsvector('french', coalesce("description", '')), 'B') ||
    setweight(to_tsvector('simple', coalesce("city", '') || ' ' || coalesce("commune", '') || ' ' || coalesce("district", '')), 'C')
  ) STORED;

CREATE INDEX "listings_searchVector_idx" ON "listings" USING GIN ("searchVector");
CREATE INDEX "listings_location_idx" ON "listings" USING GIST ("location");
CREATE INDEX "listings_title_trgm_idx" ON "listings" USING GIN ("title" gin_trgm_ops);

-- ───────────── 2. Aucune double réservation (§4.5, REC-006) ─────────────
-- La base refuse elle-même deux occupations actives qui se chevauchent sur une unité,
-- quelle que soit la concurrence des requêtes. Les blocages HOLD expirés sont libérés
-- (releasedAt) par le worker et par le service de réservation avant toute insertion.
ALTER TABLE "asset_occupancies"
  ADD CONSTRAINT "asset_occupancies_period_chk" CHECK ("endsAt" > "startsAt"),
  ADD CONSTRAINT "asset_occupancies_source_chk" CHECK (
    ("source" = 'BOOKING' AND "bookingItemId" IS NOT NULL AND "blockId" IS NULL) OR
    ("source" = 'HOLD' AND "bookingItemId" IS NOT NULL AND "blockId" IS NULL AND "expiresAt" IS NOT NULL) OR
    ("source" = 'BLOCK' AND "blockId" IS NOT NULL AND "bookingItemId" IS NULL)),
  ADD CONSTRAINT "asset_occupancies_no_overlap" EXCLUDE USING gist (
    "assetId" WITH =,
    tstzrange("startsAt", "endsAt", '[)') WITH &&
  ) WHERE ("releasedAt" IS NULL);

-- ───────────── 3. Périodes cohérentes ─────────────
ALTER TABLE "bookings"            ADD CONSTRAINT "bookings_period_chk"            CHECK ("endsAt" > "startsAt");
ALTER TABLE "availability_blocks" ADD CONSTRAINT "availability_blocks_period_chk" CHECK ("endsAt" > "startsAt");
ALTER TABLE "maintenance_records" ADD CONSTRAINT "maintenance_records_period_chk" CHECK ("endsAt" > "startsAt");
ALTER TABLE "seasonal_prices"     ADD CONSTRAINT "seasonal_prices_period_chk"     CHECK ("endsOn" >= "startsOn");
ALTER TABLE "promotions"          ADD CONSTRAINT "promotions_period_chk"          CHECK ("endsAt" > "startsAt");
ALTER TABLE "commission_rules"    ADD CONSTRAINT "commission_rules_period_chk"    CHECK ("effectiveTo" IS NULL OR "effectiveTo" > "effectiveFrom");

-- ───────────── 4. Montants (§12.2) ─────────────
ALTER TABLE "listings" ADD CONSTRAINT "listings_amounts_chk"
  CHECK ("basePriceAmount" >= 0 AND "depositAmount" >= 0);
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_amounts_chk" CHECK (
  "subtotalAmount" >= 0 AND "deliveryAmount" >= 0 AND "feesAmount" >= 0 AND
  "renterServiceFeeAmount" >= 0 AND "taxAmount" >= 0 AND "totalAmount" >= 0 AND "depositAmount" >= 0);
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_chk"
  CHECK ("quantity" > 0 AND "unitPriceAmount" >= 0 AND "lineAmount" >= 0 AND "depositAmount" >= 0);
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_amount_chk" CHECK ("amount" > 0);
ALTER TABLE "refunds"   ADD CONSTRAINT "refunds_amount_chk"   CHECK ("amount" > 0);
ALTER TABLE "payouts"   ADD CONSTRAINT "payouts_amount_chk"   CHECK ("amount" > 0);
ALTER TABLE "deposits"  ADD CONSTRAINT "deposits_amount_chk"
  CHECK ("amount" >= 0 AND "retainedAmount" >= 0 AND "retainedAmount" <= "amount");
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_amount_chk" CHECK ("amount" >= 0 AND "baseAmount" >= 0);
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_value_chk" CHECK (
  ("rateBps" IS NOT NULL OR "fixedAmount" IS NOT NULL) AND
  ("rateBps" IS NULL OR "rateBps" BETWEEN 0 AND 10000) AND
  ("fixedAmount" IS NULL OR "fixedAmount" >= 0) AND
  ("minAmount" IS NULL OR "maxAmount" IS NULL OR "minAmount" <= "maxAmount"));
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amount_chk" CHECK ("amount" >= 0 AND "taxAmount" >= 0);

-- ───────────── 5. Règles de cohérence ─────────────
-- Paiement direct : jamais de prestataire ; paiement plateforme : toujours un prestataire (§6.1)
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_method_chk" CHECK (
  ("method" = 'DIRECT' AND "providerId" IS NULL) OR ("method" = 'PLATFORM' AND "providerId" IS NOT NULL));
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_rating_chk" CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_not_self_chk" CHECK ("authorUserId" <> "subjectUserId");
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_not_self_chk" CHECK ("renterUserId" <> "ownerUserId");
-- Propriétaire unique : un utilisateur OU une organisation
ALTER TABLE "verifications"   ADD CONSTRAINT "verifications_subject_chk"   CHECK (num_nonnulls("userId", "organizationId") = 1);
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_owner_chk"   CHECK (num_nonnulls("userId", "organizationId") = 1);
ALTER TABLE "inventory_locations" ADD CONSTRAINT "inventory_locations_owner_chk" CHECK (num_nonnulls("ownerUserId", "organizationId") = 1);
ALTER TABLE "delivery_zones"  ADD CONSTRAINT "delivery_zones_owner_chk"    CHECK (num_nonnulls("ownerUserId", "organizationId") = 1);
-- Un seul compte de versement par défaut par bénéficiaire
CREATE UNIQUE INDEX "payout_accounts_default_user_uq" ON "payout_accounts" ("userId")
  WHERE "isDefault" AND "deletedAt" IS NULL AND "userId" IS NOT NULL;
CREATE UNIQUE INDEX "payout_accounts_default_org_uq" ON "payout_accounts" ("organizationId")
  WHERE "isDefault" AND "deletedAt" IS NULL AND "organizationId" IS NOT NULL;

-- ───────────── 6. Grand livre immuable et cohérent (§6.5, REC-011) ─────────────
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_amount_chk" CHECK ("amount" > 0);
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_sides_chk" CHECK ("debitAccountId" <> "creditAccountId");

CREATE FUNCTION fasorent_ledger_entry_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  d_cur char(3); c_cur char(3); r record;
BEGIN
  SELECT "currency" INTO d_cur FROM "ledger_accounts" WHERE "id" = NEW."debitAccountId";
  SELECT "currency" INTO c_cur FROM "ledger_accounts" WHERE "id" = NEW."creditAccountId";
  IF d_cur <> NEW."currency" OR c_cur <> NEW."currency" THEN
    RAISE EXCEPTION 'ledger: devise % incohérente avec les comptes (% / %)', NEW."currency", d_cur, c_cur
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reversesEntryId" IS NOT NULL THEN
    SELECT * INTO r FROM "ledger_entries" WHERE "id" = NEW."reversesEntryId";
    IF r."debitAccountId" <> NEW."creditAccountId" OR r."creditAccountId" <> NEW."debitAccountId"
       OR r."amount" <> NEW."amount" OR r."currency" <> NEW."currency" OR NEW."origin" <> 'REVERSAL' THEN
      RAISE EXCEPTION 'ledger: une contre-écriture doit inverser exactement l''écriture %', NEW."reversesEntryId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "ledger_entries_check" BEFORE INSERT ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION fasorent_ledger_entry_check();

-- ───────────── 7. Tables en ajout seul ─────────────
-- Écritures comptables, preuves de litige, journaux, transitions et contrats signés
-- ne sont jamais modifiés ni supprimés (§6.5, §8.4, §9.4).
CREATE FUNCTION fasorent_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'table % en ajout seul : % interdit', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ledger_entries', 'dispute_evidence', 'admin_actions', 'audit_logs',
                           'booking_events', 'contract_versions', 'contract_signatures',
                           'commissions', 'cancellation_policy_versions']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION fasorent_append_only()',
                   t || '_append_only', t);
  END LOOP;
END $$;

-- Règle de commission versionnée (§6.4) : seule la date de fin peut être posée ensuite
CREATE FUNCTION fasorent_commission_rule_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'commission_rules : suppression interdite, créer une nouvelle version'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (to_jsonb(NEW) - 'effectiveTo') <> (to_jsonb(OLD) - 'effectiveTo') THEN
    RAISE EXCEPTION 'commission_rules : seule "effectiveTo" est modifiable, créer une nouvelle version'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "commission_rules_guard" BEFORE UPDATE OR DELETE ON "commission_rules"
  FOR EACH ROW EXECUTE FUNCTION fasorent_commission_rule_guard();
