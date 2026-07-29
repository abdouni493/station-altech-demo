/* ─────────────────────────────────────────────────────────────────────────────
 * BASE DE DONNÉES LOCALE — mode démonstration
 *
 * Ce module remplace intégralement le client Supabase de l'application.
 * Il n'ouvre AUCUNE connexion réseau : les tables constantes de
 * `src/lib/demoData.ts` sont chargées en mémoire au démarrage, et toutes les
 * lectures/écritures se font sur ces objets.
 *
 * L'API publique reproduit celle utilisée auparavant (`dbClient.from(...)`,
 * `db.getTanks()`, `signIn()`, `uploadFile()`, …) afin que les pages et le store
 * n'aient pas eu besoin d'être réécrits.
 *
 * Conséquences en mode démo :
 *  - les créations / modifications / suppressions fonctionnent normalement et
 *    sont visibles immédiatement dans toute l'application ;
 *  - elles vivent le temps de l'onglet : un rechargement de page réinitialise
 *    la démo sur son jeu de données constant.
 * ────────────────────────────────────────────────────────────────────────── */

import {
  buildDemoTables,
  DEMO_ACCOUNTS,
  DEMO_WORKER_TABLE,
  DEFAULT_DEMO_ACCOUNT,
  type DemoAccount,
} from './demoData';

export { DEMO_ACCOUNTS, DEMO_PASSWORD, DEFAULT_DEMO_ACCOUNT } from './demoData';
export type { DemoAccount } from './demoData';

// ─── Types minimaux (remplacent ceux de @supabase/supabase-js) ────────────────

export interface DemoUser {
  id: string;
  email: string;
  user_metadata: Record<string, unknown>;
}

export interface DemoSession {
  access_token: string;
  user: DemoUser;
}

export interface QueryResult<T = any> {
  data: T;
  error: { message: string; code?: string; status?: number } | null;
  status: number;
  count: number | null;
}

type Row = Record<string, any>;

// ─── Magasin de données en mémoire ────────────────────────────────────────────

const clone = <T,>(v: T): T => (v === undefined || v === null ? v : JSON.parse(JSON.stringify(v)));

/** Toutes les tables de la démo. Réinitialisées à chaque chargement de page. */
const tables: Record<string, Row[]> = buildDemoTables();

function table(name: string): Row[] {
  if (!tables[name]) tables[name] = [];
  return tables[name];
}

// ─── Constructeur de requêtes compatible avec l'API précédente ────────────────

type Filter = { op: 'eq' | 'neq' | 'in' | 'gt' | 'gte' | 'lt' | 'lte' | 'is' | 'like' | 'ilike'; column: string; value: any };

const matches = (row: Row, f: Filter): boolean => {
  const v = row[f.column];
  switch (f.op) {
    case 'eq':   return v === f.value || String(v ?? '') === String(f.value ?? '');
    case 'neq':  return String(v ?? '') !== String(f.value ?? '');
    case 'in':   return Array.isArray(f.value) && f.value.some(x => x === v || String(x) === String(v));
    case 'gt':   return v > f.value;
    case 'gte':  return v >= f.value;
    case 'lt':   return v < f.value;
    case 'lte':  return v <= f.value;
    case 'is':   return f.value === null ? (v === null || v === undefined) : v === f.value;
    case 'like':
    case 'ilike': {
      const pattern = String(f.value).replace(/%/g, '.*');
      return new RegExp(`^${pattern}$`, f.op === 'ilike' ? 'i' : '').test(String(v ?? ''));
    }
    default: return true;
  }
};

const ok  = <T,>(data: T, count: number | null = null): QueryResult<T> => ({ data, error: null, status: 200, count });
const err = (message: string, status = 400): QueryResult<null> => ({ data: null, error: { message, status }, status, count: null });

class QueryBuilder<T = any> implements PromiseLike<QueryResult<T>> {
  private filters: Filter[] = [];
  private orderBy: { column: string; ascending: boolean } | null = null;
  private limitCount: number | null = null;
  private singleMode: 'none' | 'single' | 'maybe' = 'none';
  private mode: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private payload: Row[] = [];
  private returnRows = false;

  constructor(private tableName: string) {}

