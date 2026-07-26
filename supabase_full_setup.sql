-- ============================================================================
-- StationPro Naftal — INSTALLATION COMPLÈTE SUR UN NOUVEAU PROJET SUPABASE
-- ============================================================================
--
-- CE QUE FAIT CE FICHIER
--   1. Crée les 49 tables de l'application (schéma public)
--   2. Crée les 8 buckets de stockage (logos, photos, scans, documents…)
--   3. Crée les policies RLS (tables + storage) pour que l'app puisse lire/écrire
--   4. Crée le compte ADMIN dans auth.users (connexion immédiate)
--   5. Crée les RPC de provisionnement des comptes TRAVAILLEURS dans auth.users
--      (pompiste / chef_brigade / gérant / magasin) — connexion immédiate
--   6. Active le Realtime et insère les données par défaut
--
-- COMMENT L'EXÉCUTER
--   Supabase Dashboard → SQL Editor → New query → coller TOUT ce fichier → Run.
--   Le script est IDEMPOTENT : le relancer ne détruit aucune donnée.
--
-- APRÈS L'EXÉCUTION — 3 ÉTAPES OBLIGATOIRES
--   a) Section 9 : changez l'email / mot de passe admin AVANT de lancer le script.
--   b) Dashboard → Project Settings → API : copiez Project URL + anon key
--      dans le fichier .env de l'application :
--         VITE_SUPABASE_URL=https://VOTRE-PROJET.supabase.co
--         VITE_SUPABASE_ANON_KEY=eyJhbGciOi...
--      (Vite lit ces variables au BUILD : rebuild/redeploy après changement.)
--   c) Dashboard → Authentication → Providers → Email : décochez
--      "Confirm email" (sinon Supabase attend une validation par mail).
--      Le script pose aussi un trigger d'auto-confirmation (section 6.1) pour
--      que ça marche même si vous oubliez cette case.
--
-- NOTE DE SÉCURITÉ — À LIRE
--   Les policies RLS ci-dessous sont PERMISSIVES : tout utilisateur connecté
--   peut lire/écrire toutes les tables. C'est volontaire — c'est le modèle
--   actuel de l'application : les droits sont appliqués côté client via la
--   colonne `permissions` (jsonb) de chaque travailleur et via
--   WORKER_MODULE_NAV / useModulePermission. Un travailleur qui appellerait
--   l'API directement (hors interface) contournerait donc ces droits.
--   Tant que l'app reste un outil interne de station, c'est acceptable.
--   Pour durcir : voir la section 11 (policies par rôle, commentées).
-- ============================================================================


-- ============================================================================
-- SECTION 0 — EXTENSIONS
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;    -- gen_random_uuid(), crypt(), gen_salt()
CREATE EXTENSION IF NOT EXISTS "uuid-ossp"; -- uuid_generate_v4() (compat historique)


-- ============================================================================
-- SECTION 1 — FONCTION UTILITAIRE : updated_at automatique
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


-- ============================================================================
-- SECTION 2 — TABLES
-- ----------------------------------------------------------------------------
-- Ordre = ordre des dépendances (clés étrangères).
--
-- RÈGLES RESPECTÉES (dictées par le code de l'application) :
--   • `brigades.id` est TEXT (et non uuid) : toutes les FK vers brigades sont
--     donc TEXT. Ne pas changer — src/lib/supabase.ts et AppContext.tsx
--     écrivent des uuid sous forme de chaîne.
--   • CHAQUE table lue par dbSelect() DOIT avoir une colonne `created_at` :
--     dbSelect fait systématiquement .order('created_at', …). Sans elle, la
--     requête échoue avec "column created_at does not exist".
--   • Les ids sont générés par le client (crypto.randomUUID()), mais un DEFAULT
--     est posé pour les tables où l'app insère sans id (photos, items, liens…).
--   • Les URL d'images sont TOUJOURS stockées en TEXT dans la colonne *_url
--     (photo_url, image_url, logo_url, receipt_url, invoice_image_url…).
--     L'app y met l'URL publique renvoyée par uploadFile() → getPublicUrl().
-- ============================================================================

-- ── 2.1 Paramètres de la station (table à ligne unique) ─────────────────────
CREATE TABLE IF NOT EXISTS public.station_settings (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                   text NOT NULL DEFAULT 'Station Naftal',
  logo_url               text,                   -- URL bucket station-logos
  address                text,
  phone                  text,
  email                  text,
  fiscal_id              text,
  rc                     text,
  fuel_prices            jsonb NOT NULL DEFAULT '{"SUPER":14.80,"DIESEL":12.50,"ESSENCE":14.80,"GASOIL":12.50,"GPL":8.50}'::jsonb,
  fuel_buy_prices        jsonb NOT NULL DEFAULT '{"SUPER":0,"DIESEL":0,"ESSENCE":0,"GASOIL":0,"GPL":0}'::jsonb,
  conversion_tables      jsonb NOT NULL DEFAULT '{}'::jsonb,  -- { tankId: [{degree,liters}, …] }
  product_categories     jsonb NOT NULL DEFAULT '["Lubrifiants","Accessoires","Lavage","Magasin"]'::jsonb,
  expense_categories     jsonb NOT NULL DEFAULT '["Salaires","Entretien","Électricité","Eau","Loyer","Impôts","Divers"]'::jsonb,
  product_units          jsonb NOT NULL DEFAULT '["Pièce","Litre","Kg","Carton","Pack","Bidon"]'::jsonb,
  decalage_positif_actif boolean NOT NULL DEFAULT true,
  decalage_negatif_actif boolean NOT NULL DEFAULT true,
  decalage_positif_seuil numeric NOT NULL DEFAULT 0,
  decalage_negatif_seuil numeric NOT NULL DEFAULT 0,
  -- Garde-fou "ligne unique" : db.getSettings() utilise .maybeSingle(), qui
  -- renvoie une erreur 406 si la table contient 2 lignes. Cette colonne vaut
  -- toujours true et est UNIQUE → une 2e ligne est rejetée par la base.
  -- L'app ne connaît pas cette colonne : le DEFAULT s'en charge.
  singleton              boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_station_settings_updated ON public.station_settings;
CREATE TRIGGER trg_station_settings_updated BEFORE UPDATE ON public.station_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.2 Cuves ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tanks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  type            text NOT NULL CHECK (type IN ('ESSENCE','GASOIL','GPL','DIESEL','SUPER')),
  capacity        numeric NOT NULL DEFAULT 0,
  -- "current" est entre guillemets : niveau actuel en litres. C'est la valeur
  -- FAISANT AUTORITÉ pour l'affichage. Mise à jour uniquement via la RPC
  -- adjust_tank_level() (section 7) pour éviter les écritures concurrentes.
  "current"       numeric NOT NULL DEFAULT 0,
  degrees         numeric NOT NULL DEFAULT 0,   -- jauge, recalculée depuis conversion_tables
  alert_threshold numeric NOT NULL DEFAULT 0,
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_tanks_updated ON public.tanks;
CREATE TRIGGER trg_tanks_updated BEFORE UPDATE ON public.tanks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.3 Pistes ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tracks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);


-- ── 2.4 Pompes ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pumps (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number                      text,
  name                        text,
  tank_id                     uuid REFERENCES public.tanks(id)  ON DELETE SET NULL,
  track_id                    uuid REFERENCES public.tracks(id) ON DELETE SET NULL,
  type                        text CHECK (type IN ('ESSENCE','GASOIL','GPL','DIESEL','SUPER')),
  last_index                  numeric NOT NULL DEFAULT 0,
  status                      text NOT NULL DEFAULT 'Actif' CHECK (status IN ('Actif','Maintenance','Hors service')),
  current_brigade_start_index numeric,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_pumps_updated ON public.pumps;
CREATE TRIGGER trg_pumps_updated BEFORE UPDATE ON public.pumps
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.5 Pistolets (nozzles) ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pump_nozzles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pump_id     uuid NOT NULL REFERENCES public.pumps(id) ON DELETE CASCADE,
  name        text,
  last_index  numeric NOT NULL DEFAULT 0,
  start_index numeric NOT NULL DEFAULT 0,
  status      text NOT NULL DEFAULT 'Actif' CHECK (status IN ('Actif','Inactif')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_pump_nozzles_updated ON public.pump_nozzles;
CREATE TRIGGER trg_pump_nozzles_updated BEFORE UPDATE ON public.pump_nozzles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.6 Chauffeurs ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.drivers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  status     text DEFAULT 'Actif',
  phone      text,
  email      text,
  address    text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);


-- ── 2.7 Fournisseurs ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.suppliers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref             text,
  name            text NOT NULL,
  contact         text,
  phone           text,
  email           text,
  address         text,
  balance         numeric NOT NULL DEFAULT 0,
  total_purchases numeric NOT NULL DEFAULT 0,
  nif             text,
  nis             text,
  article         text,
  rc              text,
  type            text CHECK (type IS NULL OR type IN ('Carburant','Magasin')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_suppliers_updated ON public.suppliers;
CREATE TRIGGER trg_suppliers_updated BEFORE UPDATE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.8 Clients ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.clients (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  phone           text,
  cin             text,
  email           text,
  address         text,
  contact_person  text,
  balance         numeric NOT NULL DEFAULT 0,
  debt            numeric NOT NULL DEFAULT 0,
  credit_limit    numeric NOT NULL DEFAULT 0,
  payment_delay   numeric NOT NULL DEFAULT 0,
  type            text NOT NULL DEFAULT 'PARTICULIER' CHECK (type IN ('PARTICULIER','ENTREPRISE','GOUVERNEMENT')),
  payment_mode    text NOT NULL DEFAULT 'CASH'        CHECK (payment_mode IN ('CASH','CREDIT','ADVANCE')),
  nif             text,
  nis             text,
  article         text,
  rc              text,
  advance_balance numeric NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_clients_updated ON public.clients;
CREATE TRIGGER trg_clients_updated BEFORE UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.9 Transactions clients (recharges / paiements / ventes) ───────────────
CREATE TABLE IF NOT EXISTS public.client_transactions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id          uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  date               date NOT NULL DEFAULT CURRENT_DATE,
  type               text NOT NULL CHECK (type IN ('RECHARGE','PAYMENT','SALE')),
  amount             numeric NOT NULL DEFAULT 0,
  mode               text,
  receipt_number     text,
  receipt_photo_url  text,          -- URL bucket client-receipts
  notes              text,
  created_at         timestamptz NOT NULL DEFAULT now()
);


-- ── 2.10 Rendez-vous clients ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.client_appointments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id  uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  sale_id    uuid,
  date       date NOT NULL DEFAULT CURRENT_DATE,
  amount     numeric NOT NULL DEFAULT 0,
  notes      text,
  is_paid    boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);


-- ── 2.11 Rendez-vous fournisseurs ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.supplier_appointments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE,
  purchase_id uuid,
  date        date NOT NULL DEFAULT CURRENT_DATE,
  amount      numeric NOT NULL DEFAULT 0,
  notes       text,
  is_paid     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);


-- ── 2.12 Règlements de dette fournisseur ────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.supplier_debt_payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id      uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE,
  purchase_id      uuid,
  delivery_note_id uuid,
  date             date NOT NULL DEFAULT CURRENT_DATE,
  amount           numeric NOT NULL DEFAULT 0,
  total_due        numeric NOT NULL DEFAULT 0,
  rest             numeric NOT NULL DEFAULT 0,
  payment_mode     text CHECK (payment_mode IS NULL OR payment_mode IN ('ESPECES','CHEQUE','VIREMENT')),
  cheque_number    text,
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now()
);


