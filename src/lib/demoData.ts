/* ─────────────────────────────────────────────────────────────────────────────
 * DONNÉES DE DÉMONSTRATION — StationPro (mode démo, 100 % hors-ligne)
 *
 * Cette application de démonstration ne se connecte à AUCUNE base de données.
 * Toutes les interfaces sont alimentées par les tables constantes ci-dessous,
 * chargées en mémoire au démarrage par `src/lib/localDb.ts`.
 *
 * Les lignes respectent exactement le schéma (snake_case) attendu par les
 * mappers de `src/store/AppContext.tsx`, si bien qu'aucune page n'a eu besoin
 * d'être modifiée : elles consomment les mêmes formes d'objets qu'avant.
 *
 * Les dates sont calculées relativement au jour d'ouverture de la démo, pour
 * que le tableau de bord, la fiche journalière et les statistiques affichent
 * toujours des chiffres « du jour » et non des données périmées.
 * ────────────────────────────────────────────────────────────────────────── */

import { getDefaultPermissions } from './permissionDefaults';

// ─── Helpers de dates relatives ───────────────────────────────────────────────

const START = new Date();

/* Toutes les dates sont calculées en UTC, exactement comme les pages de
 * l'application qui comparent avec `new Date().toISOString().split('T')[0]`.
 * C'est ce qui garantit que les ventes « du jour » tombent bien le bon jour,
 * quel que soit le fuseau horaire du visiteur. */

/** `YYYY-MM-DD` pour aujourd'hui + `offset` jours (offset négatif = passé). */
export function day(offset = 0): string {
  const d = new Date(START);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

/** Horodatage ISO complet pour aujourd'hui + `offset` jours à `h:m` (UTC). */
export function stamp(offset = 0, h = 8, m = 0): string {
  const d = new Date(START);
  d.setUTCDate(d.getUTCDate() + offset);
  d.setUTCHours(h, m, 0, 0);
  return d.toISOString();
}

/** `YYYY-MM` du mois courant + `offset` mois. */
function month(offset = 0): string {
  const d = new Date(START);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + offset);
  return d.toISOString().slice(0, 7);
}

/** Générateur pseudo-aléatoire déterministe : la démo est identique à chaque
 *  lancement, seules les dates glissent avec le calendrier. */