  // ── Sélection / mutations ───────────────────────────────────────────────
  select(_columns?: string, _opts?: unknown): this {
    if (this.mode === 'select') this.mode = 'select';
    else this.returnRows = true;
    return this;
  }

  insert(rows: Row | Row[]): this {
    this.mode = 'insert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  upsert(rows: Row | Row[], _opts?: { onConflict?: string; ignoreDuplicates?: boolean }): this {
    this.mode = 'upsert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  update(changes: Row): this {
    this.mode = 'update';
    this.payload = [changes];
    return this;
  }

  delete(): this {
    this.mode = 'delete';
    return this;
  }

  // ── Filtres ──────────────────────────────────────────────────────────────
  eq(column: string, value: any)   { this.filters.push({ op: 'eq',   column, value }); return this; }
  neq(column: string, value: any)  { this.filters.push({ op: 'neq',  column, value }); return this; }
  in(column: string, value: any[]) { this.filters.push({ op: 'in',   column, value }); return this; }
  gt(column: string, value: any)   { this.filters.push({ op: 'gt',   column, value }); return this; }
  gte(column: string, value: any)  { this.filters.push({ op: 'gte',  column, value }); return this; }
  lt(column: string, value: any)   { this.filters.push({ op: 'lt',   column, value }); return this; }
  lte(column: string, value: any)  { this.filters.push({ op: 'lte',  column, value }); return this; }
  is(column: string, value: any)   { this.filters.push({ op: 'is',   column, value }); return this; }
  like(column: string, value: any) { this.filters.push({ op: 'like', column, value }); return this; }
  ilike(column: string, value: any){ this.filters.push({ op: 'ilike',column, value }); return this; }

  order(column: string, opts?: { ascending?: boolean }) {
    this.orderBy = { column, ascending: opts?.ascending !== false };
    return this;
  }

  limit(n: number) { this.limitCount = n; return this; }

  range(from: number, to: number) {
    this.limitCount = to - from + 1;
    return this;
  }

  single()      { this.singleMode = 'single'; return this; }
  maybeSingle() { this.singleMode = 'maybe';  return this; }

  // ── Exécution ────────────────────────────────────────────────────────────
  private run(): QueryResult<any> {
    const rows = table(this.tableName);

    switch (this.mode) {
      case 'insert': {
        const inserted = this.payload.map(r => clone(r));
        rows.push(...inserted);
        return ok(this.returnRows ? clone(inserted) : null);
      }

      case 'upsert': {
        const written: Row[] = [];
        for (const incoming of this.payload) {
          const idx = rows.findIndex(r => r.id !== undefined && r.id === incoming.id);
          if (idx >= 0) rows[idx] = { ...rows[idx], ...clone(incoming) };
          else rows.push(clone(incoming));
          written.push(incoming);
        }
        return ok(this.returnRows ? clone(written) : null);
      }

      case 'update': {
        const changes = this.payload[0] ?? {};
        const updated: Row[] = [];
        rows.forEach((row, i) => {
          if (!this.filters.every(f => matches(row, f))) return;
          rows[i] = { ...row, ...clone(changes) };
          updated.push(rows[i]);
        });
        return ok(this.returnRows ? clone(updated) : null);
      }

      case 'delete': {
        const removed: Row[] = [];
        for (let i = rows.length - 1; i >= 0; i--) {
          if (!this.filters.every(f => matches(rows[i], f))) continue;
          removed.push(rows[i]);
          rows.splice(i, 1);
        }
        return ok(this.returnRows ? clone(removed) : null);
      }

      default: {
        let out = rows.filter(row => this.filters.every(f => matches(row, f)));

        if (this.orderBy) {
          const { column, ascending } = this.orderBy;
          out = [...out].sort((a, b) => {
            const av = a[column] ?? '';
            const bv = b[column] ?? '';
            if (av === bv) return 0;
            return (av > bv ? 1 : -1) * (ascending ? 1 : -1);
          });
        }

        if (this.limitCount !== null) out = out.slice(0, this.limitCount);

        if (this.singleMode !== 'none') {
          if (out.length === 0) {
            return this.singleMode === 'maybe'
              ? ok(null)
              : { data: null, error: { message: 'No rows found', code: 'PGRST116' }, status: 406, count: 0 };
          }
          return ok(clone(out[0]), out.length);
        }

        return ok(clone(out), out.length);
      }
    }
  }