-- ── 2.13 Marques produits ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.product_brands (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);


-- ── 2.14 Produits (magasin) ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.products (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref             text,
  name            text NOT NULL,
  category        text,
  buy_price       numeric NOT NULL DEFAULT 0,
  selling_price   numeric NOT NULL DEFAULT 0,
  stock           numeric NOT NULL DEFAULT 0,
  min_stock       numeric NOT NULL DEFAULT 0,
  barcode         text,
  image_url       text,     -- URL bucket product-images (photo du produit)
  unit            text,
  brand           text,
  brand_id        uuid REFERENCES public.product_brands(id) ON DELETE SET NULL,
  tva_rate        numeric NOT NULL DEFAULT 0,
  sell_by_details boolean NOT NULL DEFAULT false,
  detail_capacity numeric,
  detail_unit     text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_products_updated ON public.products;
CREATE TRIGGER trg_products_updated BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.15 Profils ADMIN ──────────────────────────────────────────────────────
-- id = auth.users.id. La présence d'une ligne ICI = l'utilisateur est admin.
-- get_my_role() (section 6.2) teste cette table EN PREMIER : ne JAMAIS créer de
-- ligne ici pour un travailleur, sinon il devient administrateur.
-- Le trigger handle_new_user (section 6.1) remplit cette table automatiquement.
CREATE TABLE IF NOT EXISTS public.admin_profiles (
  id          uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name        text,
  username    text,
  email       text,
  role        text NOT NULL DEFAULT 'admin',
  avatar_url  text,         -- URL bucket worker-photos (avatar admin)
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  status      text NOT NULL DEFAULT 'Actif',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_admin_profiles_updated ON public.admin_profiles;
CREATE TRIGGER trg_admin_profiles_updated BEFORE UPDATE ON public.admin_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.16 Chefs de brigade ───────────────────────────────────────────────────
-- Créée AVANT pompistes : pompistes.chef_id pointe vers cette table.
CREATE TABLE IF NOT EXISTS public.brigade_chefs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  phone        text,
  email        text,
  cin          text,
  address      text,
  photo_url    text,        -- URL bucket worker-photos
  status       text NOT NULL DEFAULT 'Actif',
  base_salary  numeric NOT NULL DEFAULT 0,
  has_access   boolean NOT NULL DEFAULT false,
  username     text,
  -- auth_user_id : lien vers le compte de connexion. Rempli par
  -- provision_worker_account() (section 6.4). NULL = pas encore de compte.
  auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  permissions  jsonb NOT NULL DEFAULT '{}'::jsonb,
  hire_date    date,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_brigade_chefs_updated ON public.brigade_chefs;
CREATE TRIGGER trg_brigade_chefs_updated BEFORE UPDATE ON public.brigade_chefs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.17 Pompistes ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pompistes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  phone        text,
  email        text,
  cin          text,
  address      text,
  photo_url    text,        -- URL bucket worker-photos
  status       text NOT NULL DEFAULT 'Actif',
  track_id     uuid REFERENCES public.tracks(id)        ON DELETE SET NULL,
  chef_id      uuid REFERENCES public.brigade_chefs(id) ON DELETE SET NULL,
  base_salary  numeric NOT NULL DEFAULT 0,
  has_access   boolean NOT NULL DEFAULT false,
  username     text,
  auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  permissions  jsonb NOT NULL DEFAULT '{}'::jsonb,
  hire_date    date,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_pompistes_updated ON public.pompistes;
CREATE TRIGGER trg_pompistes_updated BEFORE UPDATE ON public.pompistes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.18 Gérants ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.gerants (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  phone        text,
  email        text,
  cin          text,
  address      text,
  photo_url    text,        -- URL bucket worker-photos
  status       text NOT NULL DEFAULT 'Actif',
  base_salary  numeric NOT NULL DEFAULT 0,
  has_access   boolean NOT NULL DEFAULT false,
  username     text,
  auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  permissions  jsonb NOT NULL DEFAULT '{}'::jsonb,
  hire_date    date,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_gerants_updated ON public.gerants;
CREATE TRIGGER trg_gerants_updated BEFORE UPDATE ON public.gerants
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.19 Travailleurs magasin ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.magasin_workers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  phone        text,
  email        text,
  cin          text,
  address      text,
  photo_url    text,        -- URL bucket worker-photos
  status       text NOT NULL DEFAULT 'Actif',
  base_salary  numeric NOT NULL DEFAULT 0,
  has_access   boolean NOT NULL DEFAULT false,
  username     text,
  auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  permissions  jsonb NOT NULL DEFAULT '{}'::jsonb,
  hire_date    date,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_magasin_workers_updated ON public.magasin_workers;
CREATE TRIGGER trg_magasin_workers_updated BEFORE UPDATE ON public.magasin_workers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.20 Affectation pompistes ↔ chef ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.chef_pompiste_assignments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chef_id     uuid NOT NULL REFERENCES public.brigade_chefs(id) ON DELETE CASCADE,
  pompiste_id uuid NOT NULL REFERENCES public.pompistes(id)     ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chef_id, pompiste_id)
);


-- ── 2.21 Paie : acomptes / absences / bulletins ─────────────────────────────
-- worker_id est POLYMORPHE (pompiste, chef, gérant ou magasin selon
-- worker_type) → aucune FK possible. worker_type filtre les lectures.
CREATE TABLE IF NOT EXISTS public.worker_acomptes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_type text NOT NULL CHECK (worker_type IN ('pompiste','chef_brigade','gerant','magasin')),
  worker_id   uuid NOT NULL,
  date        date NOT NULL DEFAULT CURRENT_DATE,
  amount      numeric NOT NULL DEFAULT 0,
  description text,
  is_paid     boolean NOT NULL DEFAULT false,
  month_paid  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.worker_absences (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_type text NOT NULL CHECK (worker_type IN ('pompiste','chef_brigade','gerant','magasin')),
  worker_id   uuid NOT NULL,
  date        date NOT NULL DEFAULT CURRENT_DATE,
  cost        numeric NOT NULL DEFAULT 0,
  description text,
  is_paid     boolean NOT NULL DEFAULT false,
  month_paid  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.worker_payment_records (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_type      text NOT NULL CHECK (worker_type IN ('pompiste','chef_brigade','gerant','magasin')),
  worker_id        uuid NOT NULL,
  month            text NOT NULL,          -- 'YYYY-MM'
  base_salary      numeric NOT NULL DEFAULT 0,
  total_acomptes   numeric NOT NULL DEFAULT 0,
  total_absences   numeric NOT NULL DEFAULT 0,
  bonus_decalage   numeric NOT NULL DEFAULT 0,
  retenue_decalage numeric NOT NULL DEFAULT 0,
  net_salary       numeric NOT NULL DEFAULT 0,
  payment_date     date,
  payment_mode     text CHECK (payment_mode IS NULL OR payment_mode IN ('ESPECES','CHEQUE','VIREMENT')),
  cheque_number    text,
  notes            text,
  is_paid          boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);


-- ── 2.22 Modèles de permissions ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.permission_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  role        text NOT NULL CHECK (role IN ('pompiste','chef_brigade','gerant','magasin')),
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);


-- ── 2.23 Brigades ───────────────────────────────────────────────────────────
-- ⚠ id est TEXT (pas uuid). Toutes les FK vers brigades sont donc TEXT.
CREATE TABLE IF NOT EXISTS public.brigades (
  id                   text PRIMARY KEY,
  date                 date NOT NULL DEFAULT CURRENT_DATE,
  shift                text CHECK (shift IS NULL OR shift IN ('Matin','Soir','Nuit')),
  chef_id              uuid REFERENCES public.brigade_chefs(id) ON DELETE SET NULL,
  status               text NOT NULL DEFAULT 'Planifiée',
  start_timestamp      timestamptz,
  end_timestamp        timestamptz,
  start_time           text,          -- 'HH:MM' (texte : l'app envoie une chaîne)
  end_time             text,
  start_datetime       timestamptz,   -- assistant 7 étapes : date+heure fusionnées
  end_datetime         timestamptz,   -- ⚠ la Fiche Journalière filtre sur end_datetime
  is_active            boolean NOT NULL DEFAULT false,
  notes                text,
  printed_at           timestamptz,
  start_indices        jsonb NOT NULL DEFAULT '{}'::jsonb,
  end_indices          jsonb NOT NULL DEFAULT '{}'::jsonb,
  start_tank_levels    jsonb NOT NULL DEFAULT '{}'::jsonb,
  end_tank_levels      jsonb NOT NULL DEFAULT '{}'::jsonb,
  pompiste_data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  pompiste_assignments jsonb NOT NULL DEFAULT '[]'::jsonb,
  start_nozzle_indices jsonb NOT NULL DEFAULT '{}'::jsonb,
  end_nozzle_indices   jsonb NOT NULL DEFAULT '{}'::jsonb,
  active_nozzle_ids    jsonb NOT NULL DEFAULT '[]'::jsonb,
  can_reactivate       boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_brigades_updated ON public.brigades;
CREATE TRIGGER trg_brigades_updated BEFORE UPDATE ON public.brigades
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.24 Pompistes affectés à une brigade ───────────────────────────────────
CREATE TABLE IF NOT EXISTS public.brigade_pompiste_assignments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brigade_id  text NOT NULL REFERENCES public.brigades(id)  ON DELETE CASCADE,
  pompiste_id uuid NOT NULL REFERENCES public.pompistes(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brigade_id, pompiste_id)
);


-- ── 2.25 Comptabilité de brigade ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.brigade_accounting (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brigade_id                text REFERENCES public.brigades(id) ON DELETE CASCADE,
  total_due                 numeric NOT NULL DEFAULT 0,
  cash_received             numeric NOT NULL DEFAULT 0,
  rest                      numeric NOT NULL DEFAULT 0,
  tank_summary              jsonb   NOT NULL DEFAULT '[]'::jsonb,
  nozzle_summary            jsonb   NOT NULL DEFAULT '[]'::jsonb,
  decalage_summary          jsonb   NOT NULL DEFAULT '{}'::jsonb,
  pompiste_summary          jsonb   NOT NULL DEFAULT '{}'::jsonb,
  cuve_verifications        jsonb   NOT NULL DEFAULT '{}'::jsonb,
  nozzle_verifications      jsonb   NOT NULL DEFAULT '{}'::jsonb,
  rest_assigned_worker_type text,
  rest_assigned_worker_id   uuid,
  rest_assigned_amount      numeric NOT NULL DEFAULT 0,
  status                    text    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','completed')),
  brigade_alerts            jsonb   NOT NULL DEFAULT '[]'::jsonb,
  -- created_by est TEXT (et non uuid) : l'app y écrit parfois un nom, parfois
  -- un id, parfois une chaîne vide. TEXT accepte les trois sans planter.
  created_by                text,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_brigade_accounting_updated ON public.brigade_accounting;
CREATE TRIGGER trg_brigade_accounting_updated BEFORE UPDATE ON public.brigade_accounting
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.26 Justificatifs de comptabilité (CLIENT / TAG / TPE) ─────────────────
-- client_id est NULLABLE : les justificatifs TAG/TPE n'ont pas de client.
CREATE TABLE IF NOT EXISTS public.brigade_accounting_justifications (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  accounting_id      uuid NOT NULL REFERENCES public.brigade_accounting(id) ON DELETE CASCADE,
  client_id          uuid REFERENCES public.clients(id)   ON DELETE SET NULL,
  amount             numeric NOT NULL DEFAULT 0,
  client_type        text,
  payment_mode       text,
  notes              text,
  justification_type text NOT NULL DEFAULT 'CLIENT',
  client_name        text,
  fuel_type          text,
  liters             numeric NOT NULL DEFAULT 0,
  price_per_liter    numeric NOT NULL DEFAULT 0,
  track_id           uuid REFERENCES public.tracks(id)    ON DELETE SET NULL,
  pompiste_id        uuid REFERENCES public.pompistes(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);


-- ── 2.27 Caisse TPE / TAG ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tpe_transactions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brigade_id      text REFERENCES public.brigades(id)           ON DELETE CASCADE,
  accounting_id   uuid REFERENCES public.brigade_accounting(id) ON DELETE CASCADE,
  date            date NOT NULL DEFAULT CURRENT_DATE,
  mode            text NOT NULL CHECK (mode IN ('TAG','TPE')),
  client_name     text,
  client_id       uuid REFERENCES public.clients(id)    ON DELETE SET NULL,
  fuel_type       text,
  liters          numeric NOT NULL DEFAULT 0,
  price_per_liter numeric NOT NULL DEFAULT 0,
  amount          numeric NOT NULL DEFAULT 0,
  track_id        uuid REFERENCES public.tracks(id)     ON DELETE SET NULL,
  track_name      text,
  pompiste_id     uuid REFERENCES public.pompistes(id)  ON DELETE SET NULL,
  pompiste_name   text,
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now()
);


-- ── 2.28 Alertes de décalage (Dashboard) ────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.brigade_decalage_alerts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brigade_id      text NOT NULL REFERENCES public.brigades(id) ON DELETE CASCADE,
  brigade_date    date NOT NULL DEFAULT CURRENT_DATE,
  start_datetime  timestamptz,
  end_datetime    timestamptz,
  chef_id         uuid REFERENCES public.brigade_chefs(id) ON DELETE SET NULL,
  chef_name       text,
  alert_type      text NOT NULL CHECK (alert_type IN ('CORRECT','RETOUR_CUVE','VENTE_DIRECTE')),
  tank_id         uuid REFERENCES public.tanks(id)     ON DELETE SET NULL,
  tank_name       text,
  pompiste_id     uuid REFERENCES public.pompistes(id) ON DELETE SET NULL,
  pompiste_name   text,
  decalage_liters numeric NOT NULL DEFAULT 0,
  decalage_amount numeric NOT NULL DEFAULT 0,
  workers_info    jsonb   NOT NULL DEFAULT '[]'::jsonb,
  is_dismissed    boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now()
);


-- ── 2.29 Historique de décalage par pompiste ────────────────────────────────
-- Uniquement les pompistes (FK stricte) : l'app n'y écrit jamais un chef.
CREATE TABLE IF NOT EXISTS public.pompiste_decalage_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pompiste_id uuid NOT NULL REFERENCES public.pompistes(id) ON DELETE CASCADE,
  brigade_id  text REFERENCES public.brigades(id)           ON DELETE CASCADE,
  date        date NOT NULL DEFAULT CURRENT_DATE,
  amount      numeric NOT NULL DEFAULT 0,
  type        text NOT NULL CHECK (type IN ('BONUS','RETENUE')),
  created_at  timestamptz NOT NULL DEFAULT now()
);


-- ── 2.30 Ventes carburant ───────────────────────────────────────────────────
-- date est TIMESTAMPTZ : FuelPOS envoie new Date().toISOString() (date+heure).
CREATE TABLE IF NOT EXISTS public.fuel_sales (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date            timestamptz NOT NULL DEFAULT now(),
  pump_id         uuid REFERENCES public.pumps(id)     ON DELETE SET NULL,
  liters          numeric NOT NULL DEFAULT 0,
  price_per_liter numeric NOT NULL DEFAULT 0,
  total           numeric NOT NULL DEFAULT 0,
  payment_mode    text NOT NULL DEFAULT 'ESPECES' CHECK (payment_mode IN ('ESPECES','BON','CHEQUE','CREDIT','AVANCE')),
  client_id       uuid REFERENCES public.clients(id)   ON DELETE SET NULL,
  bon_number      text,
  bon_photo_url   text,     -- URL bucket bon-photos (scan du bon)
  pompiste_id     uuid REFERENCES public.pompistes(id) ON DELETE SET NULL,
  -- brigade_id est TEXT (comme brigades.id). Sur l'ancienne base c'était `uuid`
  -- SANS clé étrangère — une dérive que la migration schema_verification_reconcile
  -- signalait comme fragile et proposait de corriger exactement ainsi.
  -- ON DELETE SET NULL (et non CASCADE) : la suppression d'une brigade passe
  -- déjà par deleteBrigadeCascade(), qui supprime les ventes explicitement.
  brigade_id      text REFERENCES public.brigades(id)  ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);


-- ── 2.31 Ventes magasin ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.shop_sales (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date              timestamptz NOT NULL DEFAULT now(),
  client_id         uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  seller_id         uuid,
  subtotal          numeric NOT NULL DEFAULT 0,
  tva_amount        numeric NOT NULL DEFAULT 0,
  total             numeric NOT NULL DEFAULT 0,
  payment_mode      text NOT NULL DEFAULT 'ESPECES' CHECK (payment_mode IN ('ESPECES','CHEQUE','CREDIT','AVANCE','BON')),
  cheque_number     text,
  bon_number        text,
  bon_photo_url     text,   -- URL bucket bon-photos
  amount_paid       numeric NOT NULL DEFAULT 0,
  rest              numeric NOT NULL DEFAULT 0,
  status            text NOT NULL DEFAULT 'Payé' CHECK (status IN ('Payé','Dette')),
  notes             text,
  printed_at        timestamptz,
  invoice_image_url text,   -- URL bucket invoices (scan facture)
  created_at        timestamptz NOT NULL DEFAULT now()
);


CREATE TABLE IF NOT EXISTS public.shop_sale_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id      uuid NOT NULL REFERENCES public.shop_sales(id) ON DELETE CASCADE,
  product_id   uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_name text,
  quantity     numeric NOT NULL DEFAULT 0,
  price        numeric NOT NULL DEFAULT 0,
  tva          numeric NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);