function makeRandom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const pick = <T,>(rnd: () => number, arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
const between = (rnd: () => number, min: number, max: number, decimals = 0): number => {
  const v = min + rnd() * (max - min);
  const p = 10 ** decimals;
  return Math.round(v * p) / p;
};

// ─── Comptes de démonstration ─────────────────────────────────────────────────

export interface DemoAccount {
  id: string;
  email: string;
  password: string;
  name: string;
  role: 'admin' | 'pompiste' | 'chef_brigade' | 'gerant' | 'magasin';
  label: string;
}

/** Le mot de passe est identique pour tous les comptes : c'est une démo. */
export const DEMO_PASSWORD = 'demo1234';

export const DEMO_ACCOUNTS: DemoAccount[] = [
  { id: 'auth-admin',   email: 'admin@station-altech.dz',    password: DEMO_PASSWORD, name: 'Yacine Belkacem',  role: 'admin',        label: 'Administrateur' },
  { id: 'auth-gerant',  email: 'gerant@station-altech.dz',   password: DEMO_PASSWORD, name: 'Nadia Cherif',     role: 'gerant',       label: 'Gérante' },
  { id: 'auth-chef',    email: 'chef@station-altech.dz',     password: DEMO_PASSWORD, name: 'Karim Haddad',     role: 'chef_brigade', label: 'Chef de brigade' },
  { id: 'auth-pompiste',email: 'pompiste@station-altech.dz', password: DEMO_PASSWORD, name: 'Sofiane Merabet',  role: 'pompiste',     label: 'Pompiste' },
  { id: 'auth-magasin', email: 'magasin@station-altech.dz',  password: DEMO_PASSWORD, name: 'Amina Ziani',      role: 'magasin',      label: 'Employée magasin' },
];

/** Compte utilisé par le bouton « Connexion démo » de la page de login. */
export const DEFAULT_DEMO_ACCOUNT = DEMO_ACCOUNTS[0];

// ─── Paramètres station ───────────────────────────────────────────────────────

const FUEL_PRICES = { SUPER: 45.62, DIESEL: 29.01, ESSENCE: 45.62, GASOIL: 29.01, GPL: 9.00 };
const FUEL_BUY_PRICES = { SUPER: 41.80, DIESEL: 26.40, ESSENCE: 41.80, GASOIL: 26.40, GPL: 7.60 };

/** Courbe de jaugeage : degrés (cm) → litres, légèrement non linéaire comme
 *  sur une cuve cylindrique horizontale réelle. */
function gaugeCurve(capacity: number, maxDegrees: number) {
  const points: { degree: number; liters: number }[] = [];
  for (let d = 0; d <= maxDegrees; d += 10) {
    const r = d / maxDegrees;
    // Profil cylindrique : plus « plat » aux extrémités, plus dense au milieu.
    const ratio = r - (Math.sin(2 * Math.PI * r) / (2 * Math.PI)) * 0.35;
    points.push({ degree: d, liters: Math.round(capacity * ratio) });
  }
  return points;
}

// ─── Cuves ────────────────────────────────────────────────────────────────────

const tanks = [
  { id: 'tank-01', name: 'Cuve 1 — Essence Super', type: 'SUPER',  capacity: 30000, current: 18450, degrees: 128, alert_threshold: 5000, notes: 'Cuve principale essence, côté nord.' },
  { id: 'tank-02', name: 'Cuve 2 — Gasoil A',      type: 'GASOIL', capacity: 40000, current: 27300, degrees: 142, alert_threshold: 6000, notes: 'Cuve gasoil principale.' },
  { id: 'tank-03', name: 'Cuve 3 — Gasoil B',      type: 'GASOIL', capacity: 40000, current:  6200, degrees:  38, alert_threshold: 8000, notes: 'Niveau bas — réapprovisionnement à programmer.' },
  { id: 'tank-04', name: 'Cuve 4 — GPL Sirghaz',   type: 'GPL',    capacity: 15000, current:  8600, degrees:  57, alert_threshold: 3000, notes: 'Jauge en pourcentage de remplissage.' },
];

const conversionTables: Record<string, { degree: number; liters: number }[]> = {
  'tank-01': gaugeCurve(30000, 200),
  'tank-02': gaugeCurve(40000, 220),
  'tank-03': gaugeCurve(40000, 220),
};

const stationSettings = {
  id: 'settings-01',
  name: 'Station Altech',
  logo_url: null as string | null,
  address: 'RN 5, Zone Industrielle — Sétif 19000, Algérie',
  phone: '+213 36 84 12 45',
  email: 'contact@station-altech.dz',
  fiscal_id: '000119004512834',
  rc: '19/00-0451283 B 24',
  fuel_prices: FUEL_PRICES,
  fuel_buy_prices: FUEL_BUY_PRICES,
  conversion_tables: conversionTables,
  product_categories: ['Lubrifiants', 'Accessoires', 'Lavage', 'Boissons', 'Pneumatique', 'Magasin'],
  expense_categories: ['Salaires', 'Entretien', 'Électricité', 'Eau', 'Loyer', 'Impôts', 'Transport', 'Divers'],
  product_units: ['Pièce', 'Litre', 'Kg', 'Carton', 'Pack', 'Bidon'],
  decalage_positif_actif: true,
  decalage_negatif_actif: true,
  decalage_positif_seuil: 150,
  decalage_negatif_seuil: 150,
  created_at: stamp(-400, 9, 0),
};

// ─── Pistes / Pompes / Pistolets ──────────────────────────────────────────────

const tracks = [
  { id: 'track-01', name: 'Piste 1 — Nord',   created_at: stamp(-400, 9, 5) },
  { id: 'track-02', name: 'Piste 2 — Sud',    created_at: stamp(-400, 9, 6) },
  { id: 'track-03', name: 'Piste 3 — Est',    created_at: stamp(-400, 9, 7) },
  { id: 'track-04', name: 'Piste 4 — GPL',    created_at: stamp(-400, 9, 8) },
];

const pumps = [
  { id: 'pump-01', number: 'P1', name: 'Pompe 1 — Super',  tank_id: 'tank-01', track_id: 'track-01', type: 'SUPER',  last_index: 845210,  status: 'Actif',       current_brigade_start_index: null, created_at: stamp(-400, 9, 10) },
  { id: 'pump-02', number: 'P2', name: 'Pompe 2 — Gasoil', tank_id: 'tank-02', track_id: 'track-01', type: 'GASOIL', last_index: 1204880, status: 'Actif',       current_brigade_start_index: null, created_at: stamp(-400, 9, 11) },
  { id: 'pump-03', number: 'P3', name: 'Pompe 3 — Super',  tank_id: 'tank-01', track_id: 'track-02', type: 'SUPER',  last_index: 662140,  status: 'Actif',       current_brigade_start_index: null, created_at: stamp(-400, 9, 12) },
  { id: 'pump-04', number: 'P4', name: 'Pompe 4 — Gasoil', tank_id: 'tank-02', track_id: 'track-02', type: 'GASOIL', last_index: 990455,  status: 'Actif',       current_brigade_start_index: null, created_at: stamp(-400, 9, 13) },
  { id: 'pump-05', number: 'P5', name: 'Pompe 5 — Gasoil', tank_id: 'tank-03', track_id: 'track-03', type: 'GASOIL', last_index: 511900,  status: 'Maintenance', current_brigade_start_index: null, created_at: stamp(-400, 9, 14) },
  { id: 'pump-06', number: 'P6', name: 'Pompe 6 — GPL',    tank_id: 'tank-04', track_id: 'track-04', type: 'GPL',    last_index: 288730,  status: 'Actif',       current_brigade_start_index: null, created_at: stamp(-400, 9, 15) },
];

const pumpNozzles = [
  { id: 'noz-01', pump_id: 'pump-01', name: 'Pistolet 1A', last_index: 512340, start_index: 511120, status: 'Actif' },
  { id: 'noz-02', pump_id: 'pump-01', name: 'Pistolet 1B', last_index: 332870, start_index: 332180, status: 'Actif' },
  { id: 'noz-03', pump_id: 'pump-02', name: 'Pistolet 2A', last_index: 704210, start_index: 702940, status: 'Actif' },
  { id: 'noz-04', pump_id: 'pump-02', name: 'Pistolet 2B', last_index: 500670, start_index: 499810, status: 'Actif' },
  { id: 'noz-05', pump_id: 'pump-03', name: 'Pistolet 3A', last_index: 401220, start_index: 400390, status: 'Actif' },
  { id: 'noz-06', pump_id: 'pump-03', name: 'Pistolet 3B', last_index: 260920, start_index: 260350, status: 'Actif' },
  { id: 'noz-07', pump_id: 'pump-04', name: 'Pistolet 4A', last_index: 612300, start_index: 611240, status: 'Actif' },
  { id: 'noz-08', pump_id: 'pump-04', name: 'Pistolet 4B', last_index: 378155, start_index: 377490, status: 'Actif' },
  { id: 'noz-09', pump_id: 'pump-05', name: 'Pistolet 5A', last_index: 511900, start_index: 511900, status: 'Inactif' },
  { id: 'noz-10', pump_id: 'pump-06', name: 'Pistolet 6A', last_index: 288730, start_index: 288010, status: 'Actif' },
].map(n => ({ ...n, created_at: stamp(-400, 9, 20) }));

// ─── Chauffeurs ───────────────────────────────────────────────────────────────

const drivers = [
  { id: 'drv-01', name: 'Rachid Boudiaf',  status: 'Actif', phone: '0661 24 18 90', email: 'r.boudiaf@transnaftal.dz', address: 'Sétif' },
  { id: 'drv-02', name: 'Hocine Lamari',   status: 'Actif', phone: '0770 45 62 31', email: 'h.lamari@transnaftal.dz',  address: 'El Eulma' },
  { id: 'drv-03', name: 'Abdelkader Saïdi', status: 'Actif', phone: '0555 90 11 27', email: '',                        address: 'Bordj Bou Arréridj' },
].map(d => ({ ...d, created_at: stamp(-300, 10, 0) }));

// ─── Fournisseurs ─────────────────────────────────────────────────────────────

const suppliers = [
  { id: 'sup-01', ref: 'FRS-001', name: 'NAFTAL — District Carburants Sétif', contact: 'M. Belhadj', phone: '036 92 14 07', email: 'commandes.setif@naftal.dz',  address: 'Zone dépôt, Sétif',      balance: 1_842_500, total_purchases: 24_610_000, nif: '000119001234567', nis: '001900123456', article: '19001234567', rc: '19/00-0012345 B 09', type: 'Carburant' },
  { id: 'sup-02', ref: 'FRS-002', name: 'Lubrafrique SPA',                    contact: 'Mme Ouali',  phone: '021 45 33 18', email: 'ventes@lubrafrique.dz',     address: 'Rouiba, Alger',          balance: 186_400,   total_purchases: 2_940_000,  nif: '000116004567890', nis: '001600456789', article: '16004567890', rc: '16/00-0456789 B 12', type: 'Magasin' },
  { id: 'sup-03', ref: 'FRS-003', name: 'Sarl Distri-Sétif',                  contact: 'M. Ferhat',  phone: '036 74 20 55', email: 'contact@distrisetif.dz',    address: 'Ain Arnat, Sétif',       balance: 0,         total_purchases: 1_215_000,  nif: '000119007788990', nis: '001900778899', article: '19007788990', rc: '19/00-0778899 B 18', type: 'Magasin' },
  { id: 'sup-04', ref: 'FRS-004', name: 'Pneus Zeghdoud & Fils',              contact: 'M. Zeghdoud',phone: '0661 08 74 12', email: 'zeghdoud.pneus@gmail.com', address: 'El Eulma, Sétif',        balance: 94_800,    total_purchases: 780_000,    nif: '000119003344556', nis: '001900334455', article: '19003344556', rc: '19/00-0334455 B 20', type: 'Magasin' },
].map((s, i) => ({ ...s, created_at: stamp(-350 + i, 11, 0) }));

const supplierAppointments = [
  { id: 'sapt-01', supplier_id: 'sup-01', purchase_id: null, date: day(6),  amount: 900_000, notes: 'Échéance facture carburant FC-2418', is_paid: false },
  { id: 'sapt-02', supplier_id: 'sup-02', purchase_id: null, date: day(12), amount: 186_400, notes: 'Règlement lubrifiants',              is_paid: false },
  { id: 'sapt-03', supplier_id: 'sup-04', purchase_id: null, date: day(-4), amount: 60_000,  notes: 'Acompte pneumatique',                is_paid: true },
];

const supplierDebtPayments = [
  { id: 'sdp-01', supplier_id: 'sup-01', purchase_id: null, delivery_note_id: 'dn-02', date: day(-9),  amount: 1_200_000, total_due: 3_042_500, rest: 1_842_500, payment_mode: 'VIREMENT', cheque_number: null,      notes: 'Virement BEA' },
  { id: 'sdp-02', supplier_id: 'sup-02', purchase_id: null, delivery_note_id: null,    date: day(-15), amount: 150_000,   total_due: 336_400,   rest: 186_400,   payment_mode: 'CHEQUE',   cheque_number: '4412876', notes: '' },
  { id: 'sdp-03', supplier_id: 'sup-04', purchase_id: null, delivery_note_id: null,    date: day(-4),  amount: 60_000,    total_due: 154_800,   rest: 94_800,    payment_mode: 'ESPECES',  cheque_number: null,      notes: 'Acompte' },
];

// ─── Clients ──────────────────────────────────────────────────────────────────

const clients = [
  { id: 'cli-01', name: 'ETB Sahraoui Travaux Publics', phone: '0661 74 20 18', cin: '',            email: 'contact@sahraoui-tp.dz',  address: 'Z.I. Sétif',        contact_person: 'M. Sahraoui', balance: 0,      debt: 428_500, credit_limit: 800_000, payment_delay: 30, type: 'ENTREPRISE',   payment_mode: 'CREDIT',  nif: '000119005566778', nis: '001900556677', article: '19005566778', rc: '19/00-0556677 B 15', advance_balance: 0 },
  { id: 'cli-02', name: 'Transport Boukhalfa SARL',     phone: '0770 12 45 90', cin: '',            email: 'boukhalfa.trans@gmail.com', address: 'El Eulma',        contact_person: 'M. Boukhalfa', balance: 0,    debt: 162_300, credit_limit: 400_000, payment_delay: 15, type: 'ENTREPRISE',   payment_mode: 'CREDIT',  nif: '000119008899001', nis: '001900889900', article: '19008899001', rc: '19/00-0889900 B 19', advance_balance: 0 },
  { id: 'cli-03', name: 'APC de Ain Arnat',             phone: '036 55 78 12',  cin: '',            email: 'apc.ainarnat@wilaya-setif.dz', address: 'Ain Arnat',    contact_person: 'Secrétariat',  balance: 0,    debt: 96_000,  credit_limit: 500_000, payment_delay: 45, type: 'GOUVERNEMENT', payment_mode: 'CREDIT',  nif: '000119002233445', nis: '001900223344', article: '19002233445', rc: '',                   advance_balance: 0 },
  { id: 'cli-04', name: 'Mohamed Larbi Benaissa',       phone: '0555 33 21 07', cin: '190456789',   email: '',                        address: 'Cité Tlidjene, Sétif', contact_person: '',        balance: 0,      debt: 0,       credit_limit: 0,       payment_delay: 0,  type: 'PARTICULIER',  payment_mode: 'CASH',    nif: '', nis: '', article: '', rc: '', advance_balance: 25_000 },
  { id: 'cli-05', name: 'Auto-École El Amel',           phone: '0661 90 34 55', cin: '',            email: 'elamel.autoecole@gmail.com', address: 'Centre-ville, Sétif', contact_person: 'M. Djaballah', balance: 0, debt: 38_400, credit_limit: 150_000, payment_delay: 30, type: 'ENTREPRISE',  payment_mode: 'CREDIT',  nif: '000119006677889', nis: '001900667788', article: '19006677889', rc: '19/00-0667788 B 21', advance_balance: 0 },
  { id: 'cli-06', name: 'Farid Meziane',                phone: '0770 66 18 42', cin: '190112233',   email: '',                        address: 'Bordj Bou Arréridj', contact_person: '',           balance: 0,      debt: 0,       credit_limit: 0,       payment_delay: 0,  type: 'PARTICULIER',  payment_mode: 'ADVANCE', nif: '', nis: '', article: '', rc: '', advance_balance: 60_000 },
].map((c, i) => ({ ...c, created_at: stamp(-320 + i * 3, 12, 0) }));

const clientAppointments = [
  { id: 'capt-01', client_id: 'cli-01', sale_id: null, date: day(5),  amount: 428_500, notes: 'Échéance mensuelle carburant', is_paid: false },
  { id: 'capt-02', client_id: 'cli-02', sale_id: null, date: day(2),  amount: 162_300, notes: 'Relance à faire',              is_paid: false },
  { id: 'capt-03', client_id: 'cli-03', sale_id: null, date: day(20), amount: 96_000,  notes: 'Mandat administratif',         is_paid: false },
];

const clientTransactions = [
  { id: 'ctx-01', client_id: 'cli-01', date: day(-22), type: 'PAYMENT',  amount: 350_000, mode: 'VIREMENT', receipt_number: 'REC-1042', receipt_photo_url: null, notes: 'Règlement partiel' },
  { id: 'ctx-02', client_id: 'cli-01', date: day(-8),  type: 'SALE',     amount: 218_500, mode: 'CREDIT',   receipt_number: null,       receipt_photo_url: null, notes: 'Bons carburant semaine 3' },
  { id: 'ctx-03', client_id: 'cli-02', date: day(-14), type: 'PAYMENT',  amount: 120_000, mode: 'CHEQUE',   receipt_number: 'REC-1051', receipt_photo_url: null, notes: '' },
  { id: 'ctx-04', client_id: 'cli-04', date: day(-6),  type: 'RECHARGE', amount: 40_000,  mode: 'ESPECES',  receipt_number: 'REC-1063', receipt_photo_url: null, notes: 'Recharge avance client' },
  { id: 'ctx-05', client_id: 'cli-04', date: day(-2),  type: 'SALE',     amount: 15_000,  mode: 'AVANCE',   receipt_number: null,       receipt_photo_url: null, notes: '' },
  { id: 'ctx-06', client_id: 'cli-06', date: day(-3),  type: 'RECHARGE', amount: 60_000,  mode: 'ESPECES',  receipt_number: 'REC-1070', receipt_photo_url: null, notes: 'Recharge' },
  { id: 'ctx-07', client_id: 'cli-05', date: day(-11), type: 'SALE',     amount: 38_400,  mode: 'CREDIT',   receipt_number: null,       receipt_photo_url: null, notes: 'Bons auto-école' },
].map((t, i) => ({ ...t, created_at: stamp(-25 + i * 3, 14, 0) }));

// ─── Marques & Produits ───────────────────────────────────────────────────────

const productBrands = [
  { id: 'brand-01', name: 'Naftal' },
  { id: 'brand-02', name: 'Total' },
  { id: 'brand-03', name: 'Mobil' },
  { id: 'brand-04', name: 'Bosch' },
  { id: 'brand-05', name: 'Michelin' },
].map(b => ({ ...b, created_at: stamp(-340, 9, 0) }));

const products = [
  { id: 'prd-01', ref: 'LUB-001', name: 'Huile moteur Naftal 15W40 — 5 L',  category: 'Lubrifiants', buy_price: 2350, selling_price: 3200, stock: 48,  min_stock: 12, barcode: '6130001120014', unit: 'Bidon',  brand: 'Naftal',   brand_id: 'brand-01', tva_rate: 19, sell_by_details: true,  detail_capacity: 5, detail_unit: 'Litre' },
  { id: 'prd-02', ref: 'LUB-002', name: 'Huile moteur Total Quartz 10W40 — 4 L', category: 'Lubrifiants', buy_price: 3900, selling_price: 5100, stock: 26, min_stock: 10, barcode: '6130001120021', unit: 'Bidon', brand: 'Total', brand_id: 'brand-02', tva_rate: 19, sell_by_details: true, detail_capacity: 4, detail_unit: 'Litre' },
  { id: 'prd-03', ref: 'LUB-003', name: 'Huile boîte Mobil 80W90 — 2 L',    category: 'Lubrifiants', buy_price: 1700, selling_price: 2350, stock: 9,   min_stock: 10, barcode: '6130001120038', unit: 'Bidon',  brand: 'Mobil',    brand_id: 'brand-03', tva_rate: 19, sell_by_details: false, detail_capacity: null, detail_unit: null },
  { id: 'prd-04', ref: 'LUB-004', name: 'Liquide de refroidissement — 5 L', category: 'Lubrifiants', buy_price: 900,  selling_price: 1400, stock: 34,  min_stock: 12, barcode: '6130001120045', unit: 'Bidon',  brand: 'Naftal',   brand_id: 'brand-01', tva_rate: 19, sell_by_details: false, detail_capacity: null, detail_unit: null },
  { id: 'prd-05', ref: 'ACC-001', name: 'Filtre à huile Bosch P3274',       category: 'Accessoires', buy_price: 780,  selling_price: 1250, stock: 62,  min_stock: 20, barcode: '6130002230011', unit: 'Pièce',  brand: 'Bosch',    brand_id: 'brand-04', tva_rate: 19, sell_by_details: false, detail_capacity: null, detail_unit: null },
  { id: 'prd-06', ref: 'ACC-002', name: 'Filtre à air Bosch S0142',         category: 'Accessoires', buy_price: 1100, selling_price: 1750, stock: 41,  min_stock: 15, barcode: '6130002230028', unit: 'Pièce',  brand: 'Bosch',    brand_id: 'brand-04', tva_rate: 19, sell_by_details: false, detail_capacity: null, detail_unit: null },
  { id: 'prd-07', ref: 'ACC-003', name: 'Balai essuie-glace 55 cm',         category: 'Accessoires', buy_price: 420,  selling_price: 750,  stock: 7,   min_stock: 15, barcode: '6130002230035', unit: 'Pièce',  brand: 'Bosch',    brand_id: 'brand-04', tva_rate: 19, sell_by_details: false, detail_capacity: null, detail_unit: null },
  { id: 'prd-08', ref: 'ACC-004', name: 'Ampoule H4 12V 60/55W',           category: 'Accessoires', buy_price: 180,  selling_price: 350,  stock: 120, min_stock: 30, barcode: '6130002230042', unit: 'Pièce',  brand: 'Bosch',    brand_id: 'brand-04', tva_rate: 19, sell_by_details: false, detail_capacity: null, detail_unit: null },
  { id: 'prd-09', ref: 'PNE-001', name: 'Pneu Michelin 185/65 R15',         category: 'Pneumatique', buy_price: 9800, selling_price: 13500, stock: 16, min_stock: 6,  barcode: '6130003340018', unit: 'Pièce',  brand: 'Michelin', brand_id: 'brand-05', tva_rate: 19, sell_by_details: false, detail_capacity: null, detail_unit: null },
  { id: 'prd-10', ref: 'PNE-002', name: 'Pneu Michelin 195/65 R15',         category: 'Pneumatique', buy_price: 11200, selling_price: 15400, stock: 4, min_stock: 6,  barcode: '6130003340025', unit: 'Pièce',  brand: 'Michelin', brand_id: 'brand-05', tva_rate: 19, sell_by_details: false, detail_capacity: null, detail_unit: null },
  { id: 'prd-11', ref: 'LAV-001', name: 'Lavage complet véhicule léger',    category: 'Lavage',      buy_price: 0,    selling_price: 900,  stock: 999, min_stock: 0,  barcode: '',              unit: 'Pièce',  brand: '',         brand_id: null,       tva_rate: 19, sell_by_details: false, detail_capacity: null, detail_unit: null },
  { id: 'prd-12', ref: 'BOI-001', name: 'Eau minérale 1,5 L (pack de 6)',   category: 'Boissons',    buy_price: 240,  selling_price: 380,  stock: 55,  min_stock: 20, barcode: '6130004450015', unit: 'Pack',   brand: '',         brand_id: null,       tva_rate: 9,  sell_by_details: true,  detail_capacity: 6, detail_unit: 'Pièce' },
  { id: 'prd-13', ref: 'BOI-002', name: 'Café expresso',                    category: 'Boissons',    buy_price: 25,   selling_price: 60,   stock: 400, min_stock: 50, barcode: '',              unit: 'Pièce',  brand: '',         brand_id: null,       tva_rate: 9,  sell_by_details: false, detail_capacity: null, detail_unit: null },
  { id: 'prd-14', ref: 'MAG-001', name: 'Bidon vide 20 L',                  category: 'Magasin',     buy_price: 350,  selling_price: 600,  stock: 22,  min_stock: 10, barcode: '6130005560012', unit: 'Pièce',  brand: '',         brand_id: null,       tva_rate: 19, sell_by_details: false, detail_capacity: null, detail_unit: null },
].map((p, i) => ({ ...p, image_url: null, last_selling_price: null, created_at: stamp(-300 + i, 10, 0) }));

// ─── Personnel ────────────────────────────────────────────────────────────────

const pompistePerms  = getDefaultPermissions('pompiste');
const chefPerms      = getDefaultPermissions('chef_brigade');
const gerantPerms    = getDefaultPermissions('gerant');
const magasinPerms   = getDefaultPermissions('magasin');

const pompistes = [
  { id: 'pomp-01', name: 'Sofiane Merabet',   phone: '0661 11 22 33', email: 'pompiste@station-altech.dz', cin: '190334455', address: 'Sétif',       status: 'Actif',   track_id: 'track-01', chef_id: 'chef-01', base_salary: 42_000, has_access: true,  username: 'pompiste', auth_user_id: 'auth-pompiste', hire_date: day(-820) },
  { id: 'pomp-02', name: 'Bilal Ait Kaci',    phone: '0770 44 55 66', email: '',                            cin: '190445566', address: 'Ain Arnat',   status: 'Actif',   track_id: 'track-01', chef_id: 'chef-01', base_salary: 40_000, has_access: false, username: null,       auth_user_id: null,            hire_date: day(-610) },
  { id: 'pomp-03', name: 'Walid Benslimane',  phone: '0555 77 88 99', email: '',                            cin: '190556677', address: 'El Eulma',    status: 'Actif',   track_id: 'track-02', chef_id: 'chef-02', base_salary: 40_000, has_access: false, username: null,       auth_user_id: null,            hire_date: day(-540) },
  { id: 'pomp-04', name: 'Riad Cherfaoui',    phone: '0661 33 44 21', email: '',                            cin: '190667788', address: 'Sétif',       status: 'Actif',   track_id: 'track-02', chef_id: 'chef-02', base_salary: 38_000, has_access: false, username: null,       auth_user_id: null,            hire_date: day(-395) },
  { id: 'pomp-05', name: 'Toufik Guerrouche', phone: '0770 90 12 34', email: '',                            cin: '190778899', address: 'Bougaa',      status: 'Actif',   track_id: 'track-03', chef_id: 'chef-03', base_salary: 38_000, has_access: false, username: null,       auth_user_id: null,            hire_date: day(-280) },
  { id: 'pomp-06', name: 'Hamza Bouzid',      phone: '0555 21 09 87', email: '',                            cin: '190889900', address: 'Sétif',       status: 'Inactif', track_id: 'track-04', chef_id: 'chef-03', base_salary: 36_000, has_access: false, username: null,       auth_user_id: null,            hire_date: day(-150) },
].map((p, i) => ({ ...p, photo_url: null, permissions: p.has_access ? pompistePerms : {}, created_at: stamp(-820 + i * 40, 8, 0) }));

const brigadeChefs = [
  { id: 'chef-01', name: 'Karim Haddad',     phone: '0661 55 00 11', email: 'chef@station-altech.dz', cin: '190001122', address: 'Sétif',    status: 'En service', base_salary: 62_000, has_access: true,  username: 'chef', auth_user_id: 'auth-chef', hire_date: day(-1200) },
  { id: 'chef-02', name: 'Nabil Ferhat',     phone: '0770 66 77 88', email: '',                        cin: '190002233', address: 'El Eulma', status: 'Actif',      base_salary: 60_000, has_access: false, username: null,   auth_user_id: null,        hire_date: day(-900) },
  { id: 'chef-03', name: 'Djamel Bensalem',  phone: '0555 12 34 56', email: '',                        cin: '190003344', address: 'Sétif',    status: 'Congé',      base_salary: 58_000, has_access: false, username: null,   auth_user_id: null,        hire_date: day(-700) },
].map((c, i) => ({ ...c, photo_url: null, permissions: c.has_access ? chefPerms : {}, created_at: stamp(-1200 + i * 150, 8, 0) }));

const chefPompisteAssignments = [
  { chef_id: 'chef-01', pompiste_id: 'pomp-01' },
  { chef_id: 'chef-01', pompiste_id: 'pomp-02' },
  { chef_id: 'chef-02', pompiste_id: 'pomp-03' },
  { chef_id: 'chef-02', pompiste_id: 'pomp-04' },
  { chef_id: 'chef-03', pompiste_id: 'pomp-05' },
  { chef_id: 'chef-03', pompiste_id: 'pomp-06' },
];

const gerants = [
  { id: 'ger-01', name: 'Nadia Cherif',   phone: '0661 78 90 12', email: 'gerant@station-altech.dz', cin: '190010101', address: 'Sétif', status: 'Actif', base_salary: 85_000, has_access: true,  username: 'gerant', auth_user_id: 'auth-gerant', hire_date: day(-1500) },
  { id: 'ger-02', name: 'Samir Lounis',   phone: '0770 34 56 78', email: '',                          cin: '190020202', address: 'Sétif', status: 'Actif', base_salary: 78_000, has_access: false, username: null,     auth_user_id: null,          hire_date: day(-500) },
].map((g, i) => ({ ...g, photo_url: null, permissions: g.has_access ? gerantPerms : {}, created_at: stamp(-1500 + i * 300, 8, 0) }));

const magasinWorkers = [
  { id: 'mag-01', name: 'Amina Ziani',    phone: '0661 20 30 40', email: 'magasin@station-altech.dz', cin: '190030303', address: 'Sétif',    status: 'Actif',   base_salary: 45_000, has_access: true,  username: 'magasin', auth_user_id: 'auth-magasin', hire_date: day(-640) },
  { id: 'mag-02', name: 'Lynda Mokrani',  phone: '0770 50 60 70', email: '',                           cin: '190040404', address: 'Ain Arnat',status: 'Actif',   base_salary: 42_000, has_access: false, username: null,      auth_user_id: null,           hire_date: day(-320) },
  { id: 'mag-03', name: 'Yacine Tahar',   phone: '0555 80 90 10', email: '',                           cin: '190050505', address: 'Sétif',    status: 'Inactif', base_salary: 40_000, has_access: false, username: null,      auth_user_id: null,           hire_date: day(-200) },
].map((m, i) => ({ ...m, photo_url: null, permissions: m.has_access ? magasinPerms : {}, created_at: stamp(-640 + i * 150, 8, 0) }));

// ─── Paie : acomptes, absences, bulletins ─────────────────────────────────────

const workerAcomptes = [
  { id: 'acp-01', worker_type: 'pompiste',     worker_id: 'pomp-01', date: day(-12), amount: 8_000,  description: 'Acompte mi-mois',   is_paid: false, month_paid: null },
  { id: 'acp-02', worker_type: 'pompiste',     worker_id: 'pomp-02', date: day(-10), amount: 5_000,  description: 'Avance urgence',    is_paid: false, month_paid: null },
  { id: 'acp-03', worker_type: 'pompiste',     worker_id: 'pomp-03', date: day(-40), amount: 6_000,  description: 'Acompte',           is_paid: true,  month_paid: month(-1) },
  { id: 'acp-04', worker_type: 'chef_brigade', worker_id: 'chef-01', date: day(-9),  amount: 12_000, description: 'Acompte',           is_paid: false, month_paid: null },
  { id: 'acp-05', worker_type: 'gerant',       worker_id: 'ger-01',  date: day(-15), amount: 15_000, description: 'Acompte',           is_paid: false, month_paid: null },
  { id: 'acp-06', worker_type: 'magasin',      worker_id: 'mag-01',  date: day(-7),  amount: 7_000,  description: 'Acompte',           is_paid: false, month_paid: null },
];

const workerAbsences = [
  { id: 'abs-01', worker_type: 'pompiste',     worker_id: 'pomp-04', date: day(-5),  cost: 1_300, description: 'Absence non justifiée', is_paid: false, month_paid: null },
  { id: 'abs-02', worker_type: 'pompiste',     worker_id: 'pomp-06', date: day(-18), cost: 1_200, description: 'Absence maladie non couverte', is_paid: true, month_paid: month(-1) },
  { id: 'abs-03', worker_type: 'chef_brigade', worker_id: 'chef-03', date: day(-3),  cost: 2_000, description: 'Congé non payé',        is_paid: false, month_paid: null },
];

const workerPaymentRecords = [
  ...['pomp-01', 'pomp-02', 'pomp-03', 'pomp-04', 'pomp-05'].map((id, i) => ({
    id: `pay-p${i + 1}`, worker_type: 'pompiste', worker_id: id, month: month(-1),
    base_salary: [42_000, 40_000, 40_000, 38_000, 38_000][i],
    total_acomptes: [0, 0, 6_000, 0, 0][i], total_absences: [0, 0, 0, 0, 0][i],
    bonus_decalage: [1_200, 0, 0, 0, 450][i], retenue_decalage: [0, 800, 0, 1_500, 0][i],
    net_salary: [43_200, 39_200, 34_000, 36_500, 38_450][i],
    payment_date: day(-26), payment_mode: 'ESPECES', cheque_number: null, notes: 'Salaire mensuel', is_paid: true,
  })),
  { id: 'pay-c1', worker_type: 'chef_brigade', worker_id: 'chef-01', month: month(-1), base_salary: 62_000, total_acomptes: 0, total_absences: 0, bonus_decalage: 0, retenue_decalage: 0, net_salary: 62_000, payment_date: day(-26), payment_mode: 'VIREMENT', cheque_number: null, notes: '', is_paid: true },
  { id: 'pay-c2', worker_type: 'chef_brigade', worker_id: 'chef-02', month: month(-1), base_salary: 60_000, total_acomptes: 0, total_absences: 0, bonus_decalage: 0, retenue_decalage: 0, net_salary: 60_000, payment_date: day(-26), payment_mode: 'VIREMENT', cheque_number: null, notes: '', is_paid: true },
  { id: 'pay-g1', worker_type: 'gerant',       worker_id: 'ger-01',  month: month(-1), base_salary: 85_000, total_acomptes: 0, total_absences: 0, bonus_decalage: 0, retenue_decalage: 0, net_salary: 85_000, payment_date: day(-26), payment_mode: 'VIREMENT', cheque_number: null, notes: '', is_paid: true },
  { id: 'pay-m1', worker_type: 'magasin',      worker_id: 'mag-01',  month: month(-1), base_salary: 45_000, total_acomptes: 0, total_absences: 0, bonus_decalage: 0, retenue_decalage: 0, net_salary: 45_000, payment_date: day(-26), payment_mode: 'ESPECES', cheque_number: null, notes: '', is_paid: true },
].map(r => ({ ...r, created_at: stamp(-26, 16, 0) }));

// ─── Brigades ─────────────────────────────────────────────────────────────────

/** Niveaux de cuve et index de pistolets d'une brigade — la dernière brigade
 *  créée sert de référence pour l'affichage (voir `src/lib/levels.ts`). */
function tankLevels(offsets: Record<string, number>) {
  const out: Record<string, { degrees: number; liters: number }> = {};
  for (const t of tanks) {
    const liters = Math.max(0, t.current + (offsets[t.id] ?? 0));
    const ratio  = t.capacity > 0 ? liters / t.capacity : 0;
    const degrees = t.type === 'GPL'
      ? Math.round(ratio * 1000) / 10
      : Math.round(t.degrees * (t.current > 0 ? liters / t.current : 1));
    out[t.id] = { liters, degrees };
  }
  return out;
}

function nozzleIndices(offset: number) {
  const out: Record<string, number> = {};
  for (const n of pumpNozzles) out[n.id] = n.last_index - offset;
  return out;
}

function pumpIndices(offset: number) {
  const out: Record<string, number> = {};
  for (const p of pumps) out[p.id] = p.last_index - offset;
  return out;
}

interface BrigadeSeed {
  id: string; dayOffset: number; shift: string; chefId: string;
  pompisteIds: string[]; startHour: number; endHour: number;
  status: string; isActive: boolean;
  levelOffsetStart: number; levelOffsetEnd: number;
  nozzleStart: number; nozzleEnd: number;
}

const brigadeSeeds: BrigadeSeed[] = [
  { id: 'brg-01', dayOffset: -3, shift: 'Matin', chefId: 'chef-01', pompisteIds: ['pomp-01', 'pomp-02'], startHour: 6,  endHour: 14, status: 'Clôturée', isActive: false, levelOffsetStart: 9800, levelOffsetEnd: 7300, nozzleStart: 4200, nozzleEnd: 3400 },
  { id: 'brg-02', dayOffset: -3, shift: 'Soir',  chefId: 'chef-02', pompisteIds: ['pomp-03', 'pomp-04'], startHour: 14, endHour: 22, status: 'Clôturée', isActive: false, levelOffsetStart: 7300, levelOffsetEnd: 5100, nozzleStart: 3400, nozzleEnd: 2650 },
  { id: 'brg-03', dayOffset: -2, shift: 'Matin', chefId: 'chef-02', pompisteIds: ['pomp-03', 'pomp-05'], startHour: 6,  endHour: 14, status: 'Clôturée', isActive: false, levelOffsetStart: 5100, levelOffsetEnd: 3300, nozzleStart: 2650, nozzleEnd: 1980 },
  { id: 'brg-04', dayOffset: -2, shift: 'Soir',  chefId: 'chef-03', pompisteIds: ['pomp-04', 'pomp-05'], startHour: 14, endHour: 22, status: 'Clôturée', isActive: false, levelOffsetStart: 3300, levelOffsetEnd: 1900, nozzleStart: 1980, nozzleEnd: 1240 },
  { id: 'brg-05', dayOffset: -1, shift: 'Matin', chefId: 'chef-01', pompisteIds: ['pomp-01', 'pomp-02'], startHour: 6,  endHour: 14, status: 'Clôturée', isActive: false, levelOffsetStart: 1900, levelOffsetEnd: 0,    nozzleStart: 1240, nozzleEnd: 0 },
  { id: 'brg-06', dayOffset: 0,  shift: 'Matin', chefId: 'chef-01', pompisteIds: ['pomp-01', 'pomp-02'], startHour: 6,  endHour: 14, status: 'Ouverte',  isActive: true,  levelOffsetStart: 0,    levelOffsetEnd: 0,    nozzleStart: 0,    nozzleEnd: 0 },
];

const brigadeTrackByPompiste: Record<string, string> = {
  'pomp-01': 'track-01', 'pomp-02': 'track-01',
  'pomp-03': 'track-02', 'pomp-04': 'track-02',
  'pomp-05': 'track-03', 'pomp-06': 'track-04',
};

const rndBrigade = makeRandom(20260729);

const brigades = brigadeSeeds.map((s) => {
  const closed = s.status === 'Clôturée';
  // Les brigades passées avaient plus de carburant en cuve : le niveau décroît
  // shift après shift jusqu'à la valeur courante (celle de la brigade en cours).
  const offs = (v: number) => Object.fromEntries(tanks.map(t => [t.id, v * (t.capacity / 40000)]));

  const pompisteData: Record<string, any> = {};
  for (const pid of s.pompisteIds) {
    if (!closed) continue;
    const liters = between(rndBrigade, 900, 2400, 2);
    const price  = FUEL_PRICES.GASOIL;
    const theoretical = Math.round(liters * price * 100) / 100;
    const bons    = Math.round(theoretical * between(rndBrigade, 0.03, 0.12, 3) * 100) / 100;
    const cheques = Math.round(theoretical * between(rndBrigade, 0.02, 0.08, 3) * 100) / 100;
    // Écart de caisse : quelques centaines de dinars en plus ou en moins, comme
    // en exploitation réelle — c'est lui qui alimente bonus / retenues.
    const ecart   = Math.round(between(rndBrigade, -1800, 1400, 2) * 100) / 100;
    const cash    = Math.round((theoretical - bons - cheques + ecart) * 100) / 100;
    const totalCollected = Math.round((cash + bons + cheques) * 100) / 100;
    pompisteData[pid] = {
      litersSold: liters,
      theoretical,
      collected: { cash, bons, cheques },
      totalCollected,
      decalage: Math.round((totalCollected - theoretical) * 100) / 100,
      pricePerLiter: price,
    };
  }

  return {
    id: s.id,
    // La DERNIÈRE brigade créée sert de référence aux niveaux de cuves et aux
    // index de pistolets affichés partout dans l'app (voir src/lib/levels.ts).
    created_at: stamp(s.dayOffset, closed ? s.endHour : s.startHour, 5),
    date: day(s.dayOffset),
    shift: s.shift,
    chef_id: s.chefId,
    status: s.status,
    start_timestamp: stamp(s.dayOffset, s.startHour, 0),
    end_timestamp: closed ? stamp(s.dayOffset, s.endHour, 0) : null,
    start_time: `${String(s.startHour).padStart(2, '0')}:00`,
    end_time: closed ? `${String(s.endHour).padStart(2, '0')}:00` : null,
    start_datetime: stamp(s.dayOffset, s.startHour, 0),
    end_datetime: closed ? stamp(s.dayOffset, s.endHour, 0) : null,
    is_active: s.isActive,
    notes: closed ? '' : 'Brigade en cours — relevés de fin non saisis.',
    printed_at: closed ? stamp(s.dayOffset, s.endHour, 30) : null,
    start_indices: pumpIndices(s.nozzleStart),
    end_indices: closed ? pumpIndices(s.nozzleEnd) : {},
    start_tank_levels: tankLevels(offs(s.levelOffsetStart)),
    end_tank_levels: closed ? tankLevels(offs(s.levelOffsetEnd)) : {},
    pompiste_data: pompisteData,
    pompiste_assignments: s.pompisteIds.map(pid => ({
      pompisteId: pid,
      trackId: brigadeTrackByPompiste[pid],
      present: true,
      chefActingAsPompiste: false,
    })),
    start_nozzle_indices: nozzleIndices(s.nozzleStart),
    end_nozzle_indices: closed ? nozzleIndices(s.nozzleEnd) : {},
    active_nozzle_ids: pumpNozzles.filter(n => n.status === 'Actif').map(n => n.id),
    can_reactivate: false,
  };
});

const brigadePompisteAssignments = brigadeSeeds.flatMap(s =>
  s.pompisteIds.map(pid => ({ brigade_id: s.id, pompiste_id: pid })),
);

// ─── Comptabilité de brigade ──────────────────────────────────────────────────

const brigadeAccounting = brigadeSeeds
  .filter(s => s.status === 'Clôturée')
  .map((s, i) => {
    const brigade = brigades.find(b => b.id === s.id)!;
    const data = Object.values(brigade.pompiste_data) as any[];
    const totalDue      = Math.round(data.reduce((sum, d) => sum + d.theoretical, 0) * 100) / 100;
    const cashReceived  = Math.round(data.reduce((sum, d) => sum + d.collected.cash, 0) * 100) / 100;
    const totalCollected = Math.round(data.reduce((sum, d) => sum + d.totalCollected, 0) * 100) / 100;
    // Reste = écart global de la brigade (positif = manquant à justifier).
    const rest = Math.round((totalDue - totalCollected) * 100) / 100;
    const decalageSummary: Record<string, any> = {};
    for (const [pid, d] of Object.entries(brigade.pompiste_data) as [string, any][]) {
      decalageSummary[pid] = { liters: Math.round((d.decalage / d.pricePerLiter) * 100) / 100, money: d.decalage };
    }
    return {
      id: `acc-0${i + 1}`,
      brigade_id: s.id,
      total_due: totalDue,
      cash_received: cashReceived,
      rest,
      tank_summary: tanks.map(t => ({
        tankId: t.id, tankName: t.name,
        start: brigade.start_tank_levels[t.id]?.liters ?? 0,
        end: brigade.end_tank_levels[t.id]?.liters ?? 0,
        sold: Math.max(0, (brigade.start_tank_levels[t.id]?.liters ?? 0) - (brigade.end_tank_levels[t.id]?.liters ?? 0)),
      })),
      nozzle_summary: pumpNozzles.filter(n => n.status === 'Actif').map(n => ({
        nozzleId: n.id, nozzleName: n.name,
        start: brigade.start_nozzle_indices[n.id] ?? 0,
        end: brigade.end_nozzle_indices[n.id] ?? 0,
        liters: Math.max(0, (brigade.end_nozzle_indices[n.id] ?? 0) - (brigade.start_nozzle_indices[n.id] ?? 0)),
      })),
      decalage_summary: decalageSummary,
      pompiste_summary: brigade.pompiste_data,
      cuve_verifications: Object.fromEntries(tanks.map(t => [t.id, { verified: true, corrected: false }])),
      nozzle_verifications: Object.fromEntries(pumpNozzles.map(n => [n.id, { verified: true, corrected: false }])),
      rest_assigned_worker_type: rest > 0 ? 'pompiste' : null,
      rest_assigned_worker_id: rest > 0 ? s.pompisteIds[0] : null,
      rest_assigned_amount: rest > 0 ? rest : 0,
      status: 'completed',
      created_by: s.chefId,
      created_at: stamp(s.dayOffset, s.endHour, 20),
    };
  });

const brigadeAccountingJustifications = [
  { id: 'just-01', accounting_id: 'acc-01', client_id: 'cli-01', amount: 42_800, client_type: 'ENTREPRISE', payment_mode: 'CREDIT', notes: 'Bons ETB Sahraoui', justification_type: 'CLIENT', client_name: null, fuel_type: 'GASOIL', liters: 1475.4, price_per_liter: FUEL_PRICES.GASOIL, track_id: 'track-01', pompiste_id: 'pomp-01' },
  { id: 'just-02', accounting_id: 'acc-02', client_id: null,     amount: 18_600, client_type: null,         payment_mode: 'TPE',    notes: 'Paiement carte',   justification_type: 'TPE',    client_name: 'Client TPE', fuel_type: 'SUPER',  liters: 407.7,  price_per_liter: FUEL_PRICES.SUPER,  track_id: 'track-02', pompiste_id: 'pomp-03' },
  { id: 'just-03', accounting_id: 'acc-03', client_id: null,     amount: 9_400,  client_type: null,         payment_mode: 'TAG',    notes: 'Badge TAG',        justification_type: 'TAG',    client_name: 'Flotte Sonelgaz', fuel_type: 'GASOIL', liters: 324.0, price_per_liter: FUEL_PRICES.GASOIL, track_id: 'track-02', pompiste_id: 'pomp-05' },
  { id: 'just-04', accounting_id: 'acc-04', client_id: 'cli-02', amount: 27_150, client_type: 'ENTREPRISE', payment_mode: 'CREDIT', notes: 'Bons Boukhalfa',   justification_type: 'CLIENT', client_name: null, fuel_type: 'GASOIL', liters: 936.0,  price_per_liter: FUEL_PRICES.GASOIL, track_id: 'track-02', pompiste_id: 'pomp-04' },
];

const tpeTransactions = brigadeAccountingJustifications
  .filter(j => j.justification_type === 'TPE' || j.justification_type === 'TAG')
  .map((j, i) => ({
    id: `tpe-0${i + 1}`,
    brigade_id: brigadeAccounting.find(a => a.id === j.accounting_id)!.brigade_id,
    accounting_id: j.accounting_id,
    date: day(-2 - i),
    mode: j.justification_type,
    client_name: j.client_name,
    client_id: j.client_id,
    fuel_type: j.fuel_type,
    liters: j.liters,
    price_per_liter: j.price_per_liter,
    amount: j.amount,
    track_id: j.track_id,
    track_name: tracks.find(t => t.id === j.track_id)?.name ?? '',
    pompiste_id: j.pompiste_id,
    pompiste_name: pompistes.find(p => p.id === j.pompiste_id)?.name ?? '',
    notes: j.notes,
    created_at: stamp(-2 - i, 20, 0),
  }));

const pompisteDecalageHistory = brigadeAccounting.flatMap(a =>
  Object.entries(a.decalage_summary as Record<string, any>)
    .filter(([, d]) => Math.abs(d.money) > 0.01)
    .map(([pompisteId, d], i) => ({
      id: `dec-${a.id}-${i}`,
      pompiste_id: pompisteId,
      brigade_id: a.brigade_id,
      date: brigades.find(b => b.id === a.brigade_id)!.date,
      amount: Math.abs(d.money),
      type: d.money < 0 ? 'BONUS' : 'RETENUE',
      created_at: a.created_at,
    })),
);

const brigadeDecalageAlerts = [
  {
    id: 'alert-01', brigade_id: 'brg-04', brigade_date: day(-2),
    start_datetime: stamp(-2, 14, 0), end_datetime: stamp(-2, 22, 0),
    chef_id: 'chef-03', chef_name: 'Djamel Bensalem',
    alert_type: 'VENTE_DIRECTE', tank_id: 'tank-03', tank_name: 'Cuve 3 — Gasoil B',
    pompiste_id: 'pomp-04', pompiste_name: 'Riad Cherfaoui',
    decalage_liters: -78.4, decalage_amount: -2274.4,
    workers_info: [
      { id: 'chef-03', name: 'Djamel Bensalem', role: 'chef_brigade' },
      { id: 'pomp-04', name: 'Riad Cherfaoui',  role: 'pompiste' },
    ],
    is_dismissed: false, created_at: stamp(-2, 22, 10),
  },
  {
    id: 'alert-02', brigade_id: 'brg-02', brigade_date: day(-3),
    start_datetime: stamp(-3, 14, 0), end_datetime: stamp(-3, 22, 0),
    chef_id: 'chef-02', chef_name: 'Nabil Ferhat',
    alert_type: 'RETOUR_CUVE', tank_id: 'tank-01', tank_name: 'Cuve 1 — Essence Super',
    pompiste_id: 'pomp-03', pompiste_name: 'Walid Benslimane',
    decalage_liters: 41.2, decalage_amount: 1879.5,
    workers_info: [
      { id: 'chef-02', name: 'Nabil Ferhat',     role: 'chef_brigade' },
      { id: 'pomp-03', name: 'Walid Benslimane', role: 'pompiste' },
    ],
    is_dismissed: false, created_at: stamp(-3, 22, 15),
  },
];

// ─── Ventes carburant ─────────────────────────────────────────────────────────

const rndFuel = makeRandom(870231);

// Réparties sur les 4 derniers jours, pour coller aux brigades enregistrées.
const fuelSales = Array.from({ length: 144 }, (_, i) => {
  const dayOffset = -(i % 4);
  const pump = pick(rndFuel, pumps.filter(p => p.status === 'Actif'));
  const price = FUEL_PRICES[pump.type as keyof typeof FUEL_PRICES];
  const liters = between(rndFuel, 15, 150, 2);
  const total = Math.round(liters * price * 100) / 100;
  const mode = pick(rndFuel, ['ESPECES', 'ESPECES', 'ESPECES', 'BON', 'CREDIT', 'CHEQUE'] as const);
  const brigade = brigades.find(b => b.date === day(dayOffset)) ?? brigades[brigades.length - 1];
  const pompisteId = brigade.pompiste_assignments[0]?.pompisteId ?? 'pomp-01';
  return {
    id: `fs-${String(i + 1).padStart(3, '0')}`,
    date: day(dayOffset),
    pump_id: pump.id,
    liters,
    price_per_liter: price,
    total,
    payment_mode: mode,
    client_id: mode === 'CREDIT' ? pick(rndFuel, ['cli-01', 'cli-02', 'cli-05']) : null,
    bon_number: mode === 'BON' ? `BON-${4200 + i}` : null,
    bon_photo_url: null,
    pompiste_id: pompisteId,
    brigade_id: brigade.id,
    created_at: stamp(dayOffset, 7 + (i % 12), (i * 7) % 60),
  };
});

// ─── Ventes magasin ───────────────────────────────────────────────────────────

const rndShop = makeRandom(551903);

const shopSales: any[] = [];
const shopSaleItems: any[] = [];

/* Panier réaliste : les consommables partent bien plus souvent que les pneus,
 * sinon le chiffre d'affaires boutique dépasserait celui des pompes. */
const shopPool = products.flatMap(p => {
  if (p.stock <= 0) return [];
  const weight = p.selling_price >= 10_000 ? 1 : p.selling_price >= 2_000 ? 2 : 6;
  return Array.from({ length: weight }, () => p);
});

for (let i = 0; i < 48; i++) {
  const dayOffset = -Math.floor(i / 8);
  const saleId = `ss-${String(i + 1).padStart(3, '0')}`;
  const nbItems = 1 + Math.floor(rndShop() * 3);
  let subtotal = 0;
  let tvaAmount = 0;

  for (let k = 0; k < nbItems; k++) {
    const product = pick(rndShop, shopPool);
    const qty = product.selling_price >= 10_000 ? 1 : 1 + Math.floor(rndShop() * 3);
    const line = product.selling_price * qty;
    subtotal += line;
    tvaAmount += Math.round(line * (product.tva_rate / 100) * 100) / 100;
    shopSaleItems.push({
      id: `ssi-${saleId}-${k}`,
      sale_id: saleId,
      product_id: product.id,
      product_name: product.name,
      quantity: qty,
      price: product.selling_price,
      tva: product.tva_rate,
    });
  }

  const total = Math.round((subtotal + tvaAmount) * 100) / 100;
  const isDebt = rndShop() < 0.18;
  const amountPaid = isDebt ? Math.round(total * 0.4 * 100) / 100 : total;

  shopSales.push({
    id: saleId,
    date: day(dayOffset),
    client_id: isDebt ? pick(rndShop, ['cli-01', 'cli-02', 'cli-05']) : null,
    seller_id: pick(rndShop, ['mag-01', 'mag-02']),
    subtotal: Math.round(subtotal * 100) / 100,
    tva_amount: Math.round(tvaAmount * 100) / 100,
    total,
    payment_mode: isDebt ? 'CREDIT' : pick(rndShop, ['ESPECES', 'ESPECES', 'CHEQUE'] as const),
    cheque_number: null,
    bon_number: null,
    bon_photo_url: null,
    amount_paid: amountPaid,
    rest: Math.round((total - amountPaid) * 100) / 100,
    status: isDebt ? 'Dette' : 'Payé',
    notes: '',
    printed_at: null,
    invoice_image_url: null,
    created_at: stamp(dayOffset, 9 + (i % 10), (i * 11) % 60),
  });
}

// ─── Achats carburant : bons de livraison, factures, paiements ────────────────

const deliveryNotes = [
  { id: 'dn-01', dayOffset: -28, supplier_id: 'sup-01', tank_id: 'tank-02', liters: 20000, price: FUEL_BUY_PRICES.GASOIL, status: 'Reçu',       bl: 'BL-2024-0871', driver: 'drv-01', imm: '19-14582-119' },
  { id: 'dn-02', dayOffset: -21, supplier_id: 'sup-01', tank_id: 'tank-01', liters: 15000, price: FUEL_BUY_PRICES.SUPER,  status: 'Reçu',       bl: 'BL-2024-0902', driver: 'drv-02', imm: '19-20114-119' },
  { id: 'dn-03', dayOffset: -14, supplier_id: 'sup-01', tank_id: 'tank-03', liters: 18000, price: FUEL_BUY_PRICES.GASOIL, status: 'Reçu',       bl: 'BL-2024-0948', driver: 'drv-01', imm: '19-14582-119' },
  { id: 'dn-04', dayOffset: -8,  supplier_id: 'sup-01', tank_id: 'tank-04', liters: 10000, price: FUEL_BUY_PRICES.GPL,    status: 'Reçu',       bl: 'BL-2024-0995', driver: 'drv-03', imm: '19-33871-119' },
  { id: 'dn-05', dayOffset: -5,  supplier_id: 'sup-01', tank_id: 'tank-02', liters: 22000, price: FUEL_BUY_PRICES.GASOIL, status: 'Reçu',       bl: 'BL-2024-1031', driver: 'drv-02', imm: '19-20114-119' },
  { id: 'dn-06', dayOffset: -1,  supplier_id: 'sup-01', tank_id: 'tank-03', liters: 20000, price: FUEL_BUY_PRICES.GASOIL, status: 'En attente', bl: 'BL-2024-1077', driver: 'drv-01', imm: '19-14582-119' },
].map(d => ({
  id: d.id,
  created_at: stamp(d.dayOffset, 10, 0),
  date: day(d.dayOffset),
  supplier_id: d.supplier_id,
  tank_id: d.tank_id,
  liters: d.liters,
  price_per_liter: d.price,
  status: d.status,
  total: Math.round(d.liters * d.price * 100) / 100,
  expiry_date: day(d.dayOffset + 30),
  bl_number: d.bl,
  bl_date: day(d.dayOffset),
  creation_date: day(d.dayOffset),
  immatriculation: d.imm,
  driver_id: d.driver,
}));

const deliveryNoteItems = deliveryNotes.map(d => ({
  id: `dni-${d.id}`,
  delivery_note_id: d.id,
  tank_id: d.tank_id,
  liters: d.liters,
  price_per_liter: d.price_per_liter,
  total: d.total,
}));

const deliveryNotePayments = [
  { id: 'dnp-01', delivery_note_id: 'dn-01', date: day(-26), amount: 528_000, mode: 'VIREMENT', receipt_number: 'VIR-4471', receipt_photo_url: null },
  { id: 'dnp-02', delivery_note_id: 'dn-02', date: day(-19), amount: 627_000, mode: 'VIREMENT', receipt_number: 'VIR-4488', receipt_photo_url: null },
  { id: 'dnp-03', delivery_note_id: 'dn-03', date: day(-11), amount: 300_000, mode: 'CHEQUE',   receipt_number: 'CHQ-88214', receipt_photo_url: null },
];

const deliveryNotePhotos: any[] = [];

const fuelInvoices = [
  { id: 'finv-01', invoice_number: 'FC-2024-0412', invoice_date: day(-20), creation_date: day(-20), reception_date: day(-19), tva_active: true, tva_rate: 19, subtotal: 1_155_000, tva_amount: 219_450, total: 1_374_450, amount_paid: 1_374_450, rest: 0,       status: 'Payé',     appointment_date: null,   appointment_amount: null, appointment_notes: null, invoice_image_url: null, notes: 'Facture BL 0871 + 0902' },
  { id: 'finv-02', invoice_number: 'FC-2024-0451', invoice_date: day(-12), creation_date: day(-12), reception_date: day(-11), tva_active: true, tva_rate: 19, subtotal: 475_200,   tva_amount: 90_288,  total: 565_488,   amount_paid: 300_000,   rest: 265_488, status: 'Partiel',  appointment_date: day(6), appointment_amount: 265_488, appointment_notes: 'Solde à régler', invoice_image_url: null, notes: 'Facture BL 0948' },
  { id: 'finv-03', invoice_number: 'FC-2024-0488', invoice_date: day(-4),  creation_date: day(-4),  reception_date: null,     tva_active: true, tva_rate: 19, subtotal: 656_800,   tva_amount: 124_792, total: 781_592,   amount_paid: 0,         rest: 781_592, status: 'Non Payé', appointment_date: day(11), appointment_amount: 781_592, appointment_notes: '', invoice_image_url: null, notes: 'Facture BL 0995 + 1031' },
].map((f, i) => ({ ...f, created_at: stamp(-20 + i * 8, 11, 0) }));

const fuelInvoiceBls = [
  { id: 'fib-01', invoice_id: 'finv-01', delivery_note_id: 'dn-01' },
  { id: 'fib-02', invoice_id: 'finv-01', delivery_note_id: 'dn-02' },
  { id: 'fib-03', invoice_id: 'finv-02', delivery_note_id: 'dn-03' },
  { id: 'fib-04', invoice_id: 'finv-03', delivery_note_id: 'dn-04' },
  { id: 'fib-05', invoice_id: 'finv-03', delivery_note_id: 'dn-05' },
];

const fuelReceipts = [
  { id: 'frec-01', receipt_number: 'REG-2024-0155', receipt_date: day(-18), creation_date: day(-18), total_invoiced: 1_374_450, amount_paid: 1_374_450, rest: 0,       is_debt_payment: false, receipt_image_url: null, notes: 'Virement BEA' },
  { id: 'frec-02', receipt_number: 'REG-2024-0171', receipt_date: day(-10), creation_date: day(-10), total_invoiced: 565_488,   amount_paid: 300_000,   rest: 265_488, is_debt_payment: false, receipt_image_url: null, notes: 'Chèque n° 88214' },
].map((r, i) => ({ ...r, created_at: stamp(-18 + i * 8, 12, 0) }));

const fuelReceiptInvoices = [
  { id: 'fri-01', receipt_id: 'frec-01', invoice_id: 'finv-01' },
  { id: 'fri-02', receipt_id: 'frec-02', invoice_id: 'finv-02' },
];

// ─── Achats magasin ───────────────────────────────────────────────────────────

const purchaseSeeds = [
  { id: 'pur-01', dayOffset: -30, supplier_id: 'sup-02', invoice: 'F-LUB-1042', type: 'RECEPTION', status: 'Payé',    mode: 'VIREMENT', items: [['prd-01', 40, 2350], ['prd-02', 20, 3900]] },
  { id: 'pur-02', dayOffset: -22, supplier_id: 'sup-03', invoice: 'F-DS-2210',  type: 'RECEPTION', status: 'Payé',    mode: 'ESPECES',  items: [['prd-12', 60, 240], ['prd-13', 500, 25]] },
  { id: 'pur-03', dayOffset: -16, supplier_id: 'sup-04', invoice: 'F-PZ-0331',  type: 'RECEPTION', status: 'Partiel', mode: 'CHEQUE',   items: [['prd-09', 12, 9800], ['prd-10', 6, 11200]] },
  { id: 'pur-04', dayOffset: -9,  supplier_id: 'sup-02', invoice: 'F-LUB-1088', type: 'RECEPTION', status: 'À payer', mode: 'CREDIT',   items: [['prd-03', 15, 1700], ['prd-04', 30, 900]] },
  { id: 'pur-05', dayOffset: -2,  supplier_id: 'sup-03', invoice: '',           type: 'COMMANDE',  status: 'En attente livraison', mode: 'CREDIT', items: [['prd-05', 50, 780], ['prd-06', 40, 1100], ['prd-07', 30, 420]] },
];

const purchases = purchaseSeeds.map(p => {
  const total = p.items.reduce((s, [, qty, price]) => s + (qty as number) * (price as number), 0);
  const paid = p.status === 'Payé' ? total : p.status === 'Partiel' ? Math.round(total * 0.6) : 0;
  return {
    id: p.id,
    created_at: stamp(p.dayOffset, 13, 0),
    date: day(p.dayOffset),
    supplier_id: p.supplier_id,
    invoice_number: p.invoice || null,
    due_date: day(p.dayOffset + 30),
    driver_id: null,
    total,
    amount_paid: paid,
    rest: total - paid,
    status: p.status,
    payment_mode: p.mode,
    cheque_number: p.mode === 'CHEQUE' ? '4412876' : null,
    linked_delivery_note_id: null,
    notes: '',
    type: p.type,
    tva_rate: 19,
    tva_active: true,
    tank_id: null,
    receipt_photo_url: null,
  };
});

const purchaseItems = purchaseSeeds.flatMap(p =>
  p.items.map(([productId, qty, buyPrice], k) => {
    const product = products.find(pr => pr.id === productId)!;
    return {
      id: `pi-${p.id}-${k}`,
      purchase_id: p.id,
      product_id: productId,
      product_name: product.name,
      quantity: qty,
      buy_price: buyPrice,
      selling_price: product.selling_price,
      min_stock: product.min_stock,
      unit: product.unit,
      total: (qty as number) * (buyPrice as number),
      tank_id: null,
      tva_active: true,
      tva_rate: product.tva_rate,
    };
  }),
);

const purchasePayments = [
  { id: 'pp-01', purchase_id: 'pur-01', date: day(-28), amount: 172_000, mode: 'VIREMENT', cheque_number: null,      notes: 'Solde' },
  { id: 'pp-02', purchase_id: 'pur-02', date: day(-22), amount: 26_900,  mode: 'ESPECES',  cheque_number: null,      notes: '' },
  { id: 'pp-03', purchase_id: 'pur-03', date: day(-14), amount: 111_360, mode: 'CHEQUE',   cheque_number: '4412876', notes: 'Acompte 60 %' },
];

// ─── Dépenses ─────────────────────────────────────────────────────────────────

const rndExp = makeRandom(330771);

const expenseSeeds: [string, string, number, number][] = [
  ['Salaires',    'Salaires du mois — personnel piste',        -26, 386_000],
  ['Électricité', 'Facture Sonelgaz — bimestre',               -20, 84_500],
  ['Eau',         'Facture ADE',                                -20, 12_300],
  ['Entretien',   'Révision pompe P3 — remplacement pistolet',  -17, 28_000],
  ['Loyer',       'Loyer terrain — mensualité',                 -15, 120_000],
  ['Transport',   'Carburant véhicule de service',              -12, 9_400],
  ['Impôts',      'Acompte IBS trimestriel',                    -10, 145_000],
  ['Entretien',   'Nettoyage cuves — prestataire',               -8, 65_000],
  ['Divers',      'Fournitures de bureau',                       -6, 7_800],
  ['Entretien',   'Réparation compresseur air',                  -4, 18_500],
  ['Divers',      'Frais bancaires',                             -3, 3_200],
  ['Transport',   'Livraison marchandise magasin',               -2, 6_500],
  ['Entretien',   'Maintenance TPE',                             -1, 12_000],
  ['Divers',      'Consommables piste (gants, chiffons)',         0, 4_600],
  ['Transport',   'Déplacement gérante — Sétif',                  0, 3_500],
];

const expenses = expenseSeeds.map(([category, description, dayOffset, amount], i) => ({
  id: `exp-${String(i + 1).padStart(3, '0')}`,
  date: day(dayOffset),
  category,
  amount,
  description,
  payment_mode: pick(rndExp, ['ESPECES', 'ESPECES', 'CHEQUE', 'VIREMENT'] as const),
  cheque_number: null,
  paid_by: pick(rndExp, ['Nadia Cherif', 'Yacine Belkacem']),
  recipient: '',
  status: 'Payé',
  receipt_url: null,
  created_by: 'auth-admin',
  created_at: stamp(dayOffset, 11, 30),
}));

// ─── Inventaires ──────────────────────────────────────────────────────────────

const inventories = [
  {
    id: 'inv-01', name: 'Inventaire carburant — fin de mois', description: 'Contrôle des niveaux de cuves et index pompes',
    date: day(-27), user_name: 'Nadia Cherif', type: 'Carburant', status: 'Validé',
    fuel_gaps: tanks.map(t => ({ tankId: t.id, systemQty: t.current + 400, actualQty: t.current + 320, degrees: t.degrees, gap: -80, value: -80 * FUEL_BUY_PRICES.GASOIL })),
    pump_index_gaps: pumps.slice(0, 4).map(p => ({ pumpId: p.id, systemIndex: p.last_index - 5000, actualIndex: p.last_index - 4998, gap: 2 })),
    product_gaps: [],
    adjustment_reason: 'Écarts dans la tolérance — ajustement validé.',
    adjusted_at: stamp(-27, 18, 0),
    created_at: stamp(-27, 17, 0),
  },
  {
    id: 'inv-02', name: 'Inventaire magasin — hebdomadaire', description: 'Comptage stock boutique',
    date: day(-6), user_name: 'Amina Ziani', type: 'Magasin', status: 'Comparé',
    fuel_gaps: [], pump_index_gaps: [],
    product_gaps: [
      { productId: 'prd-05', systemQty: 64, actualQty: 62, gap: -2, value: -2 * 780 },
      { productId: 'prd-08', systemQty: 124, actualQty: 120, gap: -4, value: -4 * 180 },
      { productId: 'prd-13', systemQty: 396, actualQty: 400, gap: 4, value: 4 * 25 },
    ],
    adjustment_reason: null, adjusted_at: null,
    created_at: stamp(-6, 16, 0),
  },
];

// ─── Fiches journalières ──────────────────────────────────────────────────────

const dailyReports = [1, 2, 3, 4, 5].map(n => {
  const off = -n;
  const dayFuelSales = fuelSales.filter(s => s.date === day(off));
  const dayShopSales = shopSales.filter(s => s.date === day(off));
  const dayExpenses  = expenses.filter(e => e.date === day(off));
  const fuelRevenue  = Math.round(dayFuelSales.reduce((s, x) => s + x.total, 0) * 100) / 100;
  const shopRevenue  = Math.round(dayShopSales.reduce((s, x) => s + x.total, 0) * 100) / 100;
  const totalExpenses = Math.round(dayExpenses.reduce((s, x) => s + x.amount, 0) * 100) / 100;
  return {
    id: `dr-0${n}`,
    date: day(off),
    fuel_revenue: fuelRevenue,
    shop_revenue: shopRevenue,
    total_expenses: totalExpenses,
    cash_to_deposit: Math.round((fuelRevenue + shopRevenue - totalExpenses) * 100) / 100,
    tank_variations: tanks.map(t => ({ tankId: t.id, startLiters: t.current + n * 1200, endLiters: t.current + (n - 1) * 1200 })),
    brigade_ids: brigades.filter(b => b.date === day(off)).map(b => b.id),
    created_at: stamp(off, 23, 0),
  };
});

// ─── Modèles de permissions ───────────────────────────────────────────────────

const permissionTemplates = [
  { id: 'tpl-01', name: 'Pompiste — standard',        role: 'pompiste',     permissions: pompistePerms },
  { id: 'tpl-02', name: 'Chef de brigade — standard', role: 'chef_brigade', permissions: chefPerms },
  { id: 'tpl-03', name: 'Gérant — exploitation',      role: 'gerant',       permissions: gerantPerms },
  { id: 'tpl-04', name: 'Magasin — vente',            role: 'magasin',      permissions: magasinPerms },
].map((t, i) => ({ ...t, created_at: stamp(-200 + i, 9, 0), updated_at: stamp(-200 + i, 9, 0) }));

// ─── Profils admin ────────────────────────────────────────────────────────────

const adminProfiles = [
  {
    id: 'auth-admin',
    name: 'Yacine Belkacem',
    username: 'admin',
    email: 'admin@station-altech.dz',
    role: 'admin',
    avatar_url: null,
    status: 'Actif',
    created_at: stamp(-400, 8, 0),
  },
];

// ─── Journal d'activité ───────────────────────────────────────────────────────

const activityLog = [
  { action: 'Connexion',            details: 'Connexion au système',                          offset: 0,  h: 7 },
  { action: 'Brigade ouverte',      details: 'Brigade Matin ouverte par Karim Haddad',        offset: 0,  h: 6 },
  { action: 'Vente magasin',        details: 'Vente n° ss-001 enregistrée',                   offset: 0,  h: 9 },
  { action: 'Dépense ajoutée',      details: 'Consommables piste — 4 600,00 DA',              offset: 0,  h: 11 },
  { action: 'Brigade clôturée',     details: 'Brigade Matin du jour précédent clôturée',      offset: -1, h: 14 },
  { action: 'Comptabilité validée', details: 'Comptabilité brigade brg-05 validée',           offset: -1, h: 14 },
  { action: 'Produit modifié',      details: 'Stock « Filtre à huile Bosch P3274 » ajusté',   offset: -2, h: 16 },
  { action: 'Bon de livraison',     details: 'BL-2024-1031 réceptionné — 22 000 L gasoil',    offset: -5, h: 10 },
  { action: 'Paiement fournisseur', details: 'Chèque n° 88214 — 300 000,00 DA',               offset: -10, h: 12 },
  { action: 'Inventaire',           details: 'Inventaire magasin hebdomadaire comparé',       offset: -6, h: 16 },
  { action: 'Client créé',          details: 'Client « Farid Meziane » ajouté',               offset: -3, h: 15 },
  { action: 'Salaires versés',      details: 'Salaires du mois précédent versés',             offset: -26, h: 17 },
].map((a, i) => ({
  id: `log-${String(i + 1).padStart(3, '0')}`,
  timestamp: stamp(a.offset, a.h, (i * 13) % 60),
  user_id: 'auth-admin',
  action: a.action,
  details: a.details,
  created_at: stamp(a.offset, a.h, (i * 13) % 60),
}));

// ─── Export : toutes les tables de la démo ────────────────────────────────────

/** Toutes les tables constantes, indexées par nom (identique au schéma d'origine). */
export function buildDemoTables(): Record<string, any[]> {
  return {
    station_settings:                    [stationSettings],
    tanks,
    tracks,
    pumps,
    pump_nozzles:                        pumpNozzles,
    drivers,
    suppliers,
    supplier_appointments:               supplierAppointments,
    supplier_debt_payments:              supplierDebtPayments,
    clients,
    client_appointments:                 clientAppointments,
    client_transactions:                 clientTransactions,
    product_brands:                      productBrands,
    products,
    pompistes,
    brigade_chefs:                       brigadeChefs,
    chef_pompiste_assignments:           chefPompisteAssignments,
    gerants,
    magasin_workers:                     magasinWorkers,
    worker_acomptes:                     workerAcomptes,
    worker_absences:                     workerAbsences,
    worker_payment_records:              workerPaymentRecords,
    brigades,
    brigade_pompiste_assignments:        brigadePompisteAssignments,
    brigade_accounting:                  brigadeAccounting,
    brigade_accounting_justifications:   brigadeAccountingJustifications,
    brigade_decalage_alerts:             brigadeDecalageAlerts,
    tpe_transactions:                    tpeTransactions,
    pompiste_decalage_history:           pompisteDecalageHistory,
    fuel_sales:                          fuelSales,
    shop_sales:                          shopSales,
    shop_sale_items:                     shopSaleItems,
    delivery_notes:                      deliveryNotes,
    delivery_note_items:                 deliveryNoteItems,
    delivery_note_payments:              deliveryNotePayments,
    delivery_note_photos:                deliveryNotePhotos,
    fuel_invoices:                       fuelInvoices,
    fuel_invoice_bls:                    fuelInvoiceBls,
    fuel_receipts:                       fuelReceipts,
    fuel_receipt_invoices:               fuelReceiptInvoices,
    purchases,
    purchase_items:                      purchaseItems,
    purchase_payments:                   purchasePayments,
    expenses,
    inventories,
    daily_reports:                       dailyReports,
    permission_templates:                permissionTemplates,
    admin_profiles:                      adminProfiles,
    activity_log:                        activityLog,
  };
}

/** Table de correspondance compte de démo → ligne « worker » associée. */
export const DEMO_WORKER_TABLE: Record<string, string> = {
  pompiste:     'pompistes',
  chef_brigade: 'brigade_chefs',
  gerant:       'gerants',
  magasin:      'magasin_workers',
};