  then<R1 = QueryResult<T>, R2 = never>(
    onfulfilled?: ((value: QueryResult<T>) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    let result: QueryResult<any>;
    try {
      result = this.run();
    } catch (e) {
      result = err(e instanceof Error ? e.message : String(e), 500);
    }
    return Promise.resolve(result as QueryResult<T>).then(onfulfilled, onrejected);
  }

  catch<R = never>(onrejected?: ((reason: unknown) => R | PromiseLike<R>) | null) {
    return Promise.resolve(this.then()).catch(onrejected);
  }
}

// ─── Authentification locale ──────────────────────────────────────────────────

const SESSION_KEY = 'stationpro.demo.session';

type AuthEvent = 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED';
type AuthListener = (event: AuthEvent, session: DemoSession | null) => void;

const authListeners = new Set<AuthListener>();
let currentSession: DemoSession | null = readStoredSession();

function readStoredSession(): DemoSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DemoSession;
    // La session ne vaut que si le compte de démo existe toujours.
    return DEMO_ACCOUNTS.some(a => a.id === parsed?.user?.id) ? parsed : null;
  } catch {
    return null;
  }
}

function sessionFor(account: DemoAccount): DemoSession {
  return {
    access_token: `demo-token-${account.id}`,
    user: {
      id: account.id,
      email: account.email,
      user_metadata: { name: account.name, role: account.role },
    },
  };
}

function setSession(session: DemoSession | null, event: AuthEvent) {
  currentSession = session;
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch { /* stockage indisponible — la session reste en mémoire */ }
  authListeners.forEach(l => l(event, session));
}

function accountForSession(): DemoAccount | undefined {
  return DEMO_ACCOUNTS.find(a => a.id === currentSession?.user.id);
}

const auth = {
  async getSession() {
    return { data: { session: currentSession }, error: null };
  },

  async getUser() {
    return { data: { user: currentSession?.user ?? null }, error: null };
  },

  async signInWithPassword({ email, password }: { email: string; password: string }) {
    const account = DEMO_ACCOUNTS.find(
      a => a.email.toLowerCase() === email.trim().toLowerCase() && a.password === password,
    );
    if (!account) {
      return { data: { user: null, session: null }, error: { message: 'Identifiant ou mot de passe incorrect' } };
    }
    const session = sessionFor(account);
    setSession(session, 'SIGNED_IN');
    return { data: { user: session.user, session }, error: null };
  },

  /** En démo, la création de compte est simulée : rien n'est persisté côté serveur. */
  async signUp(params: { email: string; password: string; options?: { data?: Record<string, unknown> } }) {
    if (DEMO_ACCOUNTS.some(a => a.email.toLowerCase() === params.email.trim().toLowerCase())) {
      return { data: { user: null, session: null }, error: { message: 'Un compte existe déjà avec cet email.' } };
    }
    return {
      data: {
        user: { id: `demo-${Date.now()}`, email: params.email, user_metadata: params.options?.data ?? {} },
        session: null,
      },
      error: null,
    };
  },

  async signOut() {
    setSession(null, 'SIGNED_OUT');
    return { error: null };
  },

  async refreshSession() {
    return { data: { session: currentSession }, error: null };
  },

  async updateUser(_attrs: { password?: string; email?: string; data?: Record<string, unknown> }) {
    // Mot de passe non modifiable en démo : on renvoie un succès sans rien changer.
    return { data: { user: currentSession?.user ?? null }, error: null };
  },

  onAuthStateChange(callback: AuthListener) {
    authListeners.add(callback);
    return {
      data: {
        subscription: {
          unsubscribe: () => { authListeners.delete(callback); },
        },
      },
    };
  },
};

// ─── Fonctions « RPC » simulées ───────────────────────────────────────────────

function findWorkerRow(authUserId: string): { row: Row; tableName: string } | null {
  for (const tableName of Object.values(DEMO_WORKER_TABLE)) {
    const row = table(tableName).find(r => r.auth_user_id === authUserId);
    if (row) return { row, tableName };
  }
  return null;
}