-- ── 2.32 Bons de livraison (BL) carburant ───────────────────────────────────
CREATE TABLE IF NOT EXISTS public.delivery_notes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date            date NOT NULL DEFAULT CURRENT_DATE,
  supplier_id     uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  tank_id         uuid REFERENCES public.tanks(id)     ON DELETE SET NULL,
  liters          numeric NOT NULL DEFAULT 0,
  price_per_liter numeric NOT NULL DEFAULT 0,
  status          text NOT NULL DEFAULT 'Reçu' CHECK (status IN ('Reçu','En attente')),
  total           numeric NOT NULL DEFAULT 0,
  expiry_date     date,
  bl_number       text,
  bl_date         date,
  creation_date   date,
  immatriculation text,     -- plaque du camion citerne
  driver_id       uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_delivery_notes_updated ON public.delivery_notes;
CREATE TRIGGER trg_delivery_notes_updated BEFORE UPDATE ON public.delivery_notes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- Lignes multi-cuves d'un même BL
CREATE TABLE IF NOT EXISTS public.delivery_note_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_note_id uuid NOT NULL REFERENCES public.delivery_notes(id) ON DELETE CASCADE,
  tank_id          uuid REFERENCES public.tanks(id) ON DELETE SET NULL,
  liters           numeric NOT NULL DEFAULT 0,
  price_per_liter  numeric NOT NULL DEFAULT 0,
  total            numeric NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now()
);


-- PHOTOS / SCANS DU BL (camion, citerne, document papier).
-- L'app insère SANS id → le DEFAULT ci-dessous est obligatoire.
-- Une ligne = une URL du bucket delivery-photos. L'app relit ces lignes et
-- reconstruit le tableau `photos` du BL pour les afficher.
CREATE TABLE IF NOT EXISTS public.delivery_note_photos (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_note_id uuid NOT NULL REFERENCES public.delivery_notes(id) ON DELETE CASCADE,
  photo_url        text NOT NULL,    -- URL bucket delivery-photos
  created_at       timestamptz NOT NULL DEFAULT now()
);


