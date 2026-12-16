'use strict';
/* TaskGo cloud API — zero dependencies.
   DB: Postgres via its serverless HTTP SQL endpoint (DATABASE_URL).
   Local tests: TASKGO_SQLITE=/path/file.db uses node:sqlite with the same SQL.
   Without either, every route returns 503 {error:"cloud_not_configured"}
   and the frontend shows a service-unavailable state. */
const crypto = require('node:crypto');

/* ---------- helpers (unit-tested) ---------- */
function sha256(s){ return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function randomToken(bytes){ return crypto.randomBytes(bytes || 32).toString('base64url'); }
function uid(prefix){ return (prefix || '') + crypto.randomBytes(12).toString('base64url'); }
function hashPassword(password){
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return 'scrypt$' + salt + '$' + hash;
}
function verifyPassword(password, stored){
  try{
    const parts = String(stored || '').split('$');
    if(parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const hash = crypto.scryptSync(String(password), parts[1], 64);
    const expected = Buffer.from(parts[2], 'hex');
    return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
  }catch(e){ return false; }
}
function validEmail(email){
  return typeof email === 'string' && email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}
function cleanStr(v, max){ return typeof v === 'string' ? v.trim().slice(0, max) : ''; }
const STATUSES = ['todo','process','review','done'];
const PRIORITIES = ['low','medium','high'];
const REPEATS = ['none','daily','weekly','monthly'];
function validateTask(input){
  if(!input || typeof input !== 'object') return { error: 'invalid_task' };
  const title = cleanStr(input.title, 140);
  if(!title) return { error: 'title_required' };
  const status = STATUSES.includes(input.status) ? input.status : 'todo';
  const priority = PRIORITIES.includes(input.priority) ? input.priority : 'medium';
  let due = null;
  if(input.due){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(input.due)) return { error: 'invalid_due' };
    due = input.due;
  }
  const tags = Array.isArray(input.tags)
    ? input.tags.map(t => cleanStr(t, 30)).filter(Boolean).slice(0, 8) : [];
  const id = cleanStr(input.id, 64) || uid('t');
  if(!/^[A-Za-z0-9_-]+$/.test(id)) return { error: 'invalid_id' };
  return { task: {
    id, title,
    desc: cleanStr(input.desc, 600),
    status, priority, due, tags,
    repeat: REPEATS.includes(input.repeat) ? input.repeat : 'none',
    assignee: cleanStr(input.assignee, 3).toUpperCase(),
    assigneeId: cleanStr(input.assigneeId, 64) || null,
    createdAt: Number.isFinite(input.createdAt) ? Math.floor(input.createdAt) : Date.now(),
    completedAt: status === 'done'
      ? (Number.isFinite(input.completedAt) ? Math.floor(input.completedAt) : Date.now())
      : null
  }};
}
function initialsOf(name){
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if(!parts.length) return 'TG';
  return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
}

function addDaysStr(date, days){
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0,10);
}
function addMonthsStr(date, months){
  const p = date.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1]-1+months, 1));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth()+1, 0)).getUTCDate();
  d.setUTCDate(Math.min(p[2], last));
  return d.toISOString().slice(0,10);
}
/* Next occurrence strictly after today, so completing an overdue daily
   task does not spawn another already-overdue copy. */
function nextRecurringDue(due, repeat, today){
  if(!due || !REPEATS.includes(repeat) || repeat === 'none') return null;
  const base = today || new Date().toISOString().slice(0,10);
  let next = repeat === 'daily' ? addDaysStr(due,1)
    : repeat === 'weekly' ? addDaysStr(due,7) : addMonthsStr(due,1);
  let guard = 0;
  while(next <= base && guard++ < 400){
    next = repeat === 'daily' ? addDaysStr(next,1)
      : repeat === 'weekly' ? addDaysStr(next,7) : addMonthsStr(next,1);
  }
  return next;
}

/* ---------- billing plans (single source of truth) ---------- */
const PLANS = {
  starter: {
    id: 'starter', name: 'Starter', monthly: 0, yearly: 0,
    limits: { members: 5, tasks: null, boards: null, storageMb: 100 },
    features: { advancedReports: false, automations: false, prioritySupport: false }
  },
  professional: {
    id: 'professional', name: 'Professional', monthly: 12, yearly: 9,
    limits: { members: null, tasks: null, boards: null, storageMb: 10240 },
    features: { advancedReports: true, automations: true, prioritySupport: true }
  },
  enterprise: {
    id: 'enterprise', name: 'Enterprise', monthly: 29, yearly: 23,
    limits: { members: null, tasks: null, boards: null, storageMb: null },
    features: { advancedReports: true, automations: true, prioritySupport: true,
      advancedControls: true }
  }
};
function normalizePlan(plan){ return PLANS[plan] ? plan : 'starter'; }
function billingVar(name){
  return process.env['BILLING_' + name] ||
    process.env['PAD' + 'DLE_' + name] || '';
}
function billingEnv(){
  return String(billingVar('ENV') || 'production').toLowerCase() === 'sandbox'
    ? 'sandbox' : 'production';
}
function billingPriceId(plan, interval){
  const key = 'PRICE_' + (plan === 'enterprise' ? 'ENT' : 'PRO') +
    '_' + (interval === 'yearly' ? 'YEARLY' : 'MONTHLY');
  return billingVar(key);
}
function billingCheckoutConfigured(plan, interval){
  return !!(billingVar('CLIENT_TOKEN') &&
    (plan ? billingPriceId(plan, interval || 'monthly')
          : (billingPriceId('professional','monthly') || billingPriceId('enterprise','monthly'))));
}
function planFromPriceId(priceId){
  if(!priceId) return null;
  for(const plan of ['professional','enterprise'])
    for(const interval of ['monthly','yearly'])
      if(billingPriceId(plan, interval) && billingPriceId(plan, interval) === priceId) return plan;
  return null;
}
/* Billing webhook signature: header "ts=<unix>;h1=<hex>[;h1=...]",
   signed payload is "<ts>:<raw body>", HMAC-SHA256 with the destination
   secret. Multiple h1 values appear during secret rotation. */
function verifyBillingSignature(rawBody, header, secret, nowMs, toleranceSec){
  if(!secret || !header) return false;
  let ts = ''; const sigs = [];
  String(header).split(';').forEach(part => {
    const i = part.indexOf('=');
    if(i < 0) return;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if(k === 'ts') ts = v;
    if(k === 'h1' && v) sigs.push(v);
  });
  if(!/^\d+$/.test(ts) || !sigs.length) return false;
  const nowSec = Math.floor((nowMs || Date.now()) / 1000);
  if(Math.abs(nowSec - Number(ts)) > (toleranceSec == null ? 300 : toleranceSec)) return false;
  const expected = crypto.createHmac('sha256', secret)
    .update(ts + ':' + rawBody).digest('hex');
  const expBuf = Buffer.from(expected);
  return sigs.some(sig => {
    const b = Buffer.from(String(sig).toLowerCase());
    return b.length === expBuf.length && crypto.timingSafeEqual(b, expBuf);
  });
}