async function rpc(name: string, params?: Record<string, any>): Promise<QueryResult<any>> {
  switch (name) {
    case 'get_my_role': {
      const account = accountForSession();
      return ok(account?.role ?? null);
    }

    case 'get_my_worker': {
      const uid = currentSession?.user.id;
      if (!uid) return ok(null);
      const found = findWorkerRow(uid);
      return ok(found ? clone(found.row) : null);
    }

    case 'adjust_tank_level': {
      const tank = table('tanks').find(t => t.id === params?.p_tank_id);
      if (!tank) return err('Cuve introuvable');
      tank.current = Math.max(0, (Number(tank.current) || 0) + (Number(params?.p_delta) || 0));
      return ok({ ok: true });
    }

    case 'provision_worker_account': {
      const tableName = DEMO_WORKER_TABLE[params?.p_worker_type as string];
      const row = tableName ? table(tableName).find(r => r.id === params?.p_worker_id) : undefined;
      if (!row) return ok({ ok: false, error: 'Employé introuvable' });

      if (params?.p_action === 'delete') {
        row.auth_user_id = null;
        row.has_access = false;
        return ok({ ok: true });
      }

      const authUserId = row.auth_user_id ?? `demo-worker-${params?.p_worker_id}`;
      row.auth_user_id = authUserId;
      row.username = params?.p_username ?? row.username;
      row.has_access = true;
      return ok({ ok: true, auth_user_id: authUserId });
    }

    default:
      return err(`RPC inconnue en mode démo : ${name}`);
  }
}

// ─── Stockage de fichiers simulé (data-URL en mémoire) ────────────────────────

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

const storage = {
  from(_bucket: string) {
    return {
      async upload(path: string, file: File, _opts?: { upsert?: boolean }) {
        try {
          const dataUrl = await fileToDataUrl(file);
          return { data: { path: dataUrl }, error: null };
        } catch (e) {
          return { data: null, error: { message: e instanceof Error ? e.message : 'Lecture du fichier impossible' } };
        }
      },
      getPublicUrl(path: string) {
        return { data: { publicUrl: path } };
      },
      async remove(_paths: string[]) {
        return { data: null, error: null };
      },
    };
  },
};

// ─── Client local (remplace l'ancien client Supabase) ─────────────────────────

export const dbClient = {
  from: <T = any>(tableName: string) => new QueryBuilder<T>(tableName),
  rpc,
  auth,
  storage,
  channel: (_name: string) => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
  removeChannel: (_channel: unknown) => {},
};

// ─── Buckets de stockage (conservés pour compatibilité) ───────────────────────

export const BUCKETS = {
  STATION_LOGOS:   'station-logos',
  PRODUCT_IMAGES:  'product-images',
  WORKER_PHOTOS:   'worker-photos',
  BON_PHOTOS:      'bon-photos',
  DELIVERY_PHOTOS: 'delivery-photos',
  INVOICES:        'invoices',
  EXPENSE_RECEIPTS:'expense-receipts',
  CLIENT_RECEIPTS: 'client-receipts',
} as const;

/** Convertit un fichier en data-URL exploitable immédiatement par l'interface. */
export async function uploadFile(bucket: string, path: string, file: File): Promise<string | null> {
  const { data, error } = await dbClient.storage.from(bucket).upload(path, file);
  if (error || !data) { console.warn('[démo] Upload impossible:', error?.message); return null; }
  return data.path;
}

/** Les images base64 sont déjà exploitables telles quelles en mode démo. */
export async function uploadBase64(_bucket: string, _path: string, base64: string): Promise<string | null> {
  return base64 || null;
}

/** En démo, le « chemin » stocké est déjà l'URL affichable. */
export function getPublicUrl(_bucket: string, path: string): string {
  return path ?? '';
}

// ─── Authentification : helpers de haut niveau ────────────────────────────────

/**
 * Connexion par email + mot de passe sur les comptes de démonstration.
 * Renvoie `{ user, session, role, profile }` ou `{ error }`.
 */