CREATE TABLE IF NOT EXISTS public.delivery_note_payments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_note_id  uuid NOT NULL REFERENCES public.delivery_notes(id) ON DELETE CASCADE,
  date              date NOT NULL DEFAULT CURRENT_DATE,
  amount            numeric NOT NULL DEFAULT 0,
  mode              text,
  receipt_number    text,
  receipt_photo_url text,            -- URL bucket invoices
  created_at        timestamptz NOT NULL DEFAULT now()
);


-- ── 2.33 Facturation carburant ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.fuel_invoices (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number     text,
  invoice_date       date,
  creation_date      date,
  reception_date     date,
  tva_active         boolean NOT NULL DEFAULT false,
  tva_rate           numeric NOT NULL DEFAULT 0,
  subtotal           numeric NOT NULL DEFAULT 0,
  tva_amount         numeric NOT NULL DEFAULT 0,
  total              numeric NOT NULL DEFAULT 0,
  amount_paid        numeric NOT NULL DEFAULT 0,
  rest               numeric NOT NULL DEFAULT 0,
  status             text NOT NULL DEFAULT 'Non Payé',
  appointment_date   date,
  appointment_amount numeric,
  appointment_notes  text,
  invoice_image_url  text,           -- URL bucket invoices (scan de la facture)
  notes              text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);


-- Table de liaison facture ↔ bons de livraison
CREATE TABLE IF NOT EXISTS public.fuel_invoice_bls (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id       uuid NOT NULL REFERENCES public.fuel_invoices(id)  ON DELETE CASCADE,
  delivery_note_id uuid NOT NULL REFERENCES public.delivery_notes(id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (invoice_id, delivery_note_id)
);


-- ── 2.34 Paiements carburant (reçus) ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.fuel_receipts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number    text,
  receipt_date      date,
  creation_date     date,
  total_invoiced    numeric NOT NULL DEFAULT 0,
  amount_paid       numeric NOT NULL DEFAULT 0,
  rest              numeric NOT NULL DEFAULT 0,
  is_debt_payment   boolean NOT NULL DEFAULT false,
  receipt_image_url text,            -- URL bucket invoices (scan du reçu)
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);