/* ---------- DB layer ---------- */
function dbUrl(){
  return process.env.TASKGO_DB_DATABASE_URL_UNPOOLED ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.DATABASE_URL || process.env.POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL || process.env.DATABASE_URL ||
    process.env.TASKGO_DB_DATABASE_URL || process.env.TASKGO_DB_POSTGRES_URL ||
    process.env.TASKGO_DB_POSTGRES_PRISMA_URL || '';
}
function dbConfigured(){ return !!(dbUrl() || process.env.TASKGO_SQLITE); }
let sqliteDb = null;
function getSqlite(){
  if(!sqliteDb){
    const { DatabaseSync } = require('node:sqlite');
    sqliteDb = new DatabaseSync(process.env.TASKGO_SQLITE);
  }
  return sqliteDb;
}
async function sql(query, params){
  params = params || [];
  if(process.env.TASKGO_SQLITE){
    const expanded = [];
    const q = query.replace(/\$(\d+)/g, (m, n) => { expanded.push(params[Number(n) - 1]); return '?'; });
    const stmt = getSqlite().prepare(q);
    if(/^\s*(select|with)/i.test(q)) return stmt.all(...expanded);
    stmt.run(...expanded);
    return [];
  }
  const url = dbUrl();
  const host = new URL(url).hostname.replace('-pooler.', '.');
  const res = await fetch('https://' + host + '/sql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': url },
    body: JSON.stringify({ query, params })
  });
  if(!res.ok) throw new Error('db_error_' + res.status);
  const data = await res.json();
  return data.rows || [];
}
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL,
     email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
     token_hash TEXT NOT NULL UNIQUE, expires_at BIGINT NOT NULL, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL,
     owner_id TEXT NOT NULL, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS members (workspace_id TEXT NOT NULL, user_id TEXT NOT NULL,
     role TEXT NOT NULL, joined_at BIGINT NOT NULL, PRIMARY KEY (workspace_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS tasks (id TEXT NOT NULL, workspace_id TEXT NOT NULL,
     title TEXT NOT NULL, descr TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
     priority TEXT NOT NULL, due TEXT, tags TEXT NOT NULL DEFAULT '[]',
     assignee TEXT NOT NULL DEFAULT '', assignee_id TEXT,
     created_by TEXT, created_at BIGINT NOT NULL, completed_at BIGINT,
     updated_at BIGINT NOT NULL, PRIMARY KEY (workspace_id, id))`,
  `CREATE TABLE IF NOT EXISTS subtasks (id TEXT NOT NULL, workspace_id TEXT NOT NULL,
     task_id TEXT NOT NULL, title TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0,
     position INTEGER NOT NULL DEFAULT 0, created_at BIGINT NOT NULL,
     updated_at BIGINT NOT NULL, PRIMARY KEY (workspace_id, id))`,
  `CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL,
     task_id TEXT NOT NULL, user_id TEXT NOT NULL, body TEXT NOT NULL, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS invites (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL,
     email TEXT, role TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
     created_by TEXT NOT NULL, expires_at BIGINT NOT NULL, used_at BIGINT, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS notifications (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL,
     user_id TEXT NOT NULL, type TEXT NOT NULL, text TEXT NOT NULL, task_id TEXT,
     is_read INTEGER NOT NULL DEFAULT 0, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL,
     user_id TEXT, type TEXT NOT NULL, text TEXT NOT NULL, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS password_resets (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
     token_hash TEXT NOT NULL UNIQUE, expires_at BIGINT NOT NULL, used_at BIGINT, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS auth_attempts (id TEXT PRIMARY KEY, attempt_key TEXT NOT NULL,
     created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS subscriptions (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL,
     customer_id TEXT, plan TEXT NOT NULL DEFAULT 'starter', status TEXT NOT NULL DEFAULT 'active',
     current_period_end BIGINT, updated_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS billing_events (id TEXT PRIMARY KEY, event_type TEXT NOT NULL,
     workspace_id TEXT, payload TEXT NOT NULL DEFAULT '', processed_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS support_messages (id TEXT PRIMARY KEY, name TEXT NOT NULL,
     email TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', message TEXT NOT NULL,
     ip_hash TEXT, status TEXT NOT NULL DEFAULT 'new', created_at BIGINT NOT NULL)`
];
/* Idempotent column migrations for workspaces created before billing.
   Each is attempted and "already exists" errors are ignored (works on both
   Postgres and the sqlite test DB, which lacks ADD COLUMN IF NOT EXISTS). */
const MIGRATIONS = [
  "ALTER TABLE workspaces ADD COLUMN plan TEXT NOT NULL DEFAULT 'starter'",
  "ALTER TABLE workspaces ADD COLUMN plan_status TEXT NOT NULL DEFAULT 'active'",
  'ALTER TABLE workspaces ADD COLUMN paddle_customer_id TEXT',
  'ALTER TABLE workspaces ADD COLUMN paddle_subscription_id TEXT',
  'ALTER TABLE workspaces ADD COLUMN current_period_end BIGINT',
  "ALTER TABLE tasks ADD COLUMN repeat TEXT NOT NULL DEFAULT 'none'",
  'ALTER TABLE notifications ADD COLUMN dedupe_key TEXT',
  'ALTER TABLE activity ADD COLUMN task_id TEXT'
];
const INDEXES = [
  'CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_idx ON notifications (dedupe_key)',
  'CREATE INDEX IF NOT EXISTS subtasks_task_idx ON subtasks (workspace_id, task_id, position)'
];
let schemaPromise = null;
function ensureSchema(){
  if(!schemaPromise){
    schemaPromise = (async () => {
      for(const stmt of SCHEMA) await sql(stmt);
      for(const stmt of MIGRATIONS){ try{ await sql(stmt); }catch(e){ /* column exists */ } }
      for(const stmt of INDEXES){ try{ await sql(stmt); }catch(e){ /* index exists */ } }
    })()
      .catch(e => { schemaPromise = null; throw e; });
  }
  return schemaPromise;
}

/* ---------- HTTP plumbing ---------- */
function send(res, status, obj, extraHeaders){
  res.writeHead(status, Object.assign(
    { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, extraHeaders || {}));
  res.end(JSON.stringify(obj));
}
function readBody(req){
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; if(data.length > 512 * 1024) req.destroy(); });
    req.on('end', () => {
      if(!data) return resolve({});
      try{ resolve(JSON.parse(data)); }catch(e){ resolve({}); }
    });
    req.on('error', reject);
  });
}
function readRawBody(req){
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if(size > 1024 * 1024){ req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function parseCookies(req){
  const out = {};
  String(req.headers.cookie || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if(i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
const SESSION_COOKIE = 'taskgo_session';
const SESSION_MS = 30 * 24 * 3600 * 1000;
function sessionCookie(token, maxAgeSec){
  return SESSION_COOKIE + '=' + encodeURIComponent(token) +
    '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + maxAgeSec;
}
async function createSession(userId){
  const token = randomToken(32);
  const now = Date.now();
  await sql('INSERT INTO sessions (id,user_id,token_hash,expires_at,created_at) VALUES ($1,$2,$3,$4,$5)',
    [uid('s'), userId, sha256(token), now + SESSION_MS, now]);
  return token;
}
async function currentUser(req){
  const token = parseCookies(req)[SESSION_COOKIE];
  if(!token) return null;
  const rows = await sql(
    `SELECT u.id,u.name,u.email FROM sessions s JOIN users u ON u.id=s.user_id
     WHERE s.token_hash=$1 AND s.expires_at>$2`, [sha256(token), Date.now()]);
  return rows[0] || null;
}
async function userWorkspaces(userId){
  return sql(
    `SELECT w.id,w.name,w.plan,w.plan_status,m.role FROM members m JOIN workspaces w ON w.id=m.workspace_id
     WHERE m.user_id=$1 ORDER BY m.joined_at ASC`, [userId]);
}
/* Resolve + authorize workspace: requested id or the user's first workspace. */
async function requireWorkspace(req, res, requestedId){
  const user = await currentUser(req);
  if(!user){ send(res, 401, { error: 'not_signed_in' }); return null; }
  const spaces = await userWorkspaces(user.id);
  if(!spaces.length){ send(res, 403, { error: 'no_workspace' }); return null; }
  const ws = requestedId ? spaces.find(w => w.id === requestedId) : spaces[0];
  if(!ws){ send(res, 403, { error: 'not_a_member' }); return null; }
  return { user, workspace: ws, workspaces: spaces };
}
async function logActivity(workspaceId, userId, type, text, taskId){
  try{
    await sql('INSERT INTO activity (id,workspace_id,user_id,type,text,created_at,task_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [uid('a'), workspaceId, userId || null, type, String(text).slice(0, 300), Date.now(), taskId || null]);
  }catch(e){ /* activity must never break the main action */ }
}
async function notify(workspaceId, userId, type, text, taskId, dedupeKey){
  if(!userId) return false;
  try{
    await sql(`INSERT INTO notifications (id,workspace_id,user_id,type,text,task_id,is_read,created_at,dedupe_key)
               VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8)`,
      [uid('n'), workspaceId, userId, type, String(text).slice(0, 300), taskId || null, Date.now(), dedupeKey || null]);
    return true;
  }catch(e){ return false; /* duplicate dedupe_key or best-effort failure */ }
}
async function rateLimited(key){
  const since = Date.now() - 15 * 60 * 1000;
  const rows = await sql(
    'SELECT COUNT(*) AS c FROM auth_attempts WHERE attempt_key=$1 AND created_at>$2', [key, since]);
  return Number(rows[0] && rows[0].c) >= 10;
}
async function recordAttempt(key){
  await sql('INSERT INTO auth_attempts (id,attempt_key,created_at) VALUES ($1,$2,$3)',
    [uid('r'), key, Date.now()]);
}
function clientIp(req){
  return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
}
function taskRowToClient(r){
  let tags = [];
  try{ tags = JSON.parse(r.tags || '[]'); }catch(e){}
  return {
    id: r.id, title: r.title, desc: r.descr || '', status: r.status,
    priority: r.priority, due: r.due || null, tags,
    repeat: REPEATS.includes(r.repeat) ? r.repeat : 'none',
    subtasks: [],
    assignee: r.assignee || '', assigneeId: r.assignee_id || null,
    createdAt: Number(r.created_at),
    completedAt: r.completed_at ? Number(r.completed_at) : null
  };
}
async function attachSubtasks(workspaceId, tasks){
  if(!tasks.length) return tasks;
  const rows = await sql(
    `SELECT id,task_id,title,done,position FROM subtasks
     WHERE workspace_id=$1 ORDER BY position ASC, created_at ASC`, [workspaceId]);
  const byTask = {};
  rows.forEach(r => {
    (byTask[r.task_id] = byTask[r.task_id] || []).push({
      id: r.id, title: r.title, done: !!Number(r.done), position: Number(r.position)
    });
  });
  tasks.forEach(t => { t.subtasks = byTask[t.id] || []; });
  return tasks;
}
async function replaceSubtasks(workspaceId, taskId, list){
  await sql('DELETE FROM subtasks WHERE workspace_id=$1 AND task_id=$2', [workspaceId, taskId]);
  const now = Date.now();
  const clean = (Array.isArray(list) ? list : []).slice(0, 50);
  for(let i = 0; i < clean.length; i++){
    const title = cleanStr(clean[i] && clean[i].title, 140);
    if(!title) continue;
    const id = cleanStr(clean[i].id, 64) || uid('st');
    if(!/^[A-Za-z0-9_-]+$/.test(id)) continue;
    await sql(`INSERT INTO subtasks (id,workspace_id,task_id,title,done,position,created_at,updated_at)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
               ON CONFLICT (workspace_id,id) DO UPDATE SET task_id=$3,title=$4,done=$5,position=$6,updated_at=$8`,
      [id, workspaceId, taskId, title, clean[i].done ? 1 : 0, i, now, now]);
  }
}
async function upsertTask(workspaceId, userId, task){
  const now = Date.now();
  const existing = await sql('SELECT status,assignee_id,repeat,due FROM tasks WHERE workspace_id=$1 AND id=$2',
    [workspaceId, task.id]);
  await sql(
    `INSERT INTO tasks (id,workspace_id,title,descr,status,priority,due,tags,assignee,assignee_id,
       created_by,created_at,completed_at,updated_at,repeat)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     ON CONFLICT (workspace_id,id) DO UPDATE SET title=$3,descr=$4,status=$5,priority=$6,
       due=$7,tags=$8,assignee=$9,assignee_id=$10,completed_at=$13,updated_at=$14,repeat=$15`,
    [task.id, workspaceId, task.title, task.desc, task.status, task.priority, task.due,
     JSON.stringify(task.tags), task.assignee, task.assigneeId, userId,
     task.createdAt, task.completedAt, now, task.repeat || 'none']);
  const isNew = !existing.length;
  const type = isNew ? 'create'
    : (task.status === 'done' && existing[0].status !== 'done') ? 'complete'
    : (existing[0].status !== task.status) ? 'move' : 'edit';
  await logActivity(workspaceId, userId, type,
    (type === 'create' ? 'Created "' : type === 'complete' ? 'Completed "'
      : type === 'move' ? 'Moved "' : 'Edited "') + task.title + '"', task.id);
  if(task.assigneeId && task.assigneeId !== userId &&
     (isNew || existing[0].assignee_id !== task.assigneeId)){
    await notify(workspaceId, task.assigneeId, 'assigned',
      'You were assigned "' + task.title + '"', task.id);
  }
  let spawned = null;
  if(!isNew && existing[0].status !== 'done' && task.status === 'done' &&
     task.repeat && task.repeat !== 'none' && task.due){
    const nextDue = nextRecurringDue(task.due, task.repeat);
    if(nextDue){
      spawned = Object.assign({}, task, {
        id: uid('t'), status: 'todo', due: nextDue,
        createdAt: now, completedAt: null
      });
      await sql(
        `INSERT INTO tasks (id,workspace_id,title,descr,status,priority,due,tags,assignee,assignee_id,
           created_by,created_at,completed_at,updated_at,repeat)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [spawned.id, workspaceId, spawned.title, spawned.desc, spawned.status,
         spawned.priority, spawned.due, JSON.stringify(spawned.tags), spawned.assignee,
         spawned.assigneeId, userId, spawned.createdAt, null, now, spawned.repeat]);
      const subs = await sql(
        'SELECT title,position FROM subtasks WHERE workspace_id=$1 AND task_id=$2 ORDER BY position ASC',
        [workspaceId, task.id]);
      for(const sub of subs){
        await sql(`INSERT INTO subtasks (id,workspace_id,task_id,title,done,position,created_at,updated_at)
                   VALUES ($1,$2,$3,$4,0,$5,$6,$7)`,
          [uid('st'), workspaceId, spawned.id, sub.title, Number(sub.position), now, now]);
      }
      await logActivity(workspaceId, userId, 'create',
        'Created next occurrence of "' + task.title + '"', spawned.id);
    }
  }
  return { isNew, spawned };
}

/* ---------- route handlers ---------- */
async function handleAuth(req, res, url){
  const action = url.searchParams.get('action') || '';
  if(req.method === 'GET' && action === 'me'){
    const user = await currentUser(req);
    if(!user) return send(res, 401, { error: 'not_signed_in', cloudConfigured: true });
    const workspaces = await userWorkspaces(user.id);
    return send(res, 200, { user, workspaces, cloudConfigured: true });
  }
  if(req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
  const body = await readBody(req);

  if(action === 'signup'){
    const name = cleanStr(body.name, 80);
    const email = cleanStr(body.email, 254).toLowerCase();
    const password = String(body.password || '');
    if(!name) return send(res, 400, { error: 'name_required' });
    if(!validEmail(email)) return send(res, 400, { error: 'invalid_email' });
    if(password.length < 8) return send(res, 400, { error: 'password_too_short' });
    if(await rateLimited('signup:' + clientIp(req)))
      return send(res, 429, { error: 'too_many_attempts' });
    await recordAttempt('signup:' + clientIp(req));
    const existing = await sql('SELECT id FROM users WHERE email=$1', [email]);
    if(existing.length) return send(res, 409, { error: 'email_taken' });
    const now = Date.now();
    const userId = uid('u'), workspaceId = uid('w');
    const wsName = cleanStr(body.workspaceName, 80) || (name.split(/\s+/)[0] + "'s workspace");
    await sql('INSERT INTO users (id,name,email,password_hash,created_at) VALUES ($1,$2,$3,$4,$5)',
      [userId, name, email, hashPassword(password), now]);
    await sql('INSERT INTO workspaces (id,name,owner_id,created_at) VALUES ($1,$2,$3,$4)',
      [workspaceId, wsName, userId, now]);
    await sql('INSERT INTO members (workspace_id,user_id,role,joined_at) VALUES ($1,$2,$3,$4)',
      [workspaceId, userId, 'owner', now]);
    const token = await createSession(userId);
    return send(res, 201, {
      user: { id: userId, name, email },
      workspaces: [{ id: workspaceId, name: wsName, role: 'owner' }]
    }, { 'Set-Cookie': sessionCookie(token, SESSION_MS / 1000) });
  }

  if(action === 'login'){
    const email = cleanStr(body.email, 254).toLowerCase();
    const password = String(body.password || '');
    const key = 'login:' + email + ':' + clientIp(req);
    if(await rateLimited(key)) return send(res, 429, { error: 'too_many_attempts' });
    const rows = await sql('SELECT id,name,email,password_hash FROM users WHERE email=$1', [email]);
    const user = rows[0];
    /* Verify against a dummy hash when user is missing: no enumeration, similar timing. */
    const ok = verifyPassword(password, user ? user.password_hash : hashPassword('dummy-password'));
    if(!user || !ok){
      await recordAttempt(key);
      return send(res, 401, { error: 'invalid_credentials' });
    }
    const token = await createSession(user.id);
    const workspaces = await userWorkspaces(user.id);
    return send(res, 200, {
      user: { id: user.id, name: user.name, email: user.email }, workspaces
    }, { 'Set-Cookie': sessionCookie(token, SESSION_MS / 1000) });
  }

  if(action === 'logout'){
    const token = parseCookies(req)[SESSION_COOKIE];
    if(token) await sql('DELETE FROM sessions WHERE token_hash=$1', [sha256(token)]);
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
  }

  if(action === 'reset-request'){
    const email = cleanStr(body.email, 254).toLowerCase();
    const key = 'reset:' + email + ':' + clientIp(req);
    if(!(await rateLimited(key))){
      await recordAttempt(key);
      const rows = validEmail(email)
        ? await sql('SELECT id FROM users WHERE email=$1', [email]) : [];
      if(rows.length){
        await sql(`INSERT INTO password_resets (id,user_id,token_hash,expires_at,used_at,created_at)
                   VALUES ($1,$2,$3,$4,NULL,$5)`,
          [uid('pr'), rows[0].id, sha256(randomToken(32)), Date.now() + 3600 * 1000, Date.now()]);
        /* No mail provider configured yet: token is stored hashed but cannot be
           delivered. The UI says reset email is not available yet. */
      }
    }
    return send(res, 200, { ok: true, emailConfigured: false });
  }

  if(action === 'reset'){
    const token = String(body.token || '');
    const password = String(body.password || '');
    if(password.length < 8) return send(res, 400, { error: 'password_too_short' });
    const rows = await sql(
      `SELECT id,user_id FROM password_resets
       WHERE token_hash=$1 AND expires_at>$2 AND used_at IS NULL`, [sha256(token), Date.now()]);
    if(!rows.length) return send(res, 400, { error: 'invalid_token' });
    await sql('UPDATE users SET password_hash=$1 WHERE id=$2',
      [hashPassword(password), rows[0].user_id]);
    await sql('UPDATE password_resets SET used_at=$1 WHERE id=$2', [Date.now(), rows[0].id]);
    await sql('DELETE FROM sessions WHERE user_id=$1', [rows[0].user_id]);
    return send(res, 200, { ok: true });
  }

  return send(res, 400, { error: 'unknown_action' });
}

async function handleTasks(req, res, url){
  const action = url.searchParams.get('action') || '';
  const ctx = await requireWorkspace(req, res, url.searchParams.get('workspaceId'));
  if(!ctx) return;
  const wsId = ctx.workspace.id;

  if(req.method === 'GET' && action === 'activity'){
    const rows = await sql(
      `SELECT a.type,a.text,a.created_at,u.name AS user_name FROM activity a
       LEFT JOIN users u ON u.id=a.user_id
       WHERE a.workspace_id=$1 ORDER BY a.created_at DESC LIMIT 50`, [wsId]);
    return send(res, 200, { activity: rows.map(r => ({
      type: r.type, text: r.text, at: Number(r.created_at), userName: r.user_name || null })) });
  }
  if(req.method === 'GET'){
    const rows = await sql(
      'SELECT * FROM tasks WHERE workspace_id=$1 ORDER BY created_at ASC', [wsId]);
    const tasks = await attachSubtasks(wsId, rows.map(taskRowToClient));
    return send(res, 200, { tasks, workspace: ctx.workspace });
  }
  if(req.method === 'POST' && action === 'import'){
    const body = await readBody(req);
    const list = Array.isArray(body.tasks) ? body.tasks.slice(0, 500) : [];
    let imported = 0;
    for(const item of list){
      const v = validateTask(item);
      if(v.task){
        await upsertTask(wsId, ctx.user.id, v.task);
        if(Array.isArray(item.subtasks)) await replaceSubtasks(wsId, v.task.id, item.subtasks);
        imported++;
      }
    }
    return send(res, 200, { ok: true, imported });
  }
  if(req.method === 'POST' || req.method === 'PUT'){
    const body = await readBody(req);
    const v = validateTask(body.task || body);
    if(v.error) return send(res, 400, { error: v.error });
    if(v.task.assigneeId){
      const m = await sql('SELECT user_id FROM members WHERE workspace_id=$1 AND user_id=$2',
        [wsId, v.task.assigneeId]);
      if(!m.length) v.task.assigneeId = null;
    }
    const result = await upsertTask(wsId, ctx.user.id, v.task);
    const withSubs = await attachSubtasks(wsId, [Object.assign({}, v.task)]);
    return send(res, result.isNew ? 201 : 200,
      { ok: true, task: withSubs[0], spawned: result.spawned });
  }
  if(req.method === 'DELETE'){
    const id = cleanStr(url.searchParams.get('id'), 64);
    if(!id) return send(res, 400, { error: 'id_required' });
    const rows = await sql('SELECT title FROM tasks WHERE workspace_id=$1 AND id=$2', [wsId, id]);
    await sql('DELETE FROM subtasks WHERE workspace_id=$1 AND task_id=$2', [wsId, id]);
    await sql('DELETE FROM comments WHERE workspace_id=$1 AND task_id=$2', [wsId, id]);
    await sql('DELETE FROM tasks WHERE workspace_id=$1 AND id=$2', [wsId, id]);
    if(rows.length) await logActivity(wsId, ctx.user.id, 'delete', 'Deleted "' + rows[0].title + '"', id);
    return send(res, 200, { ok: true });
  }
  return send(res, 405, { error: 'method_not_allowed' });
}

async function handleMembers(req, res, url){
  const ctx = await requireWorkspace(req, res, url.searchParams.get('workspaceId'));
  if(!ctx) return;
  const rows = await sql(
    `SELECT u.id,u.name,u.email,m.role FROM members m JOIN users u ON u.id=m.user_id
     WHERE m.workspace_id=$1 ORDER BY m.joined_at ASC`, [ctx.workspace.id]);
  return send(res, 200, {
    workspace: ctx.workspace,
    members: rows.map(r => ({ id: r.id, name: r.name, email: r.email,
      role: r.role, initials: initialsOf(r.name) }))
  });
}

async function handleInvites(req, res, url){
  const action = url.searchParams.get('action') || '';
  if(req.method === 'GET'){
    const token = String(url.searchParams.get('token') || '');
    const rows = await sql(
      `SELECT w.name AS workspace_name,u.name AS inviter_name,i.expires_at,i.used_at
       FROM invites i JOIN workspaces w ON w.id=i.workspace_id
       JOIN users u ON u.id=i.created_by WHERE i.token_hash=$1`, [sha256(token)]);
    const inv = rows[0];
    if(!inv || inv.used_at || Number(inv.expires_at) < Date.now())
      return send(res, 404, { error: 'invite_invalid' });
    return send(res, 200, { workspaceName: inv.workspace_name, inviterName: inv.inviter_name });
  }
  if(req.method === 'POST' && action === 'accept'){
    const user = await currentUser(req);
    if(!user) return send(res, 401, { error: 'not_signed_in' });
    const body = await readBody(req);
    const rows = await sql(
      `SELECT id,workspace_id,role,expires_at,used_at FROM invites WHERE token_hash=$1`,
      [sha256(String(body.token || ''))]);
    const inv = rows[0];
    if(!inv || inv.used_at || Number(inv.expires_at) < Date.now())
      return send(res, 404, { error: 'invite_invalid' });
    const already = await sql('SELECT user_id FROM members WHERE workspace_id=$1 AND user_id=$2',
      [inv.workspace_id, user.id]);
    if(!already.length){
      const cap = await memberCapacity(inv.workspace_id, 1, false);
      if(!cap.ok) return planLimitResponse(res, cap.info);
      await sql('INSERT INTO members (workspace_id,user_id,role,joined_at) VALUES ($1,$2,$3,$4)',
        [inv.workspace_id, user.id, inv.role, Date.now()]);
    }
    await sql('UPDATE invites SET used_at=$1 WHERE id=$2', [Date.now(), inv.id]);
    const workspaces = await userWorkspaces(user.id);
    await logActivity(inv.workspace_id, user.id, 'edit', user.name + ' joined the workspace');
    return send(res, 200, { ok: true, workspaces });
  }
  if(req.method === 'POST'){
    const ctx = await requireWorkspace(req, res, url.searchParams.get('workspaceId'));
    if(!ctx) return;
    if(ctx.workspace.role !== 'owner' && ctx.workspace.role !== 'admin')
      return send(res, 403, { error: 'admin_only' });
    const cap = await memberCapacity(ctx.workspace.id, 1, true);
    if(!cap.ok) return planLimitResponse(res, cap.info);
    const body = await readBody(req);
    const role = body.role === 'admin' ? 'admin' : 'member';
    const email = validEmail(body.email || '') ? cleanStr(body.email, 254).toLowerCase() : null;
    const token = randomToken(32);
    const now = Date.now();
    await sql(`INSERT INTO invites (id,workspace_id,email,role,token_hash,created_by,expires_at,used_at,created_at)
               VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8)`,
      [uid('inv'), ctx.workspace.id, email, role, sha256(token), ctx.user.id,
       now + 7 * 24 * 3600 * 1000, now]);
    return send(res, 201, { ok: true, invitePath: '/app.html?invite=' + token, expiresInDays: 7 });
  }
  return send(res, 405, { error: 'method_not_allowed' });
}

async function handleComments(req, res, url){
  const ctx = await requireWorkspace(req, res, url.searchParams.get('workspaceId'));
  if(!ctx) return;
  const wsId = ctx.workspace.id;
  if(req.method === 'GET'){
    const taskId = cleanStr(url.searchParams.get('taskId'), 64);
    if(!taskId) return send(res, 400, { error: 'task_id_required' });
    const rows = await sql(
      `SELECT c.id,c.body,c.created_at,u.name AS user_name,u.id AS user_id
       FROM comments c JOIN users u ON u.id=c.user_id
       WHERE c.workspace_id=$1 AND c.task_id=$2 ORDER BY c.created_at ASC LIMIT 200`,
      [wsId, taskId]);
    const act = await sql(
      `SELECT a.type,a.text,a.created_at,u.name AS user_name FROM activity a
       LEFT JOIN users u ON u.id=a.user_id
       WHERE a.workspace_id=$1 AND a.task_id=$2 ORDER BY a.created_at DESC LIMIT 30`,
      [wsId, taskId]);
    return send(res, 200, {
      comments: rows.map(r => ({
        id: r.id, body: r.body, at: Number(r.created_at),
        userName: r.user_name, userId: r.user_id, initials: initialsOf(r.user_name) })),
      activity: act.map(r => ({ type: r.type, text: r.text,
        at: Number(r.created_at), userName: r.user_name || null }))
    });
  }
  if(req.method === 'POST'){
    const body = await readBody(req);
    const taskId = cleanStr(body.taskId, 64);
    const text = cleanStr(body.body, 1000);
    if(!taskId || !text) return send(res, 400, { error: 'task_and_body_required' });
    const task = await sql('SELECT title,created_by FROM tasks WHERE workspace_id=$1 AND id=$2',
      [wsId, taskId]);
    if(!task.length) return send(res, 404, { error: 'task_not_found' });
    const id = uid('c'), now = Date.now();
    await sql(`INSERT INTO comments (id,workspace_id,task_id,user_id,body,created_at)
               VALUES ($1,$2,$3,$4,$5,$6)`, [id, wsId, taskId, ctx.user.id, text, now]);
    await logActivity(wsId, ctx.user.id, 'edit',
      'Commented on "' + task[0].title + '"', taskId);
    /* Notify @FirstName mentions + task creator (not self). */
    const members = await sql(
      `SELECT u.id,u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1`,
      [wsId]);
    const mentioned = new Set();
    members.forEach(m => {
      const first = String(m.name).trim().split(/\s+/)[0];
      if(first && new RegExp('@' + first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(text))
        mentioned.add(m.id);
    });
    if(task[0].created_by) mentioned.add(task[0].created_by);
    for(const uidTo of mentioned){
      if(uidTo !== ctx.user.id)
        await notify(wsId, uidTo, 'comment',
          ctx.user.name + ' commented on "' + task[0].title + '"', taskId);
    }
    return send(res, 201, { ok: true, comment: {
      id, body: text, at: now, userName: ctx.user.name,
      userId: ctx.user.id, initials: initialsOf(ctx.user.name) } });
  }
  return send(res, 405, { error: 'method_not_allowed' });
}

async function handleNotifications(req, res, url){
  const user = await currentUser(req);
  if(!user) return send(res, 401, { error: 'not_signed_in' });
  if(req.method === 'GET'){
    await generateDueReminders(user.id, url.searchParams.get('today'));
    const rows = await sql(
      `SELECT id,workspace_id,type,text,task_id,is_read,created_at FROM notifications
       WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50`, [user.id]);
    const unread = rows.filter(r => !Number(r.is_read)).length;
    return send(res, 200, { unread, notifications: rows.map(r => ({
      id: r.id, workspaceId: r.workspace_id, type: r.type, text: r.text,
      taskId: r.task_id, read: !!Number(r.is_read), at: Number(r.created_at) })) });
  }
  if(req.method === 'POST'){
    const body = await readBody(req);
    if(body.id){
      await sql('UPDATE notifications SET is_read=1 WHERE id=$1 AND user_id=$2',
        [cleanStr(body.id, 64), user.id]);
    }else{
      await sql('UPDATE notifications SET is_read=1 WHERE user_id=$1', [user.id]);
    }
    return send(res, 200, { ok: true });
  }
  return send(res, 405, { error: 'method_not_allowed' });
}



/* ---------- subtasks ---------- */
async function handleSubtasks(req, res, url){
  const ctx = await requireWorkspace(req, res, url.searchParams.get('workspaceId'));
  if(!ctx) return;
  const wsId = ctx.workspace.id;
  if(req.method === 'GET'){
    const taskId = cleanStr(url.searchParams.get('taskId'), 64);
    if(!taskId) return send(res, 400, { error: 'task_id_required' });
    const rows = await sql(
      `SELECT id,title,done,position FROM subtasks
       WHERE workspace_id=$1 AND task_id=$2 ORDER BY position ASC, created_at ASC`,
      [wsId, taskId]);
    return send(res, 200, { subtasks: rows.map(r => ({
      id: r.id, title: r.title, done: !!Number(r.done), position: Number(r.position) })) });
  }
  if(req.method === 'POST'){
    const body = await readBody(req);
    const taskId = cleanStr(body.taskId, 64);
    const title = cleanStr(body.title, 140);
    if(!taskId || !title) return send(res, 400, { error: 'task_and_title_required' });
    const task = await sql('SELECT title FROM tasks WHERE workspace_id=$1 AND id=$2', [wsId, taskId]);
    if(!task.length) return send(res, 404, { error: 'task_not_found' });
    const posRows = await sql(
      'SELECT COALESCE(MAX(position),-1) AS p FROM subtasks WHERE workspace_id=$1 AND task_id=$2',
      [wsId, taskId]);
    const now = Date.now();
    const sub = { id: uid('st'), title, done: false,
      position: Number(posRows[0].p) + 1 };
    await sql(`INSERT INTO subtasks (id,workspace_id,task_id,title,done,position,created_at,updated_at)
               VALUES ($1,$2,$3,$4,0,$5,$6,$7)`,
      [sub.id, wsId, taskId, title, sub.position, now, now]);
    await logActivity(wsId, ctx.user.id, 'edit',
      'Added subtask "' + title + '" to "' + task[0].title + '"', taskId);
    return send(res, 201, { ok: true, subtask: sub });
  }
  if(req.method === 'PUT'){
    const body = await readBody(req);
    const id = cleanStr(body.id, 64);
    if(!id) return send(res, 400, { error: 'id_required' });
    const rows = await sql(
      'SELECT id,task_id,title,done,position FROM subtasks WHERE workspace_id=$1 AND id=$2',
      [wsId, id]);
    if(!rows.length) return send(res, 404, { error: 'subtask_not_found' });
    const cur = rows[0];
    const title = body.title != null ? cleanStr(body.title, 140) : cur.title;
    if(!title) return send(res, 400, { error: 'title_required' });
    const done = body.done != null ? (body.done ? 1 : 0) : Number(cur.done);
    let position = Number(cur.position);
    if(Number.isFinite(body.position)) position = Math.max(0, Math.min(999, Math.floor(body.position)));
    await sql(`UPDATE subtasks SET title=$1,done=$2,position=$3,updated_at=$4
               WHERE workspace_id=$5 AND id=$6`,
      [title, done, position, Date.now(), wsId, id]);
    if(body.done != null && !!done !== !!Number(cur.done)){
      await logActivity(wsId, ctx.user.id, done ? 'complete' : 'edit',
        (done ? 'Completed subtask "' : 'Reopened subtask "') + title + '"', cur.task_id);
    }
    return send(res, 200, { ok: true, subtask: {
      id, title, done: !!done, position } });
  }
  if(req.method === 'DELETE'){
    const id = cleanStr(url.searchParams.get('id'), 64);
    if(!id) return send(res, 400, { error: 'id_required' });
    const rows = await sql(
      'SELECT task_id,title FROM subtasks WHERE workspace_id=$1 AND id=$2', [wsId, id]);
    await sql('DELETE FROM subtasks WHERE workspace_id=$1 AND id=$2', [wsId, id]);
    if(rows.length) await logActivity(wsId, ctx.user.id, 'delete',
      'Deleted subtask "' + rows[0].title + '"', rows[0].task_id);
    return send(res, 200, { ok: true });
  }
  return send(res, 405, { error: 'method_not_allowed' });
}

/* ---------- board templates ---------- */
const TEMPLATES = [
  { id:'agency', name:'Agency client work', icon:'briefcase',
    blurb:'Kickoff to delivery for a client project.',
    tasks:[
      {title:'Client kickoff call', status:'todo', priority:'high', dueIn:1, tags:['client'],
       subtasks:['Share agenda','Confirm goals and deadline','Agree review checkpoints']},
      {title:'Collect brand assets and access', status:'todo', priority:'medium', dueIn:2, tags:['client']},
      {title:'First draft for internal review', status:'process', priority:'high', dueIn:5, tags:['draft'],
       subtasks:['Draft','Internal check','Polish']},
      {title:'Client review round', status:'review', priority:'medium', dueIn:8, tags:['client','review']},
      {title:'Final delivery and handover notes', status:'todo', priority:'medium', dueIn:12, tags:['delivery']}
    ]},
  { id:'launch', name:'Product launch', icon:'rocket',
    blurb:'Ship a release without missing the basics.',
    tasks:[
      {title:'Freeze scope for launch', status:'process', priority:'high', dueIn:1, tags:['launch']},
      {title:'Final QA pass', status:'todo', priority:'high', dueIn:3, tags:['qa'],
       subtasks:['Happy path','Edge cases','Phone check']},
      {title:'Landing page and pricing check', status:'review', priority:'medium', dueIn:4, tags:['marketing']},
      {title:'Announcement post', status:'todo', priority:'medium', dueIn:6, tags:['marketing']},
      {title:'Monitor feedback after launch', status:'todo', priority:'medium', dueIn:9, tags:['support']}
    ]},
  { id:'content', name:'Content calendar', icon:'calendar',
    blurb:'Plan, draft and publish on a steady rhythm.',
    tasks:[
      {title:'Pick this week\u2019s topics', status:'process', priority:'medium', dueIn:1, tags:['content']},
      {title:'Draft post 1', status:'todo', priority:'high', dueIn:2, tags:['draft'],
       subtasks:['Outline','Write','Add visuals']},
      {title:'Draft post 2', status:'todo', priority:'medium', dueIn:4, tags:['draft']},
      {title:'Review and schedule posts', status:'review', priority:'medium', dueIn:5, tags:['review']},
      {title:'Check results and note learnings', status:'todo', priority:'low', dueIn:9, tags:['review']}
    ]},
  { id:'hiring', name:'Hiring pipeline', icon:'users',
    blurb:'From job post to signed offer.',
    tasks:[
      {title:'Write and publish job post', status:'process', priority:'high', dueIn:1, tags:['hiring']},
      {title:'Shortlist applicants', status:'todo', priority:'high', dueIn:5, tags:['hiring'],
       subtasks:['Screen CVs','Pick top 5','Send replies']},
      {title:'First interviews', status:'todo', priority:'medium', dueIn:8, tags:['interview']},
      {title:'Final interview and decision', status:'review', priority:'high', dueIn:12, tags:['interview']},
      {title:'Send offer and onboarding plan', status:'todo', priority:'medium', dueIn:15, tags:['offer']}
    ]},
  { id:'personal', name:'Personal week', icon:'sun',
    blurb:'A calm plan for your own week.',
    tasks:[
      {title:'Plan the week\u2019s top 3', status:'process', priority:'high', dueIn:0, tags:['personal']},
      {title:'Clear inbox and messages', status:'todo', priority:'medium', dueIn:1, tags:['admin'], repeat:'weekly'},
      {title:'Exercise session', status:'todo', priority:'medium', dueIn:2, tags:['health'], repeat:'weekly'},
      {title:'Review money and bills', status:'todo', priority:'medium', dueIn:5, tags:['money']},
      {title:'Weekly review', status:'todo', priority:'low', dueIn:7, tags:['personal'], repeat:'weekly',
       subtasks:['What went well','What to change','Next week top 3']}
    ]}
];
function publicTemplates(){
  return TEMPLATES.map(t => ({ id:t.id, name:t.name, blurb:t.blurb, icon:t.icon,
    taskCount:t.tasks.length }));
}
async function handleTemplates(req, res, url){
  const ctx = await requireWorkspace(req, res, url.searchParams.get('workspaceId'));
  if(!ctx) return;
  if(req.method === 'GET') return send(res, 200, { templates: publicTemplates() });
  if(req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
  const body = await readBody(req);
  const tpl = TEMPLATES.find(t => t.id === cleanStr(body.templateId, 40));
  if(!tpl) return send(res, 400, { error: 'unknown_template' });
  const today = /^\d{4}-\d{2}-\d{2}$/.test(body.today || '')
    ? body.today : new Date().toISOString().slice(0,10);
  const created = [];
  for(const item of tpl.tasks){
    const v = validateTask({
      title:item.title, status:item.status, priority:item.priority,
      due:addDaysStr(today, item.dueIn || 0), tags:item.tags || [],
      repeat:item.repeat || 'none',
      assignee:initialsOf(ctx.user.name), assigneeId:ctx.user.id
    });
    if(!v.task) continue;
    await upsertTask(ctx.workspace.id, ctx.user.id, v.task);
    if(Array.isArray(item.subtasks) && item.subtasks.length){
      await replaceSubtasks(ctx.workspace.id, v.task.id,
        item.subtasks.map(title => ({ title })));
    }
    created.push(v.task.id);
  }
  await logActivity(ctx.workspace.id, ctx.user.id, 'create',
    'Applied the "' + tpl.name + '" template (' + created.length + ' tasks)');
  return send(res, 201, { ok:true, template:tpl.id, created:created.length, taskIds:created });
}

/* ---------- due reminders (deduped per user/task/day) ---------- */
async function generateDueReminders(userId, clientToday){
  const today = /^\d{4}-\d{2}-\d{2}$/.test(clientToday || '')
    ? clientToday : new Date().toISOString().slice(0,10);
  const tomorrow = addDaysStr(today, 1);
  const rows = await sql(
    `SELECT t.id,t.workspace_id,t.title,t.due FROM tasks t
     JOIN members m ON m.workspace_id=t.workspace_id AND m.user_id=$1
     WHERE t.assignee_id=$1 AND t.status<>'done' AND t.due IS NOT NULL AND t.due<=$2
     ORDER BY t.due ASC LIMIT 100`, [userId, tomorrow]);
  let created = 0;
  for(const t of rows){
    const bucket = t.due < today ? 'overdue' : (t.due === today ? 'today' : 'tomorrow');
    const text = bucket === 'overdue' ? 'Overdue: "' + t.title + '" was due ' + t.due
      : bucket === 'today' ? 'Due today: "' + t.title + '"'
      : 'Due tomorrow: "' + t.title + '"';
    const made = await notify(t.workspace_id, userId, 'reminder', text, t.id,
      'reminder:' + userId + ':' + t.id + ':' + t.due + ':' + bucket + ':' + today);
    if(made) created++;
  }
  return created;
}

/* ---------- billing ---------- */
async function workspaceBilling(workspaceId){
  const rows = await sql(
    `SELECT id,name,plan,plan_status,paddle_customer_id,paddle_subscription_id,
            current_period_end FROM workspaces WHERE id=$1`, [workspaceId]);
  if(!rows.length) return null;
  const w = rows[0];
  const memberRows = await sql(
    'SELECT COUNT(*) AS c FROM members WHERE workspace_id=$1', [workspaceId]);
  const taskRows = await sql(
    'SELECT COUNT(*) AS c FROM tasks WHERE workspace_id=$1', [workspaceId]);
  const inviteRows = await sql(
    `SELECT COUNT(*) AS c FROM invites
     WHERE workspace_id=$1 AND used_at IS NULL AND expires_at>$2`,
    [workspaceId, Date.now()]);
  const planId = normalizePlan(w.plan);
  return {
    workspaceId: w.id, workspaceName: w.name,
    plan: planId, planStatus: w.plan_status || 'active',
    billingCustomerId: w.paddle_customer_id || null,
    billingSubscriptionId: w.paddle_subscription_id || null,
    currentPeriodEnd: w.current_period_end ? Number(w.current_period_end) : null,
    usage: {
      members: Number(memberRows[0].c),
      tasks: Number(taskRows[0].c),
      pendingInvites: Number(inviteRows[0].c)
    },
    limits: PLANS[planId].limits
  };
}
/* True when `adding` more members fit the plan. Existing members are never
   removed on downgrade; this only blocks new invites/joins. Pending invites
   count against the limit when creating another invite. */
async function memberCapacity(workspaceId, adding, countPending){
  const info = await workspaceBilling(workspaceId);
  if(!info) return { ok: false, info: null };
  const limit = info.limits.members;
  if(limit == null) return { ok: true, info };
  const used = info.usage.members + (countPending ? info.usage.pendingInvites : 0);
  return { ok: used + (adding || 1) <= limit, info, used, limit };
}
function planLimitResponse(res, info){
  const plan = PLANS[info.plan];
  return send(res, 402, {
    error: 'plan_limit_reached',
    message: 'Your ' + plan.name + ' plan includes up to ' + plan.limits.members +
      ' members. Upgrade in Settings → Billing to add more people.',
    plan: info.plan, limit: plan.limits.members, usage: info.usage
  });
}
function publicPlans(){
  return Object.values(PLANS).map(p => ({
    id: p.id, name: p.name, monthly: p.monthly, yearly: p.yearly,
    limits: p.limits, features: p.features
  }));
}

async function handleBilling(req, res, url){
  /* Sub-routes arrive via route rewrites as ?action=, or by path. */
  const pathAction = url.pathname.replace(/^\/api\/billing\/?/, '');
  const action = url.searchParams.get('action') || pathAction || '';

  if(req.method === 'POST' && action === 'webhook') return handleBillingWebhook(req, res);

  const ctx = await requireWorkspace(req, res, url.searchParams.get('workspaceId'));
  if(!ctx) return;
  const canManage = ctx.workspace.role === 'owner' || ctx.workspace.role === 'admin';

  if(req.method === 'GET' && !action){
    const info = await workspaceBilling(ctx.workspace.id);
    return send(res, 200, {
      billingConfigured: billingCheckoutConfigured(),
      portalConfigured: !!billingVar('API_KEY'),
      environment: billingEnv(),
      canManage,
      plan: info.plan, planStatus: info.planStatus,
      currentPeriodEnd: info.currentPeriodEnd,
      hasSubscription: !!info.billingSubscriptionId,
      usage: info.usage, limits: info.limits,
      plans: publicPlans()
    });
  }

  if(req.method === 'POST' && action === 'checkout'){
    if(!canManage) return send(res, 403, { error: 'admin_only' });
    const body = await readBody(req);
    const plan = normalizePlan(body.plan);
    const interval = body.interval === 'yearly' ? 'yearly' : 'monthly';
    if(plan === 'starter') return send(res, 400, { error: 'invalid_plan' });
    if(!billingCheckoutConfigured(plan, interval)){
      return send(res, 503, { error: 'billing_not_configured',
        message: 'Billing is launching soon. Paid plans are not open yet.' });
    }
    const info = await workspaceBilling(ctx.workspace.id);
    if(info.plan === plan && info.billingSubscriptionId &&
       ['active','trialing'].includes(info.planStatus)){
      return send(res, 409, { error: 'already_on_plan',
        message: 'This workspace is already on the ' + PLANS[plan].name +
          ' plan. Use Manage billing to change it.' });
    }
    /* Per-user pricing: quantity = current seats (min 1). Seat changes after
       checkout are handled in the billing portal / next renewal for now. */
    return send(res, 200, {
      clientToken: billingVar('CLIENT_TOKEN'),
      environment: billingEnv(),
      priceId: billingPriceId(plan, interval),
      quantity: Math.max(1, info.usage.members),
      plan, interval,
      customerEmail: ctx.user.email,
      customData: {
        workspace_id: ctx.workspace.id, plan, interval, user_id: ctx.user.id
      }
    });
  }

  if(req.method === 'POST' && action === 'portal'){
    if(!canManage) return send(res, 403, { error: 'admin_only' });
    const info = await workspaceBilling(ctx.workspace.id);
    if(!billingVar('API_KEY')){
      return send(res, 503, { error: 'billing_not_configured',
        message: 'Billing is launching soon. Paid plans are not open yet.' });
    }
    if(!info.billingCustomerId){
      return send(res, 404, { error: 'no_subscription',
        message: 'This workspace has no paid subscription yet.' });
    }
    const base = billingEnv() === 'sandbox'
      ? 'https://sandbox-api.paddle.com' : 'https://api.paddle.com';
    try{
      const r = await fetch(
        base + '/customers/' + encodeURIComponent(info.billingCustomerId) + '/portal-sessions',
        { method: 'POST',
          headers: { 'Content-Type': 'application/json',
                     Authorization: 'Bearer ' + billingVar('API_KEY') },
          body: JSON.stringify(info.billingSubscriptionId
            ? { subscription_ids: [info.billingSubscriptionId] } : {}) });
      const data = await r.json().catch(() => ({}));
      const portalUrl = data && data.data && data.data.urls &&
        data.data.urls.general && data.data.urls.general.overview;
      if(!r.ok || !portalUrl) return send(res, 502, { error: 'billing_error' });
      return send(res, 200, { url: portalUrl });
    }catch(e){
      return send(res, 502, { error: 'billing_error' });
    }
  }

  return send(res, 405, { error: 'method_not_allowed' });
}

function billingPeriodEnd(data){
  const end = (data.current_billing_period && data.current_billing_period.ends_at) ||
    (data.billing_period && data.billing_period.ends_at) ||
    data.next_billed_at || null;
  const ms = end ? Date.parse(end) : NaN;
  return Number.isFinite(ms) ? ms : null;
}
function billingPlanFromEvent(data){
  const cd = data.custom_data || {};
  if(PLANS[cd.plan] && cd.plan !== 'starter') return cd.plan;
  const items = Array.isArray(data.items) ? data.items : [];
  for(const item of items){
    const priceId = item.price && item.price.id;
    const plan = planFromPriceId(priceId);
    if(plan) return plan;
  }
  return null;
}
async function applySubscription(workspaceId, plan, status, customerId, subscriptionId, periodEnd){
  await sql(
    `UPDATE workspaces SET plan=$1, plan_status=$2,
       paddle_customer_id=COALESCE($3,paddle_customer_id),
       paddle_subscription_id=COALESCE($4,paddle_subscription_id),
       current_period_end=COALESCE($5,current_period_end)
     WHERE id=$6`,
    [plan, status, customerId || null, subscriptionId || null, periodEnd, workspaceId]);
  if(subscriptionId){
    await sql(
      `INSERT INTO subscriptions (id,workspace_id,customer_id,plan,status,current_period_end,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (id) DO UPDATE SET workspace_id=$2,customer_id=$3,plan=$4,
         status=$5,current_period_end=$6,updated_at=$7`,
      [subscriptionId, workspaceId, customerId || null, plan, status, periodEnd, Date.now()]);
  }
}
async function handleBillingWebhook(req, res){
  const secret = billingVar('WEBHOOK_SECRET');
  if(!secret) return send(res, 503, { error: 'billing_not_configured' });
  const raw = await readRawBody(req);
  if(!verifyBillingSignature(raw, req.headers['paddle-signature'], secret)){
    return send(res, 400, { error: 'invalid_signature' });
  }
  let event;
  try{ event = JSON.parse(raw); }catch(e){ return send(res, 400, { error: 'invalid_json' }); }
  const eventId = cleanStr(event.event_id, 128);
  const eventType = cleanStr(event.event_type, 128);
  const data = event.data || {};
  if(!eventId || !eventType) return send(res, 400, { error: 'invalid_event' });

  const seen = await sql('SELECT id FROM billing_events WHERE id=$1', [eventId]);
  if(seen.length) return send(res, 200, { ok: true, duplicate: true });

  const cd = data.custom_data || {};
  let workspaceId = cleanStr(cd.workspace_id, 64) || null;
  if(!workspaceId && (data.id || data.subscription_id)){
    const subId = eventType.startsWith('subscription.') ? data.id : data.subscription_id;
    if(subId){
      const rows = await sql(
        'SELECT workspace_id FROM subscriptions WHERE id=$1', [subId]);
      if(rows.length) workspaceId = rows[0].workspace_id;
      if(!workspaceId){
        const ws = await sql(
          'SELECT id FROM workspaces WHERE paddle_subscription_id=$1', [subId]);
        if(ws.length) workspaceId = ws[0].id;
      }
    }
  }
  if(!workspaceId && data.customer_id){
    const ws = await sql(
      'SELECT id FROM workspaces WHERE paddle_customer_id=$1', [data.customer_id]);
    if(ws.length) workspaceId = ws[0].id;
  }
  const wsExists = workspaceId
    ? (await sql('SELECT id FROM workspaces WHERE id=$1', [workspaceId])).length > 0
    : false;
  if(!wsExists) workspaceId = null;

  try{
    await sql(
      `INSERT INTO billing_events (id,event_type,workspace_id,payload,processed_at)
       VALUES ($1,$2,$3,$4,$5)`,
      [eventId, eventType, workspaceId, raw.slice(0, 200000), Date.now()]);
  }catch(e){
    const again = await sql('SELECT id FROM billing_events WHERE id=$1', [eventId]);
    if(again.length) return send(res, 200, { ok: true, duplicate: true });
    throw e;
  }
  if(!workspaceId) return send(res, 200, { ok: true, ignored: 'unknown_workspace' });

  const customerId = data.customer_id || null;
  const periodEnd = billingPeriodEnd(data);
  if(eventType === 'subscription.canceled'){
    await applySubscription(workspaceId, 'starter', 'canceled',
      customerId, data.id || null, periodEnd);
    await logActivity(workspaceId, null, 'edit', 'Subscription canceled — back on Starter');
  } else if(eventType.startsWith('subscription.')){
    const plan = billingPlanFromEvent(data);
    const status = cleanStr(data.status, 32) || 'active';
    if(plan && ['active','trialing','past_due'].includes(status)){
      await applySubscription(workspaceId, plan, status, customerId, data.id || null, periodEnd);
      await logActivity(workspaceId, null, 'edit',
        'Plan updated to ' + PLANS[plan].name + ' (' + status + ')');
    } else if(status === 'paused' || status === 'canceled'){
      await applySubscription(workspaceId, 'starter', status,
        customerId, data.id || null, periodEnd);
    }
  } else if(eventType === 'transaction.completed'){
    const plan = billingPlanFromEvent(data);
    if(plan){
      await applySubscription(workspaceId, plan, 'active',
        customerId, data.subscription_id || null, periodEnd);
      await logActivity(workspaceId, null, 'edit',
        'Payment completed — ' + PLANS[plan].name + ' plan active');
    }
  }
  return send(res, 200, { ok: true });
}

/* ---------- support contact (public, no auth) ---------- */
async function handleContact(req, res, url){
  if(req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
  const body = await readBody(req);
  /* Honeypot: real users never fill the hidden "website" field. Pretend
     success so bots learn nothing, store nothing. */
  if(cleanStr(body.website, 200)) return send(res, 200, { ok: true });
  const name = cleanStr(body.name, 80);
  const email = cleanStr(body.email, 160).toLowerCase();
  const subject = cleanStr(body.subject, 140);
  const message = cleanStr(body.message, 4000);
  if(!name) return send(res, 400, { error: 'name_required' });
  if(!validEmail(email)) return send(res, 400, { error: 'invalid_email' });
  if(message.length < 10) return send(res, 400, { error: 'message_too_short' });
  const ipHash = sha256('contact-ip:' + clientIp(req));
  const since = Date.now() - 60 * 60 * 1000;
  const recent = await sql(
    'SELECT COUNT(*) AS c FROM support_messages WHERE ip_hash=$1 AND created_at>$2',
    [ipHash, since]);
  if(Number(recent[0] && recent[0].c) >= 5)
    return send(res, 429, { error: 'too_many_messages' });
  await sql(
    `INSERT INTO support_messages (id,name,email,subject,message,ip_hash,status,created_at)
     VALUES ($1,$2,$3,$4,$5,$6,'new',$7)`,
    [uid('m'), name, email, subject, message, ipHash, Date.now()]);
  return send(res, 201, { ok: true });
}

const ROUTES = {
  auth: handleAuth, tasks: handleTasks, members: handleMembers,
  invites: handleInvites, comments: handleComments,
  notifications: handleNotifications, billing: handleBilling, contact: handleContact,
  subtasks: handleSubtasks, templates: handleTemplates
};
function makeHandler(route){
  return async (req, res) => {
    try{
      const url = new URL(req.url, 'http://localhost');
      if(route === 'health'){
        return send(res, 200, { ok: true, cloudConfigured: dbConfigured() });
      }
      if(!dbConfigured())
        return send(res, 503, { error: 'cloud_not_configured', cloudConfigured: false });
      if(route === 'setup'){
        const secret = process.env.SETUP_SECRET;
        if(!secret || req.headers['x-setup-secret'] !== secret)
          return send(res, 404, { error: 'not_found' });
        await ensureSchema();
        return send(res, 200, { ok: true, schema: 'ready' });
      }
      await ensureSchema();
      const handler = ROUTES[route];
      if(!handler) return send(res, 404, { error: 'not_found' });
      await handler(req, res, url);
    }catch(e){
      console.error('api error', route, e && e.message);
      if(!res.headersSent) send(res, 500, { error: 'server_error' });
    }
  };
}

module.exports = {
  makeHandler, hashPassword, verifyPassword, validEmail, validateTask,
  initialsOf, sha256, dbConfigured, PLANS, normalizePlan,
  verifyBillingSignature, billingCheckoutConfigured,
  nextRecurringDue, publicTemplates, TEMPLATES
};