export async function signIn(identifier: string, password: string) {
  const { data, error } = await dbClient.auth.signInWithPassword({
    email: identifier.trim().toLowerCase(),
    password: password.trim(),
  });
  if (error || !data.session) return { error: 'Identifiant ou mot de passe incorrect' };

  const account = DEMO_ACCOUNTS.find(a => a.id === data.session!.user.id)!;
  const worker  = account.role === 'admin' ? null : findWorkerRow(account.id)?.row ?? null;

  return { user: data.user, session: data.session, role: account.role, profile: clone(worker) };
}

/**
 * Connexion directe à un compte de démonstration (bouton « Connexion démo »).
 * Sans argument, utilise le compte administrateur.
 */
export async function signInDemo(accountId: string = DEFAULT_DEMO_ACCOUNT.id) {
  const account = DEMO_ACCOUNTS.find(a => a.id === accountId) ?? DEFAULT_DEMO_ACCOUNT;
  return signIn(account.email, account.password);
}

/** Inscription simulée — aucun compte n'est réellement créé en mode démo. */
export async function signUpAdmin(params: { name: string; username: string; email: string; password: string }) {
  const { data, error } = await dbClient.auth.signUp({
    email: params.email,
    password: params.password,
    options: { data: { name: params.name, username: params.username, role: 'admin' } },
  });
  if (error) return { error: error.message };
  return { user: data.user, session: data.session };
}

export async function signOut() {
  await dbClient.auth.signOut();
}

export async function getSession() {
  const { data } = await dbClient.auth.getSession();
  return data.session;
}

// ─── Provisionnement des comptes employés (simulé) ────────────────────────────

export type WorkerType = 'pompiste' | 'chef_brigade' | 'gerant' | 'magasin';

export async function provisionWorkerAccount(input: {
  action: 'create' | 'update_password' | 'delete';
  workerType: WorkerType;
  workerId: string;
  username?: string;
  password?: string;
  name?: string;
  email?: string;
}): Promise<{ ok: true; auth_user_id?: string } | { ok: false; error: string }> {
  const { data, error } = await dbClient.rpc('provision_worker_account', {
    p_action:      input.action,
    p_worker_type: input.workerType,
    p_worker_id:   input.workerId,
    p_username:    input.username ?? null,
    p_password:    input.password ?? null,
    p_name:        input.name ?? null,
    p_email:       input.email ?? null,
  });

  if (error) return { ok: false, error: error.message };
  const result = data as { ok: boolean; auth_user_id?: string; error?: string };
  if (!result?.ok) return { ok: false, error: result?.error ?? 'Erreur inconnue' };
  return { ok: true, auth_user_id: result.auth_user_id };
}

// ─── Helpers génériques (mêmes signatures qu'avant) ───────────────────────────

export async function dbInsert<T extends object>(tableName: string, row: T): Promise<T> {
  const { error } = await dbClient.from(tableName).insert(row);
  if (error) throw new Error(`INSERT ${tableName}: ${error.message}`);
  return row;
}

export async function dbUpsert<T extends object>(tableName: string, row: T): Promise<T> {
  const { error } = await dbClient.from(tableName).upsert(row);
  if (error) throw new Error(`UPSERT ${tableName}: ${error.message}`);
  return row;
}

export async function dbUpdate<T extends object>(
  tableName: string,
  id: string,
  changes: Partial<T>,
): Promise<Partial<T>> {
  const { error } = await dbClient.from(tableName).update(changes as Row).eq('id', id);
  if (error) throw new Error(`UPDATE ${tableName}: ${error.message}`);
  return changes;
}

export async function dbDelete(tableName: string, id: string) {
  const { error } = await dbClient.from(tableName).delete().eq('id', id);
  if (error) throw new Error(`DELETE ${tableName}: ${error.message}`);
}

export async function dbSelect<T>(
  tableName: string,
  query?: Record<string, unknown>,
  limit?: number,
): Promise<T[]> {
  let q = dbClient.from(tableName).select('*');
  if (query) Object.entries(query).forEach(([k, v]) => { q = q.eq(k, v); });
  q = q.order('created_at', { ascending: false });
  if (limit) q = q.limit(limit);
  const { data, error } = await q;
  if (error) throw new Error(`SELECT ${tableName}: ${error.message}`);
  return (data ?? []) as T[];
}