CREATE TABLE IF NOT EXISTS public.fuel_receipt_invoices (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES public.fuel_receipts(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES public.fuel_invoices(id) ON DELETE CASCADE,
  amount     numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (receipt_id, invoice_id)
);


-- ── 2.35 Achats magasin ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.purchases (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date                    date NOT NULL DEFAULT CURRENT_DATE,
  supplier_id             uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  invoice_number          text,
  due_date                date,
  driver_id               uuid REFERENCES public.drivers(id) ON DELETE SET NULL,
  total                   numeric NOT NULL DEFAULT 0,
  amount_paid             numeric NOT NULL DEFAULT 0,
  rest                    numeric NOT NULL DEFAULT 0,
  status                  text NOT NULL DEFAULT 'À payer',
  payment_mode            text CHECK (payment_mode IS NULL OR payment_mode IN ('ESPECES','CHEQUE','CREDIT','VIREMENT')),
  cheque_number           text,
  linked_delivery_note_id uuid REFERENCES public.delivery_notes(id) ON DELETE SET NULL,
  notes                   text,
  type                    text NOT NULL DEFAULT 'RECEPTION' CHECK (type IN ('COMMANDE','RECEPTION')),
  tva_rate                numeric NOT NULL DEFAULT 0,
  tva_active              boolean NOT NULL DEFAULT false,
  tank_id                 uuid REFERENCES public.tanks(id) ON DELETE SET NULL,
  receipt_photo_url       text,      -- URL bucket invoices (scan facture d'achat)
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_purchases_updated ON public.purchases;
CREATE TRIGGER trg_purchases_updated BEFORE UPDATE ON public.purchases
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


CREATE TABLE IF NOT EXISTS public.purchase_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id   uuid NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  product_id    uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_name  text,
  quantity      numeric NOT NULL DEFAULT 0,
  buy_price     numeric NOT NULL DEFAULT 0,
  selling_price numeric NOT NULL DEFAULT 0,
  min_stock     numeric,
  unit          text,
  total         numeric NOT NULL DEFAULT 0,
  tank_id       uuid REFERENCES public.tanks(id) ON DELETE SET NULL,
  tva_active    boolean NOT NULL DEFAULT false,
  tva_rate      numeric NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now()
);


CREATE TABLE IF NOT EXISTS public.purchase_payments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id   uuid NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  date          date NOT NULL DEFAULT CURRENT_DATE,
  amount        numeric NOT NULL DEFAULT 0,
  mode          text CHECK (mode IS NULL OR mode IN ('ESPECES','CHEQUE','VIREMENT')),
  cheque_number text,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);


-- ── 2.36 Dépenses ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.expenses (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date          date NOT NULL DEFAULT CURRENT_DATE,
  category      text,
  amount        numeric NOT NULL DEFAULT 0,
  description   text,
  payment_mode  text,
  cheque_number text,
  paid_by       text,
  recipient     text,
  status        text,
  receipt_url   text,      -- URL bucket expense-receipts (scan du justificatif)
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_expenses_updated ON public.expenses;
CREATE TRIGGER trg_expenses_updated BEFORE UPDATE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ── 2.37 Inventaires ────────────────────────────────────────────────────────
-- `user_name` (et non `user` : mot réservé en SQL).
CREATE TABLE IF NOT EXISTS public.inventories (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text,
  description       text,
  date              date NOT NULL DEFAULT CURRENT_DATE,
  user_name         text,
  type              text CHECK (type IS NULL OR type IN ('Carburant','Magasin')),
  status            text NOT NULL DEFAULT 'En cours' CHECK (status IN ('En cours','Validé','Comparé')),
  fuel_gaps         jsonb NOT NULL DEFAULT '[]'::jsonb,
  pump_index_gaps   jsonb NOT NULL DEFAULT '[]'::jsonb,
  product_gaps      jsonb NOT NULL DEFAULT '[]'::jsonb,
  adjustment_reason text,
  adjusted_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);


-- ── 2.38 Fiches journalières ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.daily_reports (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date            date NOT NULL DEFAULT CURRENT_DATE,
  fuel_revenue    numeric NOT NULL DEFAULT 0,
  shop_revenue    numeric NOT NULL DEFAULT 0,
  total_expenses  numeric NOT NULL DEFAULT 0,
  cash_to_deposit numeric NOT NULL DEFAULT 0,
  tank_variations jsonb NOT NULL DEFAULT '[]'::jsonb,
  brigade_ids     jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);


-- ── 2.39 Journal d'activité ─────────────────────────────────────────────────
-- L'app insère SANS id ET SANS timestamp → les deux DEFAULT sont obligatoires.
-- getActivityLog() trie sur `timestamp` (pas created_at).
CREATE TABLE IF NOT EXISTS public.activity_log (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- "timestamp" est entre guillemets : c'est un mot-clé SQL. Le nom reste
  -- `timestamp` côté API — getActivityLog() fait .order('timestamp', …).
  "timestamp"  timestamptz NOT NULL DEFAULT now(),
  -- user_id est TEXT (et non uuid) : l'app y écrit selon les écrans un id
  -- d'utilisateur, un nom ou une chaîne vide. TEXT accepte les trois.
  user_id      text,
  action       text,
  details      text,
  created_at   timestamptz NOT NULL DEFAULT now()
);


-- ============================================================================
-- SECTION 3 — INDEX
-- Ciblent les colonnes réellement filtrées par l'app (.eq(...) / jointures).
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_pumps_tank             ON public.pumps(tank_id);
CREATE INDEX IF NOT EXISTS idx_pumps_track            ON public.pumps(track_id);
CREATE INDEX IF NOT EXISTS idx_nozzles_pump           ON public.pump_nozzles(pump_id);
CREATE INDEX IF NOT EXISTS idx_pompistes_chef         ON public.pompistes(chef_id);
CREATE INDEX IF NOT EXISTS idx_pompistes_track        ON public.pompistes(track_id);

-- auth_user_id : lu à CHAQUE login (résolution du rôle) → index indispensable.
CREATE INDEX IF NOT EXISTS idx_pompistes_auth         ON public.pompistes(auth_user_id);
CREATE INDEX IF NOT EXISTS idx_chefs_auth             ON public.brigade_chefs(auth_user_id);
CREATE INDEX IF NOT EXISTS idx_gerants_auth           ON public.gerants(auth_user_id);
CREATE INDEX IF NOT EXISTS idx_magasin_auth           ON public.magasin_workers(auth_user_id);

CREATE INDEX IF NOT EXISTS idx_chef_assign_chef       ON public.chef_pompiste_assignments(chef_id);
CREATE INDEX IF NOT EXISTS idx_brig_assign_brigade    ON public.brigade_pompiste_assignments(brigade_id);

CREATE INDEX IF NOT EXISTS idx_acomptes_worker        ON public.worker_acomptes(worker_type, worker_id);
CREATE INDEX IF NOT EXISTS idx_absences_worker        ON public.worker_absences(worker_type, worker_id);
CREATE INDEX IF NOT EXISTS idx_payrec_worker          ON public.worker_payment_records(worker_type, worker_id);

CREATE INDEX IF NOT EXISTS idx_brigades_date          ON public.brigades(date);
CREATE INDEX IF NOT EXISTS idx_brigades_end_datetime  ON public.brigades(end_datetime);  -- Fiche Journalière
CREATE INDEX IF NOT EXISTS idx_brigades_chef          ON public.brigades(chef_id);

CREATE INDEX IF NOT EXISTS idx_acct_brigade           ON public.brigade_accounting(brigade_id);
CREATE INDEX IF NOT EXISTS idx_justif_accounting      ON public.brigade_accounting_justifications(accounting_id);
CREATE INDEX IF NOT EXISTS idx_tpe_brigade            ON public.tpe_transactions(brigade_id);
CREATE INDEX IF NOT EXISTS idx_tpe_accounting         ON public.tpe_transactions(accounting_id);
CREATE INDEX IF NOT EXISTS idx_tpe_date               ON public.tpe_transactions(date);
CREATE INDEX IF NOT EXISTS idx_alerts_brigade         ON public.brigade_decalage_alerts(brigade_id);
CREATE INDEX IF NOT EXISTS idx_alerts_dismissed       ON public.brigade_decalage_alerts(is_dismissed);
CREATE INDEX IF NOT EXISTS idx_decalage_pompiste      ON public.pompiste_decalage_history(pompiste_id);
CREATE INDEX IF NOT EXISTS idx_decalage_brigade       ON public.pompiste_decalage_history(brigade_id);

CREATE INDEX IF NOT EXISTS idx_fuel_sales_brigade     ON public.fuel_sales(brigade_id);
CREATE INDEX IF NOT EXISTS idx_fuel_sales_date        ON public.fuel_sales(date);
CREATE INDEX IF NOT EXISTS idx_fuel_sales_pompiste    ON public.fuel_sales(pompiste_id);
CREATE INDEX IF NOT EXISTS idx_shop_sales_date        ON public.shop_sales(date);
CREATE INDEX IF NOT EXISTS idx_shop_items_sale        ON public.shop_sale_items(sale_id);

CREATE INDEX IF NOT EXISTS idx_dn_supplier            ON public.delivery_notes(supplier_id);
CREATE INDEX IF NOT EXISTS idx_dn_tank                ON public.delivery_notes(tank_id);
CREATE INDEX IF NOT EXISTS idx_dn_items_note          ON public.delivery_note_items(delivery_note_id);
CREATE INDEX IF NOT EXISTS idx_dn_photos_note         ON public.delivery_note_photos(delivery_note_id);
CREATE INDEX IF NOT EXISTS idx_dn_payments_note       ON public.delivery_note_payments(delivery_note_id);

CREATE INDEX IF NOT EXISTS idx_fi_bls_invoice         ON public.fuel_invoice_bls(invoice_id);
CREATE INDEX IF NOT EXISTS idx_fri_receipt            ON public.fuel_receipt_invoices(receipt_id);

CREATE INDEX IF NOT EXISTS idx_purchase_items_p       ON public.purchase_items(purchase_id);
CREATE INDEX IF NOT EXISTS idx_purchase_pay_p         ON public.purchase_payments(purchase_id);
CREATE INDEX IF NOT EXISTS idx_client_tx_client       ON public.client_transactions(client_id);
CREATE INDEX IF NOT EXISTS idx_client_appt_client     ON public.client_appointments(client_id);
CREATE INDEX IF NOT EXISTS idx_supp_appt_supplier     ON public.supplier_appointments(supplier_id);
CREATE INDEX IF NOT EXISTS idx_supp_debt_supplier     ON public.supplier_debt_payments(supplier_id);
CREATE INDEX IF NOT EXISTS idx_expenses_date          ON public.expenses(date);
CREATE INDEX IF NOT EXISTS idx_activity_ts            ON public.activity_log("timestamp" DESC);


-- ============================================================================
-- SECTION 4 — RLS (Row Level Security) SUR LES TABLES
-- ----------------------------------------------------------------------------
-- Politique : chaque table est ouverte en lecture/écriture aux utilisateurs
-- CONNECTÉS (role `authenticated`). Voir la note de sécurité en tête de fichier.
--
-- Exception `station_settings` : lisible aussi par `anon`, car l'écran de
-- connexion affiche le nom et le logo de la station AVANT toute authentification.
-- ============================================================================

DO $$
DECLARE
  t text;
  app_tables text[] := ARRAY[
    'station_settings','tanks','tracks','pumps','pump_nozzles','drivers',
    'suppliers','supplier_appointments','supplier_debt_payments',
    'clients','client_transactions','client_appointments',
    'product_brands','products','admin_profiles',
    'brigade_chefs','pompistes','gerants','magasin_workers',
    'chef_pompiste_assignments','worker_acomptes','worker_absences',
    'worker_payment_records','permission_templates',
    'brigades','brigade_pompiste_assignments','brigade_accounting',
    'brigade_accounting_justifications','tpe_transactions',
    'brigade_decalage_alerts','pompiste_decalage_history',
    'fuel_sales','shop_sales','shop_sale_items',
    'delivery_notes','delivery_note_items','delivery_note_photos',
    'delivery_note_payments','fuel_invoices','fuel_invoice_bls',
    'fuel_receipts','fuel_receipt_invoices',
    'purchases','purchase_items','purchase_payments',
    'expenses','inventories','daily_reports','activity_log'
  ];
BEGIN
  FOREACH t IN ARRAY app_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_authenticated_all', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)',
      t || '_authenticated_all', t
    );
  END LOOP;
END $$;

-- Écran de connexion : nom + logo de la station lisibles sans être connecté.
DROP POLICY IF EXISTS station_settings_anon_read ON public.station_settings;
CREATE POLICY station_settings_anon_read ON public.station_settings
  FOR SELECT TO anon USING (true);


-- ── 4.1 GRANTS (privilèges de table) ────────────────────────────────────────
-- RLS et GRANT sont DEUX barrières distinctes : la RLS filtre les LIGNES, le
-- GRANT autorise l'accès à la TABLE. Sans GRANT, PostgREST renvoie
-- "permission denied for table …" même si une policy autorise la ligne.
-- Supabase pose normalement ces privilèges par défaut, mais on les réaffirme
-- ici pour que ce fichier soit auto-suffisant sur un projet neuf.
--
-- Donner ces droits à `anon` n'ouvre rien : la RLS est active et seule
-- station_settings possède une policy anon (le logo de l'écran de connexion).
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES    IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated, service_role;

-- Mêmes privilèges pour les objets créés plus tard (futures migrations).
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;


-- ============================================================================
-- SECTION 5 — BUCKETS DE STOCKAGE (IMAGES / SCANS / DOCUMENTS)
-- ----------------------------------------------------------------------------
-- Les 8 buckets correspondent EXACTEMENT à la constante BUCKETS de
-- src/lib/supabase.ts. Renommer un bucket ici casse les uploads.
--
-- Tous sont PUBLICS (public = true) : c'est indispensable, car l'app affiche
-- les images via getPublicUrl(), qui construit une URL non signée
-- (…/storage/v1/object/public/<bucket>/<chemin>). Un bucket privé renverrait
-- 400 sur chaque <img>.
--
-- Le chemin (path) est choisi par l'app au moment de l'upload, ex. :
--   bon-photos       → <saleId>/<timestamp>-<nom fichier>
--   delivery-photos  → <blId>/<timestamp>-<nom fichier>
--   worker-photos    → admin/<userId>/<timestamp>-<nom fichier>
--   invoices         → fuel-invoice-<id>-<timestamp>
--
-- L'URL publique renvoyée par uploadFile() est ensuite ENREGISTRÉE EN BASE
-- dans la colonne *_url correspondante (voir le récapitulatif ci-dessous).
-- ============================================================================

-- Types MIME autorisés :
--   • buckets "photo"    → images uniquement
--   • buckets "document" → images + PDF (scans de factures, bons, reçus)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  -- 1. Logo de la station (Paramètres → identité) → station_settings.logo_url
  ('station-logos',    'station-logos',    true, 5242880,
   ARRAY['image/png','image/jpeg','image/jpg','image/webp','image/gif','image/svg+xml']),

  -- 2. Photos des produits magasin (Produits) → products.image_url
  ('product-images',   'product-images',   true, 5242880,
   ARRAY['image/png','image/jpeg','image/jpg','image/webp','image/gif']),

  -- 3. Photos des travailleurs + avatar admin (Pompistes / Chefs / Gérants /
  --    Magasin / Mon profil) → pompistes.photo_url, brigade_chefs.photo_url,
  --    gerants.photo_url, magasin_workers.photo_url, admin_profiles.avatar_url
  ('worker-photos',    'worker-photos',    true, 5242880,
   ARRAY['image/png','image/jpeg','image/jpg','image/webp','image/gif']),

  -- 4. Scans des BONS (vente carburant à crédit / vente magasin)
  --    → fuel_sales.bon_photo_url, shop_sales.bon_photo_url
  ('bon-photos',       'bon-photos',       true, 10485760,
   ARRAY['image/png','image/jpeg','image/jpg','image/webp','image/gif','application/pdf']),

  -- 5. PHOTOS DES CAMIONS / CITERNES + scan du bon de livraison papier
  --    (Bons de Livraison, Achats Carburant) → delivery_note_photos.photo_url
  --    C'est ici que vont les photos des véhicules (plaque, citerne, jaugeage).
  ('delivery-photos',  'delivery-photos',  true, 10485760,
   ARRAY['image/png','image/jpeg','image/jpg','image/webp','image/gif','application/pdf']),

  -- 6. Scans des FACTURES et REÇUS (facturation carburant, achats magasin,
  --    ventes magasin) → fuel_invoices.invoice_image_url,
  --    fuel_receipts.receipt_image_url, purchases.receipt_photo_url,
  --    shop_sales.invoice_image_url, delivery_note_payments.receipt_photo_url
  ('invoices',         'invoices',         true, 10485760,
   ARRAY['image/png','image/jpeg','image/jpg','image/webp','image/gif','application/pdf']),

  -- 7. Justificatifs de dépenses (Dépenses) → expenses.receipt_url
  ('expense-receipts', 'expense-receipts', true, 10485760,
   ARRAY['image/png','image/jpeg','image/jpg','image/webp','image/gif','application/pdf']),

  -- 8. Reçus de paiement client (Clients → règlements)
  --    → client_transactions.receipt_photo_url
  ('client-receipts',  'client-receipts',  true, 10485760,
   ARRAY['image/png','image/jpeg','image/jpg','image/webp','image/gif','application/pdf'])
ON CONFLICT (id) DO UPDATE
  SET public             = EXCLUDED.public,
      file_size_limit    = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;


-- ── 5.1 Policies storage ────────────────────────────────────────────────────
-- LECTURE : publique (role `public` = anon + authenticated). Nécessaire pour
--   que les <img src="https://…/object/public/…"> s'affichent, y compris sur
--   l'écran de connexion (logo) et dans les PDF générés.
-- ÉCRITURE : réservée aux utilisateurs connectés.
--   `upsert: true` (uploadFile) déclenche INSERT *ou* UPDATE → les deux policies
--   sont nécessaires, sinon le ré-upload d'un même chemin échoue.

DROP POLICY IF EXISTS "stationpro_buckets_public_read"   ON storage.objects;
CREATE POLICY "stationpro_buckets_public_read" ON storage.objects
  FOR SELECT TO public
  USING (bucket_id IN ('station-logos','product-images','worker-photos','bon-photos',
                       'delivery-photos','invoices','expense-receipts','client-receipts'));

DROP POLICY IF EXISTS "stationpro_buckets_auth_insert"   ON storage.objects;
CREATE POLICY "stationpro_buckets_auth_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id IN ('station-logos','product-images','worker-photos','bon-photos',
                            'delivery-photos','invoices','expense-receipts','client-receipts'));

DROP POLICY IF EXISTS "stationpro_buckets_auth_update"   ON storage.objects;
CREATE POLICY "stationpro_buckets_auth_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING      (bucket_id IN ('station-logos','product-images','worker-photos','bon-photos',
                            'delivery-photos','invoices','expense-receipts','client-receipts'))
  WITH CHECK (bucket_id IN ('station-logos','product-images','worker-photos','bon-photos',
                            'delivery-photos','invoices','expense-receipts','client-receipts'));

DROP POLICY IF EXISTS "stationpro_buckets_auth_delete"   ON storage.objects;
CREATE POLICY "stationpro_buckets_auth_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id IN ('station-logos','product-images','worker-photos','bon-photos',
                       'delivery-photos','invoices','expense-receipts','client-receipts'));


-- ── 5.2 RÉCAPITULATIF : où chaque URL d'image est enregistrée ───────────────
--
--  BUCKET            │ TABLE.COLONNE                              │ ÉCRAN
-- ───────────────────┼────────────────────────────────────────────┼──────────────────────
--  station-logos     │ station_settings.logo_url                  │ Paramètres
--  product-images    │ products.image_url                         │ Produits
--  worker-photos     │ pompistes.photo_url                        │ Pompistes
--                    │ brigade_chefs.photo_url                    │ Chefs de brigade
--                    │ gerants.photo_url                          │ Gérants
--                    │ magasin_workers.photo_url                  │ Magasin
--                    │ admin_profiles.avatar_url                  │ Mon profil
--  bon-photos        │ fuel_sales.bon_photo_url                   │ Caisse Carburant
--                    │ shop_sales.bon_photo_url                   │ Caisse Magasin
--  delivery-photos   │ delivery_note_photos.photo_url  (1..N)     │ Bons de Livraison
--                    │   → photos camions/citernes + scan du BL   │ Achats Carburant
--  invoices          │ fuel_invoices.invoice_image_url            │ Facturation
--                    │ fuel_receipts.receipt_image_url            │ Paiements
--                    │ purchases.receipt_photo_url                │ Achats Magasin
--                    │ shop_sales.invoice_image_url               │ Caisse Magasin
--                    │ delivery_note_payments.receipt_photo_url   │ Bons de Livraison
--  expense-receipts  │ expenses.receipt_url                       │ Dépenses
--  client-receipts   │ client_transactions.receipt_photo_url      │ Clients
--
-- Toutes ces colonnes stockent l'URL PUBLIQUE COMPLÈTE renvoyée par
-- uploadFile(). L'app les rend directement (<img src={...}>) sans transformation.
-- Les anciennes valeurs base64 (avant migration) restent affichables : le code
-- teste `startsWith('data:')` avant d'appeler getPublicUrl().


-- ============================================================================
-- SECTION 6 — AUTHENTIFICATION : ADMIN + TRAVAILLEURS
-- ============================================================================

-- ── 6.1 Auto-confirmation e-mail + création du profil admin ─────────────────
--
-- Trigger 1 (BEFORE INSERT) : confirme automatiquement l'adresse e-mail.
--   Sans ça, si "Confirm email" est activé dans le dashboard et qu'aucun SMTP
--   n'est configuré, le compte créé ne peut JAMAIS se connecter.
--   → Supprimez ce trigger si vous configurez un vrai SMTP :
--        DROP TRIGGER on_auth_user_autoconfirm ON auth.users;
CREATE OR REPLACE FUNCTION public.auto_confirm_email()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.email_confirmed_at IS NULL THEN
    NEW.email_confirmed_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_autoconfirm ON auth.users;
CREATE TRIGGER on_auth_user_autoconfirm
  BEFORE INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.auto_confirm_email();


-- Trigger 2 (AFTER INSERT) : crée le profil admin.
--
-- ⚠ POINT CRITIQUE DE SÉCURITÉ : ce trigger se déclenche pour TOUT nouvel
--   utilisateur, y compris les travailleurs créés par provision_worker_account().
--   Comme get_my_role() considère "présent dans admin_profiles" = admin, créer
--   une ligne pour un travailleur le rendrait ADMINISTRATEUR.
--   → D'où le filtre sur raw_user_meta_data->>'role' ci-dessous. Ne pas le retirer.
--
--   Un utilisateur créé à la main dans le dashboard (sans métadonnée `role`)
--   devient admin : c'est voulu, c'est la porte de secours si vous perdez l'accès.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role text;
BEGIN
  v_role := COALESCE(NEW.raw_user_meta_data->>'role', 'admin');

  -- Compte travailleur → surtout PAS de profil admin.
  IF v_role IN ('pompiste','chef_brigade','gerant','magasin') THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.admin_profiles (id, name, username, email, role)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'name', ''), split_part(NEW.email, '@', 1)),
    NULLIF(NEW.raw_user_meta_data->>'username', ''),
    NEW.email,
    'admin'
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Ne jamais faire échouer l'inscription à cause du profil.
  RAISE WARNING 'handle_new_user: %', SQLERRM;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();


-- ── 6.2 get_my_role : résout le rôle de l'utilisateur connecté ──────────────
-- Appelée à chaque login par signIn() (src/lib/supabase.ts).
-- SECURITY DEFINER : contourne la RLS pour pouvoir lire toutes les tables.
CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM admin_profiles  WHERE id           = auth.uid()) THEN 'admin'
    WHEN EXISTS (SELECT 1 FROM pompistes       WHERE auth_user_id = auth.uid()) THEN 'pompiste'
    WHEN EXISTS (SELECT 1 FROM brigade_chefs   WHERE auth_user_id = auth.uid()) THEN 'chef_brigade'
    WHEN EXISTS (SELECT 1 FROM gerants         WHERE auth_user_id = auth.uid()) THEN 'gerant'
    WHEN EXISTS (SELECT 1 FROM magasin_workers WHERE auth_user_id = auth.uid()) THEN 'magasin'
    ELSE 'admin'
  END;
$$;


-- ── 6.3 get_my_worker : ligne travailleur du user connecté (null si admin) ──
CREATE OR REPLACE FUNCTION public.get_my_worker()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  SELECT to_jsonb(p) INTO r FROM pompistes p       WHERE p.auth_user_id = auth.uid();
  IF r IS NOT NULL THEN RETURN r; END IF;
  SELECT to_jsonb(c) INTO r FROM brigade_chefs c   WHERE c.auth_user_id = auth.uid();
  IF r IS NOT NULL THEN RETURN r; END IF;
  SELECT to_jsonb(g) INTO r FROM gerants g         WHERE g.auth_user_id = auth.uid();
  IF r IS NOT NULL THEN RETURN r; END IF;
  SELECT to_jsonb(m) INTO r FROM magasin_workers m WHERE m.auth_user_id = auth.uid();
  RETURN r;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_my_role()   TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_worker() TO anon, authenticated;


-- ── 6.4 provision_worker_account : CRÉATION DES COMPTES TRAVAILLEURS ────────
--
-- C'est CETTE fonction que l'app appelle (via supabase.rpc) quand vous cochez
-- "Accès à l'application" sur une fiche pompiste / chef / gérant / magasin.
-- Elle écrit DIRECTEMENT dans auth.users + auth.identities (SECURITY DEFINER),
-- ce qui évite d'exposer la service-role key dans le navigateur.
--
-- Actions :
--   'create'          → crée le compte auth + lie worker.auth_user_id
--   'update_password' → change le mot de passe
--   'delete'          → supprime le compte auth et remet auth_user_id à NULL
--
-- Identifiant de connexion : l'e-mail réel du travailleur s'il est renseigné,
-- sinon <username>@workers.station.local (adresse technique générée).
CREATE OR REPLACE FUNCTION public.provision_worker_account(
  p_action      text,          -- 'create' | 'update_password' | 'delete'
  p_worker_type text,          -- 'pompiste' | 'chef_brigade' | 'gerant' | 'magasin'
  p_worker_id   uuid,
  p_username    text DEFAULT NULL,
  p_password    text DEFAULT NULL,
  p_name        text DEFAULT NULL,
  p_email       text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions   -- `extensions` requis pour crypt/gen_salt
AS $$
DECLARE
  v_email          text;
  v_user_id        uuid;
  v_table          text;
  v_encrypted_pass text;
  v_check_id       uuid;
BEGIN
  CASE p_worker_type
    WHEN 'pompiste'     THEN v_table := 'pompistes';
    WHEN 'chef_brigade' THEN v_table := 'brigade_chefs';
    WHEN 'gerant'       THEN v_table := 'gerants';
    WHEN 'magasin'      THEN v_table := 'magasin_workers';
    ELSE
      RETURN jsonb_build_object('ok', false, 'error',
        'Type de travailleur invalide: ' || p_worker_type);
  END CASE;

  v_email := COALESCE(NULLIF(trim(p_email), ''), lower(p_username) || '@workers.station.local');

  -- ── CREATE ───────────────────────────────────────────────────────────────
  IF p_action = 'create' THEN

    IF p_password IS NULL OR length(p_password) < 6 THEN
      RETURN jsonb_build_object('ok', false, 'error',
        'Mot de passe requis (6 caractères minimum)');
    END IF;

    -- Compte déjà existant avec cet e-mail → on se contente de le lier.
    SELECT id INTO v_user_id FROM auth.users WHERE email = v_email LIMIT 1;

    IF v_user_id IS NOT NULL THEN
      EXECUTE format('UPDATE %I SET auth_user_id = $1, username = $2 WHERE id = $3', v_table)
        USING v_user_id, p_username, p_worker_id;
      RETURN jsonb_build_object('ok', true, 'auth_user_id', v_user_id);
    END IF;

    v_encrypted_pass := crypt(p_password, gen_salt('bf', 10));  -- bcrypt 10 = défaut Supabase
    v_user_id        := gen_random_uuid();

    -- ⚠ instance_id DOIT valoir '00000000-…-0000' : GoTrue filtre toutes ses
    --   requêtes dessus. Une ligne à NULL est invisible pour GoTrue (login 400)
    --   ET pour le dashboard (l'utilisateur n'apparaît pas dans la liste).
    -- ⚠ raw_user_meta_data.role = type du travailleur → empêche le trigger
    --   handle_new_user de créer un profil admin (cf. 6.1).
    INSERT INTO auth.users (
      id, instance_id, aud, role, email, encrypted_password,
      email_confirmed_at, confirmation_sent_at,
      raw_app_meta_data, raw_user_meta_data, is_super_admin,
      created_at, updated_at, last_sign_in_at, is_sso_user,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) VALUES (
      v_user_id,
      '00000000-0000-0000-0000-000000000000',
      'authenticated', 'authenticated',
      v_email, v_encrypted_pass,
      now(), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('name', p_name, 'username', p_username, 'role', p_worker_type),
      false,
      now(), now(), NULL, false,
      '', '', '', ''
    );

    SELECT id INTO v_check_id FROM auth.users WHERE id = v_user_id;
    IF v_check_id IS NULL THEN
      RETURN jsonb_build_object('ok', false,
        'error', 'Insertion dans auth.users échouée silencieusement');
    END IF;

    -- auth.identities est OBLIGATOIRE : sans cette ligne, GoTrue refuse le login.
    -- provider_id = e-mail pour le provider "email" (NOT NULL sur Supabase récent).
    INSERT INTO auth.identities (
      id, user_id, provider_id, identity_data, provider,
      last_sign_in_at, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), v_user_id, v_email,
      jsonb_build_object(
        'sub', v_user_id::text, 'email', v_email,
        'name', p_name, 'email_verified', true
      ),
      'email', now(), now(), now()
    );

    EXECUTE format('UPDATE %I SET auth_user_id = $1, username = $2 WHERE id = $3', v_table)
      USING v_user_id, p_username, p_worker_id;

    RETURN jsonb_build_object('ok', true, 'auth_user_id', v_user_id);

  -- ── UPDATE PASSWORD ──────────────────────────────────────────────────────
  ELSIF p_action = 'update_password' THEN

    EXECUTE format('SELECT auth_user_id FROM %I WHERE id = $1', v_table)
      INTO v_user_id USING p_worker_id;

    IF v_user_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Aucun compte auth pour ce travailleur');
    END IF;

    IF p_password IS NULL OR length(p_password) < 6 THEN
      RETURN jsonb_build_object('ok', false, 'error',
        'Mot de passe requis (6 caractères minimum)');
    END IF;

    UPDATE auth.users
       SET encrypted_password = crypt(p_password, gen_salt('bf', 10)),
           updated_at         = now()
     WHERE id = v_user_id;

    RETURN jsonb_build_object('ok', true);

  -- ── DELETE ───────────────────────────────────────────────────────────────
  ELSIF p_action = 'delete' THEN

    EXECUTE format('SELECT auth_user_id FROM %I WHERE id = $1', v_table)
      INTO v_user_id USING p_worker_id;

    IF v_user_id IS NOT NULL THEN
      DELETE FROM auth.users WHERE id = v_user_id;   -- identities en cascade
      EXECUTE format('UPDATE %I SET auth_user_id = NULL WHERE id = $1', v_table)
        USING p_worker_id;
    END IF;

    RETURN jsonb_build_object('ok', true);

  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'Action inconnue: ' || p_action);
  END IF;

EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

GRANT EXECUTE ON FUNCTION public.provision_worker_account(text, text, uuid, text, text, text, text)
  TO anon, authenticated;


-- ── 6.5 create_admin_account : création d'un ADMIN depuis le SQL Editor ─────
--
-- Sert à créer le tout premier administrateur (section 9) ou à réinitialiser
-- un mot de passe admin oublié (rappelez la fonction avec le même e-mail).
--
-- Non exposée à `anon`/`authenticated` : sinon n'importe quel travailleur
-- connecté pourrait se fabriquer un compte administrateur.
-- Elle s'exécute depuis le SQL Editor (rôle postgres) — c'est suffisant.
CREATE OR REPLACE FUNCTION public.create_admin_account(
  p_email    text,
  p_password text,
  p_name     text DEFAULT NULL,
  p_username text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_email   text;
  v_user_id uuid;
BEGIN
  v_email := lower(trim(COALESCE(p_email, '')));

  IF v_email = '' OR position('@' in v_email) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Adresse e-mail invalide');
  END IF;
  IF p_password IS NULL OR length(p_password) < 6 THEN
    RETURN jsonb_build_object('ok', false, 'error',
      'Mot de passe requis (6 caractères minimum)');
  END IF;

  -- Déjà existant → réinitialise le mot de passe et garantit le profil admin.
  SELECT id INTO v_user_id FROM auth.users WHERE email = v_email LIMIT 1;

  IF v_user_id IS NOT NULL THEN
    UPDATE auth.users
       SET encrypted_password = crypt(p_password, gen_salt('bf', 10)),
           email_confirmed_at = COALESCE(email_confirmed_at, now()),
           updated_at         = now()
     WHERE id = v_user_id;

    INSERT INTO public.admin_profiles (id, name, username, email, role)
    VALUES (v_user_id, COALESCE(p_name, split_part(v_email, '@', 1)), p_username, v_email, 'admin')
    ON CONFLICT (id) DO UPDATE
      SET role  = 'admin',
          email = EXCLUDED.email,
          name  = COALESCE(EXCLUDED.name, public.admin_profiles.name);

    RETURN jsonb_build_object(
      'ok', true, 'auth_user_id', v_user_id,
      'note', 'Compte déjà existant : mot de passe réinitialisé.'
    );
  END IF;

  v_user_id := gen_random_uuid();

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password,
    email_confirmed_at, confirmation_sent_at,
    raw_app_meta_data, raw_user_meta_data, is_super_admin,
    created_at, updated_at, last_sign_in_at, is_sso_user,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) VALUES (
    v_user_id,
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated',
    v_email, crypt(p_password, gen_salt('bf', 10)),
    now(), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object(
      'name',     COALESCE(p_name, split_part(v_email, '@', 1)),
      'username', p_username,
      'role',     'admin'
    ),
    false,
    now(), now(), NULL, false,
    '', '', '', ''
  );

  INSERT INTO auth.identities (
    id, user_id, provider_id, identity_data, provider,
    last_sign_in_at, created_at, updated_at
  ) VALUES (
    gen_random_uuid(), v_user_id, v_email,
    jsonb_build_object(
      'sub', v_user_id::text, 'email', v_email,
      'name', COALESCE(p_name, split_part(v_email, '@', 1)), 'email_verified', true
    ),
    'email', now(), now(), now()
  );

  -- Le trigger handle_new_user a déjà créé la ligne admin_profiles ;
  -- on complète name/username au cas où.
  UPDATE public.admin_profiles
     SET name     = COALESCE(p_name, name),
         username = COALESCE(p_username, username)
   WHERE id = v_user_id;

  RETURN jsonb_build_object('ok', true, 'auth_user_id', v_user_id);

EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.create_admin_account(text, text, text, text) FROM PUBLIC, anon, authenticated;


-- ============================================================================
-- SECTION 7 — RPC CUVES : mise à jour atomique des niveaux
-- ----------------------------------------------------------------------------
-- Le client n'écrit JAMAIS `tanks.current` en valeur absolue : il envoie un
-- DELTA. Sans ça, deux écritures rapprochées (modification d'un BL + clôture
-- de brigade, ou deux sessions ouvertes) s'écrasaient et le niveau devenait faux.
-- ============================================================================

-- Litres → degrés (jauge), par interpolation linéaire sur la table de
-- conversion de station_settings.conversion_tables. NULL si pas de table.
CREATE OR REPLACE FUNCTION public.tank_degrees_from_liters(p_tank_id uuid, p_liters numeric)
RETURNS numeric LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_curve jsonb;
  v_lower record;
  v_upper record;
BEGIN
  SELECT conversion_tables -> p_tank_id::text INTO v_curve
    FROM public.station_settings LIMIT 1;

  IF v_curve IS NULL OR jsonb_typeof(v_curve) <> 'array' OR jsonb_array_length(v_curve) = 0 THEN
    RETURN NULL;
  END IF;

  SELECT (e->>'degree')::numeric AS degree, (e->>'liters')::numeric AS liters
    INTO v_lower
    FROM jsonb_array_elements(v_curve) e
   WHERE (e->>'liters')::numeric <= p_liters
   ORDER BY (e->>'liters')::numeric DESC LIMIT 1;

  SELECT (e->>'degree')::numeric AS degree, (e->>'liters')::numeric AS liters
    INTO v_upper
    FROM jsonb_array_elements(v_curve) e
   WHERE (e->>'liters')::numeric >= p_liters
   ORDER BY (e->>'liters')::numeric ASC LIMIT 1;

  IF v_lower.liters IS NULL THEN RETURN v_upper.degree; END IF;  -- sous la courbe
  IF v_upper.liters IS NULL THEN RETURN v_lower.degree; END IF;  -- au-delà
  IF v_upper.liters = v_lower.liters THEN RETURN v_lower.degree; END IF;

  RETURN v_lower.degree
       + (p_liters - v_lower.liters) / (v_upper.liters - v_lower.liters)
       * (v_upper.degree - v_lower.degree);
END;
$$;


-- Ajustement atomique : verrou de ligne (FOR UPDATE), plancher à 0, et
-- resynchronisation de `degrees` (GPL → % capacité ; sinon table de conversion).
CREATE OR REPLACE FUNCTION public.adjust_tank_level(p_tank_id uuid, p_delta numeric)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tank        public.tanks%ROWTYPE;
  v_new_liters  numeric;
  v_new_degrees numeric;
BEGIN
  IF p_tank_id IS NULL OR COALESCE(p_delta, 0) = 0 THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_tank FROM public.tanks WHERE id = p_tank_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'adjust_tank_level: cuve % introuvable', p_tank_id;
  END IF;

  v_new_liters := GREATEST(0, COALESCE(v_tank."current", 0) + p_delta);

  IF v_tank.type = 'GPL' THEN
    v_new_degrees := CASE
      WHEN COALESCE(v_tank.capacity, 0) > 0
        THEN LEAST(100, GREATEST(0, v_new_liters / v_tank.capacity * 100))
      ELSE v_tank.degrees
    END;
  ELSE
    v_new_degrees := COALESCE(public.tank_degrees_from_liters(p_tank_id, v_new_liters), v_tank.degrees);
  END IF;

  UPDATE public.tanks
     SET "current" = v_new_liters,
         degrees   = v_new_degrees
   WHERE id = p_tank_id;

  RETURN v_new_liters;