// ─── Accès typés par domaine (identiques à l'ancienne API) ────────────────────

export const db = {
  // Paramètres station
  getSettings: async () => {
    const { data } = await dbClient.from('station_settings').select('*').maybeSingle();
    return data;
  },
  saveSettings: async (settings: Record<string, unknown>) => {
    const rows = table('station_settings');
    if (rows.length > 0) {
      rows[0] = { ...rows[0], ...clone(settings) };
      return { data: clone(rows[0]), error: null };
    }
    rows.push(clone(settings));
    return { data: clone(settings), error: null };
  },

  // Cuves
  getTanks:   () => dbSelect('tanks'),
  addTank:    (t: object) => dbInsert('tanks', t),
  updateTank: (id: string, t: object) => dbUpdate('tanks', id, t),
  deleteTank: (id: string) => dbDelete('tanks', id),

  // Pistes
  getTracks:   () => dbSelect('tracks'),
  addTrack:    (t: object) => dbInsert('tracks', t),
  updateTrack: (id: string, t: object) => dbUpdate('tracks', id, t),
  deleteTrack: (id: string) => dbDelete('tracks', id),

  // Pompes
  getPumps:   () => dbSelect('pumps'),
  addPump:    (p: object) => dbInsert('pumps', p),
  updatePump: (id: string, p: object) => dbUpdate('pumps', id, p),
  deletePump: (id: string) => dbDelete('pumps', id),

  // Pistolets
  getNozzles:   () => dbSelect('pump_nozzles'),
  addNozzle:    (n: object) => dbInsert('pump_nozzles', n),
  updateNozzle: (id: string, n: object) => dbUpdate('pump_nozzles', id, n),
  deleteNozzle: (id: string) => dbDelete('pump_nozzles', id),

  // Chauffeurs
  getDrivers:   () => dbSelect('drivers'),
  addDriver:    (d: object) => dbInsert('drivers', d),
  deleteDriver: (id: string) => dbDelete('drivers', id),

  // Fournisseurs
  getSuppliers:   () => dbSelect('suppliers'),
  addSupplier:    (s: object) => dbInsert('suppliers', s),
  updateSupplier: (id: string, s: object) => dbUpdate('suppliers', id, s),
  deleteSupplier: (id: string) => dbDelete('suppliers', id),
  getSupplierAppointments: (supplierId: string) => dbSelect('supplier_appointments', { supplier_id: supplierId }),
  addSupplierAppointment:  (a: object) => dbInsert('supplier_appointments', a),
  getSupplierDebtPayments: (supplierId: string) => dbSelect('supplier_debt_payments', { supplier_id: supplierId }),
  addSupplierDebtPayment:  (p: object) => dbInsert('supplier_debt_payments', p),

  // Clients
  getClients:   () => dbSelect('clients'),
  addClient:    (c: object) => dbInsert('clients', c),
  updateClient: (id: string, c: object) => dbUpdate('clients', id, c),
  deleteClient: (id: string) => dbDelete('clients', id),
  getClientTransactions: (clientId: string) => dbSelect('client_transactions', { client_id: clientId }),
  addClientTransaction:  (t: object) => dbInsert('client_transactions', t),
  getClientAppointments: (clientId: string) => dbSelect('client_appointments', { client_id: clientId }),
  addClientAppointment:  (a: object) => dbInsert('client_appointments', a),

  // Produits
  getProducts:   () => dbSelect('products'),
  addProduct:    (p: object) => dbInsert('products', p),
  updateProduct: (id: string, p: object) => dbUpdate('products', id, p),
  deleteProduct: (id: string) => dbDelete('products', id),

  // Marques
  getBrands:   () => dbSelect('product_brands'),
  addBrand:    (b: object) => dbInsert('product_brands', b),
  updateBrand: (id: string, b: object) => dbUpdate('product_brands', id, b),
  deleteBrand: (id: string) => dbDelete('product_brands', id),

  // Pompistes
  getPompistes:   () => dbSelect('pompistes'),
  addPompiste:    (p: object) => dbInsert('pompistes', p),
  updatePompiste: (id: string, p: object) => dbUpdate('pompistes', id, p),
  deletePompiste: (id: string) => dbDelete('pompistes', id),

  // Chefs de brigade
  getBrigadeChefs:   () => dbSelect('brigade_chefs'),
  addBrigadeChef:    (c: object) => dbInsert('brigade_chefs', c),
  updateBrigadeChef: (id: string, c: object) => dbUpdate('brigade_chefs', id, c),
  deleteBrigadeChef: (id: string) => dbDelete('brigade_chefs', id),

  // Gérants
  getGerants:   () => dbSelect('gerants'),
  addGerant:    (g: object) => dbInsert('gerants', g),
  updateGerant: (id: string, g: object) => dbUpdate('gerants', id, g),
  deleteGerant: (id: string) => dbDelete('gerants', id),

  // Employés magasin
  getMagasinWorkers:   () => dbSelect('magasin_workers'),
  addMagasinWorker:    (m: object) => dbInsert('magasin_workers', m),
  updateMagasinWorker: (id: string, m: object) => dbUpdate('magasin_workers', id, m),
  deleteMagasinWorker: (id: string) => dbDelete('magasin_workers', id),

  // Paie
  getWorkerAcomptes:       (workerId: string) => dbSelect('worker_acomptes', { worker_id: workerId }),
  addWorkerAcompte:        (a: object) => dbUpsert('worker_acomptes', a),
  getWorkerAbsences:       (workerId: string) => dbSelect('worker_absences', { worker_id: workerId }),
  addWorkerAbsence:        (a: object) => dbUpsert('worker_absences', a),
  getWorkerPaymentRecords: (workerId: string) => dbSelect('worker_payment_records', { worker_id: workerId }),
  addWorkerPaymentRecord:  (p: object) => dbInsert('worker_payment_records', p),
  markPaymentPaid: (paymentId: string) => dbUpdate('worker_payment_records', paymentId, { is_paid: true }),

  // Brigades
  getBrigades:   () => dbSelect('brigades'),
  addBrigade:    (b: object) => dbInsert('brigades', b),
  updateBrigade: (id: string, b: object) => dbUpdate('brigades', id, b),
  deleteBrigade: (id: string) => dbDelete('brigades', id),

  // Décalages
  addDecalageHistory: (d: object) => dbInsert('pompiste_decalage_history', d),
  getDecalageHistory: (pompisteId: string) => dbSelect('pompiste_decalage_history', { pompiste_id: pompisteId }),

  // Comptabilité brigade
  getBrigadeAccountings:   () => dbSelect('brigade_accounting'),
  addBrigadeAccounting:    (a: object) => dbInsert('brigade_accounting', a),
  updateBrigadeAccounting: (id: string, a: object) => dbUpdate('brigade_accounting', id, a),
  getBrigadeAccountingJustifications: (accountingId: string) =>
    dbClient.from('brigade_accounting_justifications').select('*').eq('accounting_id', accountingId).then(r => r.data ?? []),
  addBrigadeAccountingJustification: (j: object) => dbInsert('brigade_accounting_justifications', j),

  // Ventes carburant
  getFuelSales:   () => dbSelect('fuel_sales'),
  addFuelSale:    (s: object) => dbInsert('fuel_sales', s),
  updateFuelSale: (id: string, s: object) => dbUpdate('fuel_sales', id, s),
  deleteFuelSale: (id: string) => dbDelete('fuel_sales', id),

  // Ventes magasin
  getShopSales:     () => dbSelect('shop_sales'),
  addShopSale:      (s: object) => dbInsert('shop_sales', s),
  updateShopSale:   (id: string, s: object) => dbUpdate('shop_sales', id, s),
  deleteShopSale:   (id: string) => dbDelete('shop_sales', id),
  addShopSaleItems: (items: object[]) => dbClient.from('shop_sale_items').insert(items),
  getShopSaleItems: (saleId: string) => dbSelect('shop_sale_items', { sale_id: saleId }),

  // Bons de livraison
  getDeliveryNotes:   () => dbSelect('delivery_notes'),
  addDeliveryNote:    (d: object) => dbInsert('delivery_notes', d),
  updateDeliveryNote: (id: string, d: object) => dbUpdate('delivery_notes', id, d),
  deleteDeliveryNote: (id: string) => dbDelete('delivery_notes', id),
  addDeliveryNotePhoto:    (p: object) => dbInsert('delivery_note_photos', p),
  addDeliveryNotePayment:  (p: object) => dbInsert('delivery_note_payments', p),
  getDeliveryNotePhotos:   (noteId: string) => dbSelect('delivery_note_photos', { delivery_note_id: noteId }),
  getDeliveryNotePayments: (noteId: string) => dbSelect('delivery_note_payments', { delivery_note_id: noteId }),

  // Achats
  getPurchases:   () => dbSelect('purchases'),
  addPurchase:    (p: object) => dbInsert('purchases', p),
  updatePurchase: (id: string, p: object) => dbUpdate('purchases', id, p),
  deletePurchase: (id: string) => dbDelete('purchases', id),
  addPurchaseItems:    (items: object[]) => dbClient.from('purchase_items').insert(items),
  getPurchaseItems:    (purchaseId: string) => dbSelect('purchase_items', { purchase_id: purchaseId }),
  addPurchasePayment:  (p: object) => dbInsert('purchase_payments', p),
  getPurchasePayments: (purchaseId: string) => dbSelect('purchase_payments', { purchase_id: purchaseId }),

  // Dépenses
  getExpenses:   () => dbSelect('expenses'),
  addExpense:    (e: object) => dbInsert('expenses', e),
  updateExpense: (id: string, e: object) => dbUpdate('expenses', id, e),
  deleteExpense: (id: string) => dbDelete('expenses', id),

  // Inventaires
  getInventories:  () => dbSelect('inventories'),
  addInventory:    (i: object) => dbInsert('inventories', i),
  updateInventory: (id: string, i: object) => dbUpdate('inventories', id, i),
  deleteInventory: (id: string) => dbDelete('inventories', id),

  // Fiches journalières
  getDailyReports: () => dbSelect('daily_reports'),
  addDailyReport:  (r: object) => dbInsert('daily_reports', r),

  // Modèles de permissions
  getPermissionTemplates:   () => dbSelect('permission_templates'),
  addPermissionTemplate:    (t: object) => dbInsert('permission_templates', t),
  updatePermissionTemplate: (id: string, t: object) => dbUpdate('permission_templates', id, t),
  deletePermissionTemplate: (id: string) => dbDelete('permission_templates', id),

  // Profils administrateur
  getAdminProfiles: () => dbSelect('admin_profiles'),
  getAdminProfile: async (id: string) => {
    const { data } = await dbClient.from('admin_profiles').select('*').eq('id', id).maybeSingle();
    return data;
  },
  updateAdminProfile: (id: string, patch: Record<string, unknown>) => dbUpdate('admin_profiles', id, patch),

  // Journal d'activité
  addActivityLog: (entry: object) => dbInsert('activity_log', entry),
  getActivityLog: () =>
    dbClient.from('activity_log').select('*').order('timestamp', { ascending: false }).limit(200).then(r => r.data ?? []),
};

// ─── Conversions camelCase ↔ snake_case ───────────────────────────────────────

const toCamel = (s: string) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const toSnake = (s: string) => s.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);

export function rowToCamel<T extends object>(row: Record<string, unknown>): T {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [toCamel(k), v])) as T;
}

export function objToSnake<T extends object>(obj: Record<string, unknown>): T {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [toSnake(k), v])) as T;
}

export function rowsToCamel<T extends object>(rows: Record<string, unknown>[]): T[] {
  return rows.map(r => rowToCamel<T>(r));
}

// ─── Abonnements temps réel ───────────────────────────────────────────────────

/**
 * Sans serveur, il n'y a pas d'événement distant à écouter : les écritures sont
 * déjà appliquées de façon optimiste par le store. Cette fonction conserve la
 * signature d'origine et renvoie simplement une désinscription inerte.
 */
export function subscribeTable(
  _table: string,
  _callback: (payload: { eventType: string; new: unknown; old: unknown }) => void,
): () => void {
  return () => {};
}