END;
$$;

GRANT EXECUTE ON FUNCTION public.tank_degrees_from_liters(uuid, numeric) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_tank_level(uuid, numeric)        TO anon, authenticated;


-- ============================================================================
-- SECTION 8 — REALTIME
-- Diffuse les changements aux autres sessions ouvertes (subscribeTable()).
-- ============================================================================

DO $$
DECLARE
  t text;
  realtime_tables text[] := ARRAY[
    'tanks','pumps','pump_nozzles','tracks','products','clients','suppliers',
    'pompistes','brigade_chefs','gerants','magasin_workers',
    'brigades','brigade_accounting','brigade_accounting_justifications',
    'brigade_decalage_alerts','tpe_transactions',
    'fuel_sales','shop_sales','delivery_notes','delivery_note_photos',
    'fuel_invoices','fuel_receipts','purchases','expenses','inventories',
    'station_settings','daily_reports','activity_log'
  ];
BEGIN
  FOREACH t IN ARRAY realtime_tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
EXCEPTION WHEN others THEN
  RAISE WARNING 'Realtime non configuré (publication supabase_realtime absente ?): %', SQLERRM;
END $$;


-- ============================================================================
-- SECTION 9 — DONNÉES INITIALES
-- ============================================================================

-- ── 9.1 Ligne unique de paramètres (obligatoire : getSettings() la lit) ─────
INSERT INTO public.station_settings (name)
SELECT 'Station Naftal'
WHERE NOT EXISTS (SELECT 1 FROM public.station_settings);


-- ── 9.2 ⚠⚠ COMPTE ADMINISTRATEUR — MODIFIEZ CES 4 VALEURS ⚠⚠ ───────────────
--
-- Ce sont les identifiants avec lesquels vous vous connecterez à l'application.
-- CHANGEZ l'e-mail et le mot de passe AVANT d'exécuter ce fichier.
-- Le mot de passe est haché en bcrypt : il n'est jamais stocké en clair.
--
--   Paramètres : (e-mail, mot de passe, nom affiché, nom d'utilisateur)
--
-- Relancer cette ligne avec le même e-mail = réinitialisation du mot de passe.
SELECT public.create_admin_account(
  'admin@station.dz',        -- ← e-mail de connexion
  'ChangeMoi2026!',          -- ← mot de passe (6 caractères minimum)
  'Administrateur',          -- ← nom affiché
  'admin'                    -- ← nom d'utilisateur
) AS admin_creation_result;


-- ── 9.3 (Optionnel) Comptes travailleurs de démonstration ───────────────────
--
-- Dans l'usage normal, les comptes travailleurs se créent DEPUIS L'APPLICATION :
--   Pompistes / Chefs de brigade / Gérants / Magasin → fiche → "Accès à
--   l'application" → identifiant + mot de passe. L'app appelle alors
--   provision_worker_account('create', …) — la fonction créée en 6.4.
--
-- Le bloc ci-dessous fait la même chose en SQL. DÉCOMMENTEZ-LE pour créer un
-- pompiste et un chef de brigade de test, connectables immédiatement.
--
-- DO $$
-- DECLARE
--   v_pompiste_id uuid := gen_random_uuid();
--   v_chef_id     uuid := gen_random_uuid();
--   v_res         jsonb;
-- BEGIN
--   -- 1) La fiche travailleur doit exister AVANT le compte : la RPC fait un
--   --    UPDATE …SET auth_user_id WHERE id = p_worker_id.
--   INSERT INTO public.brigade_chefs (id, name, email, status, base_salary, has_access)
--   VALUES (v_chef_id, 'Chef Démo', 'chef.demo@station.dz', 'Actif', 45000, true);
--
--   INSERT INTO public.pompistes (id, name, email, status, base_salary, has_access, chef_id)
--   VALUES (v_pompiste_id, 'Pompiste Démo', 'pompiste.demo@station.dz', 'Actif', 30000, true, v_chef_id);
--
--   -- 2) Comptes de connexion
--   v_res := public.provision_worker_account(
--     'create', 'chef_brigade', v_chef_id, 'chef.demo', 'ChefDemo2026!',
--     'Chef Démo', 'chef.demo@station.dz');
--   RAISE NOTICE 'Chef  : %', v_res;
--
--   v_res := public.provision_worker_account(
--     'create', 'pompiste', v_pompiste_id, 'pompiste.demo', 'PompDemo2026!',
--     'Pompiste Démo', 'pompiste.demo@station.dz');
--   RAISE NOTICE 'Pompiste : %', v_res;
-- END $$;
--
-- Sans e-mail renseigné, l'identifiant de connexion devient
-- <username>@workers.station.local (ex. pompiste.demo@workers.station.local).


-- ============================================================================
-- SECTION 10 — VÉRIFICATION (lecture seule)
-- Les résultats s'affichent dans l'onglet "Results" du SQL Editor.
-- ============================================================================

-- 10.1 Les 49 tables sont-elles créées ?
SELECT 'TABLES' AS controle,
       count(*)::text || ' / 49' AS resultat,
       CASE WHEN count(*) >= 49 THEN 'OK' ELSE 'MANQUANTES' END AS statut
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

-- 10.2 Les 8 buckets existent-ils et sont-ils publics ?
--      `public = true` est OBLIGATOIRE, sinon aucune image ne s'affiche.
SELECT 'BUCKETS' AS controle, id AS bucket,
       CASE WHEN public THEN 'public OK' ELSE '⚠ PRIVÉ — images cassées' END AS statut,
       pg_size_pretty(file_size_limit::bigint) AS taille_max
FROM storage.buckets
WHERE id IN ('station-logos','product-images','worker-photos','bon-photos',
             'delivery-photos','invoices','expense-receipts','client-receipts')
ORDER BY id;

-- 10.3 Les fonctions d'authentification et de cuve sont-elles en place ?
--      tank_degrees_from_liters est volontairement STABLE (et non DEFINER) :
--      elle est appelée par adjust_tank_level, qui porte déjà les privilèges.
SELECT 'FONCTIONS' AS controle, proname AS fonction,
       CASE
         WHEN proname = 'tank_degrees_from_liters' AND NOT prosecdef THEN 'OK (STABLE, voulu)'
         WHEN prosecdef THEN 'OK (SECURITY DEFINER)'
         ELSE '⚠ devrait être SECURITY DEFINER'
       END AS statut
FROM pg_proc
WHERE proname IN ('get_my_role','get_my_worker','provision_worker_account',
                  'create_admin_account','adjust_tank_level',
                  'tank_degrees_from_liters','handle_new_user','auto_confirm_email')
ORDER BY proname;

-- 10.4 Le compte admin est-il connectable ?
--      Les 3 colonnes doivent être à "OK" pour que le login fonctionne.
SELECT 'ADMIN' AS controle,
       u.email,
       CASE WHEN u.email_confirmed_at IS NOT NULL THEN 'OK' ELSE '⚠ non confirmé' END AS email_confirme,
       CASE WHEN EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id)
            THEN 'OK' ELSE '⚠ identité manquante — login impossible' END AS identite,
       CASE WHEN EXISTS (SELECT 1 FROM public.admin_profiles a WHERE a.id = u.id)
            THEN 'OK' ELSE '⚠ profil admin manquant' END AS profil_admin
FROM auth.users u
WHERE EXISTS (SELECT 1 FROM public.admin_profiles a WHERE a.id = u.id);

-- 10.5 Aucun travailleur ne doit avoir de profil admin (élévation de privilège).
--      Ce contrôle doit renvoyer ZÉRO ligne.
SELECT 'ALERTE' AS controle,
       'Travailleur avec profil admin : ' || a.email AS probleme
FROM public.admin_profiles a
WHERE EXISTS (SELECT 1 FROM public.pompistes       w WHERE w.auth_user_id = a.id)
   OR EXISTS (SELECT 1 FROM public.brigade_chefs   w WHERE w.auth_user_id = a.id)
   OR EXISTS (SELECT 1 FROM public.gerants         w WHERE w.auth_user_id = a.id)
   OR EXISTS (SELECT 1 FROM public.magasin_workers w WHERE w.auth_user_id = a.id);

-- 10.6 La ligne de paramètres unique existe-t-elle ?
SELECT 'SETTINGS' AS controle,
       count(*)::text || ' ligne(s)' AS resultat,
       CASE WHEN count(*) = 1 THEN 'OK' ELSE '⚠ doit valoir exactement 1' END AS statut
FROM public.station_settings;


-- ============================================================================
-- SECTION 11 — (OPTIONNEL) DURCISSEMENT RLS PAR RÔLE
-- ----------------------------------------------------------------------------
-- À n'appliquer QUE si vous voulez que les droits soient réellement imposés
-- côté serveur (et pas seulement masqués dans l'interface).
--
-- Exemple : un pompiste ne voit que SES propres ventes ; l'admin voit tout.
-- ⚠ Testez sur un projet de préproduction : l'app charge la totalité des tables
--   au démarrage (hydratation), donc une policy trop stricte vide des écrans.
--
-- DROP POLICY IF EXISTS fuel_sales_authenticated_all ON public.fuel_sales;
--
-- CREATE POLICY fuel_sales_admin_all ON public.fuel_sales
--   FOR ALL TO authenticated
--   USING      (public.get_my_role() IN ('admin','gerant','chef_brigade'))
--   WITH CHECK (public.get_my_role() IN ('admin','gerant','chef_brigade'));
--
-- CREATE POLICY fuel_sales_pompiste_own ON public.fuel_sales
--   FOR ALL TO authenticated
--   USING      (pompiste_id IN (SELECT id FROM public.pompistes WHERE auth_user_id = auth.uid()))
--   WITH CHECK (pompiste_id IN (SELECT id FROM public.pompistes WHERE auth_user_id = auth.uid()));
--
-- ============================================================================
-- FIN — Installation terminée.
--
-- PROCHAINES ÉTAPES
--   1. Renseignez .env avec l'URL et l'anon key du projet, puis rebuild.
--   2. Connectez-vous avec l'e-mail/mot de passe de la section 9.2.
--   3. Paramètres → nom, logo, prix des carburants, tables de conversion.
--   4. Créez les cuves, pistes, pompes et pistolets.
--   5. Créez les travailleurs et cochez "Accès à l'application" pour leur
--      générer un compte de connexion (via provision_worker_account).
-- ============================================================================
