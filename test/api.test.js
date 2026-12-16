'use strict';
/* Local integration test: runs the real API handlers against node:sqlite.
   Run: node test/api.test.js */
process.env.TASKGO_SQLITE = ':memory:';
const http = require('node:http');
const assert = require('node:assert');
process.env.BILLING_WEBHOOK_SECRET = 'pdl_ntfset_testsecret';
process.env.BILLING_CLIENT_TOKEN = 'test_client_token';
process.env.BILLING_PRICE_PRO_MONTHLY = 'pri_test_pro_monthly';
process.env.BILLING_PRICE_PRO_YEARLY = 'pri_test_pro_yearly';
process.env.BILLING_PRICE_ENT_MONTHLY = 'pri_test_ent_monthly';
process.env.BILLING_PRICE_ENT_YEARLY = 'pri_test_ent_yearly';
delete process.env.BILLING_API_KEY;
const crypto = require('node:crypto');
const lib = require('../api/_lib');

/* unit: helpers */
assert.strictEqual(lib.validEmail('a@b.co'), true);
assert.strictEqual(lib.validEmail('nope'), false);
const h = lib.hashPassword('secret123');
assert.strictEqual(lib.verifyPassword('secret123', h), true);
assert.strictEqual(lib.verifyPassword('wrong', h), false);
assert.strictEqual(lib.validateTask({ title: '' }).error, 'title_required');
assert.strictEqual(lib.validateTask({ title: 'x', status: 'bogus' }).task.status, 'todo');
assert.strictEqual(lib.validateTask({ title: 'x', repeat: 'weekly' }).task.repeat, 'weekly');
assert.strictEqual(lib.validateTask({ title: 'x', repeat: 'bogus' }).task.repeat, 'none');
assert.strictEqual(lib.nextRecurringDue('2026-12-16','daily','2026-12-16'), '2026-12-17');
assert.strictEqual(lib.nextRecurringDue('2026-12-10','weekly','2026-12-16'), '2026-12-17');
assert.strictEqual(lib.nextRecurringDue('2026-01-31','monthly','2026-01-31'), '2026-02-28');
assert.strictEqual(lib.publicTemplates().length, 5);

const routes = {};
['auth','tasks','members','invites','comments','notifications','health','billing','contact','subtasks','templates'].forEach(r => {
  routes['/api/' + r] = lib.makeHandler(r);
});
const server = http.createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const handler = routes[path] ||
    (path.startsWith('/api/billing/') ? routes['/api/billing'] : null) ||
    ((q, s) => { s.writeHead(404); s.end('{}'); });
  handler(req, res);
});

function client(){
  let cookie = '';
  return async (method, path, body, extraHeaders, rawBody) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}),
                 ...(extraHeaders || {}) },
      body: rawBody != null ? rawBody : (body ? JSON.stringify(body) : undefined)
    });
    const setCookie = res.headers.get('set-cookie');
    if(setCookie) cookie = setCookie.split(';')[0];
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
}

(async () => {
  await new Promise(r => server.listen(0, r));
  const a = client(), b = client(), anon = client();

  let r = await anon('GET', '/api/health');
  assert.strictEqual(r.json.cloudConfigured, true);
  r = await anon('GET', '/api/auth?action=me');
  assert.strictEqual(r.status, 401);

  /* signup A (owner) */
  r = await a('POST', '/api/auth?action=signup',
    { name: 'Test Owner', email: 'owner@test.example', password: 'password123' });
  assert.strictEqual(r.status, 201, JSON.stringify(r.json));
  assert.ok(r.json.workspaces[0].id);
  r = await a('GET', '/api/auth?action=me');
  assert.strictEqual(r.json.user.email, 'owner@test.example');

  /* duplicate + bad login (no enumeration) */
  r = await anon('POST', '/api/auth?action=signup',
    { name: 'Copy', email: 'owner@test.example', password: 'password123' });
  assert.strictEqual(r.status, 409);
  r = await anon('POST', '/api/auth?action=login',
    { email: 'ghost@test.example', password: 'whatever123' });
  assert.strictEqual(r.status, 401);
  assert.strictEqual(r.json.error, 'invalid_credentials');

  /* task CRUD + move + complete */
  r = await a('POST', '/api/tasks', { task: { id: 't1', title: 'First task', status: 'todo', priority: 'high' } });
  assert.strictEqual(r.status, 201);
  r = await a('PUT', '/api/tasks', { task: { id: 't1', title: 'First task', status: 'done' } });
  assert.strictEqual(r.status, 200);
  assert.ok(r.json.task.completedAt);
  r = await a('GET', '/api/tasks');
  assert.strictEqual(r.json.tasks.length, 1);
  assert.strictEqual(r.json.tasks[0].status, 'done');

  /* invite B, accept, comment with mention, notification */
  r = await a('POST', '/api/invites', { role: 'member' });
  assert.strictEqual(r.status, 201);
  const inviteToken = r.json.invitePath.split('invite=')[1];
  r = await anon('GET', '/api/invites?token=' + inviteToken);
  assert.strictEqual(r.status, 200);
  assert.ok(r.json.workspaceName);
  r = await b('POST', '/api/auth?action=signup',
    { name: 'Test Member', email: 'member@test.example', password: 'password123' });
  assert.strictEqual(r.status, 201);
  /* B cannot see A's tasks before joining (own workspace only) */
  r = await b('GET', '/api/tasks');
  assert.strictEqual(r.json.tasks.length, 0);
  r = await b('POST', '/api/invites?action=accept', { token: inviteToken });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.json.workspaces.length, 2);
  const sharedWs = r.json.workspaces[1].id;
  r = await b('GET', '/api/tasks?workspaceId=' + sharedWs);
  assert.strictEqual(r.json.tasks.length, 1);
  r = await b('GET', '/api/members?workspaceId=' + sharedWs);
  assert.strictEqual(r.json.members.length, 2);
  r = await b('POST', '/api/comments?workspaceId=' + sharedWs,
    { taskId: 't1', body: '@Test looks done to me' });
  assert.strictEqual(r.status, 201, JSON.stringify(r.json));
  r = await a('GET', '/api/notifications');
  assert.ok(r.json.unread >= 1, 'owner notified of comment');
  r = await a('POST', '/api/notifications', {});
  assert.strictEqual(r.json.ok, true);
  r = await a('GET', '/api/notifications');
  assert.strictEqual(r.json.unread, 0);

  /* isolation: B asking for a fake workspace is refused */
  r = await b('GET', '/api/tasks?workspaceId=w_nope');
  assert.strictEqual(r.status, 403);

  /* import + delete */
  r = await a('POST', '/api/tasks?action=import',
    { tasks: [{ id: 't2', title: 'Imported' }, { title: '' }] });
  assert.strictEqual(r.json.imported, 1);
  r = await a('DELETE', '/api/tasks?id=t1');
  assert.strictEqual(r.status, 200);
  r = await a('GET', '/api/tasks');
  assert.strictEqual(r.json.tasks.length, 1);

  /* reset-request is generic */
  r = await anon('POST', '/api/auth?action=reset-request', { email: 'owner@test.example' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.json.emailConfigured, false);


  /* ---------- billing ---------- */
  const ownerWs = (await a('GET', '/api/auth?action=me')).json.workspaces[0].id;
  r = await anon('GET', '/api/billing');
  assert.strictEqual(r.status, 401);
  r = await a('GET', '/api/billing?workspaceId=' + ownerWs);
  assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  assert.strictEqual(r.json.plan, 'starter');
  assert.strictEqual(r.json.limits.members, 5);
  assert.strictEqual(r.json.usage.members, 2);
  assert.strictEqual(r.json.billingConfigured, true);
  assert.strictEqual(r.json.plans.length, 3);

  /* checkout config (seats = current members) */
  r = await a('POST', '/api/billing/checkout?workspaceId=' + ownerWs,
    { plan: 'professional', interval: 'yearly' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  assert.strictEqual(r.json.priceId, 'pri_test_pro_yearly');
  assert.strictEqual(r.json.quantity, 2);
  assert.strictEqual(r.json.customData.workspace_id, ownerWs);
  /* member (non-admin) cannot checkout */
  r = await b('POST', '/api/billing/checkout?workspaceId=' + ownerWs,
    { plan: 'professional', interval: 'monthly' });
  assert.strictEqual(r.status, 403);
  /* portal without API key -> billing_not_configured */
  r = await a('POST', '/api/billing/portal?workspaceId=' + ownerWs, {});
  assert.strictEqual(r.status, 503);
  assert.strictEqual(r.json.error, 'billing_not_configured');

  function billingEvent(eventId, type, data){
    const raw = JSON.stringify({ event_id: eventId, event_type: type, data });
    const ts = Math.floor(Date.now() / 1000);
    const h1 = crypto.createHmac('sha256', process.env.BILLING_WEBHOOK_SECRET)
      .update(ts + ':' + raw).digest('hex');
    return { raw, header: 'ts=' + ts + ';h1=' + h1 };
  }
  /* signature unit checks */
  const unit = billingEvent('evt_unit', 'subscription.created', {});
  assert.strictEqual(lib.verifyBillingSignature(
    unit.raw, unit.header, process.env.BILLING_WEBHOOK_SECRET), true);
  assert.strictEqual(lib.verifyBillingSignature(
    unit.raw, unit.header, 'wrong-secret'), false);
  assert.strictEqual(lib.verifyBillingSignature(
    unit.raw + ' ', unit.header, process.env.BILLING_WEBHOOK_SECRET), false);

  /* invalid webhook signature rejected */
  const bad = billingEvent('evt_bad', 'subscription.created',
    { id: 'sub_bad', customer_id: 'ctm_bad', status: 'active',
      custom_data: { workspace_id: ownerWs, plan: 'professional' } });
  r = await anon('POST', '/api/billing/webhook', null,
    { 'Paddle-Signature': 'ts=' + Math.floor(Date.now()/1000) + ';h1=deadbeef' }, bad.raw);
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.json.error, 'invalid_signature');

  /* valid subscription.created upgrades the workspace */
  const subData = { id: 'sub_test1', customer_id: 'ctm_test1', status: 'active',
    current_billing_period: { ends_at: new Date(Date.now() + 30*864e5).toISOString() },
    items: [{ price: { id: 'pri_test_pro_monthly' } }],
    custom_data: { workspace_id: ownerWs, plan: 'professional', interval: 'monthly' } };
  const ev1 = billingEvent('evt_sub_created', 'subscription.created', subData);
  r = await anon('POST', '/api/billing/webhook', null,
    { 'Paddle-Signature': ev1.header }, ev1.raw);
  assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  r = await a('GET', '/api/billing?workspaceId=' + ownerWs);
  assert.strictEqual(r.json.plan, 'professional');
  assert.strictEqual(r.json.limits.members, null);
  assert.strictEqual(r.json.hasSubscription, true);
  assert.ok(r.json.currentPeriodEnd > Date.now());
  /* idempotent replay */
  r = await anon('POST', '/api/billing/webhook', null,
    { 'Paddle-Signature': ev1.header }, ev1.raw);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.json.duplicate, true);
  /* already on plan -> checkout conflict */
  r = await a('POST', '/api/billing/checkout?workspaceId=' + ownerWs,
    { plan: 'professional', interval: 'monthly' });
  assert.strictEqual(r.status, 409);

  /* while Pro (unlimited), create 4 invites; then cancel back to Starter */
  const inviteTokens = [];
  for(let i = 0; i < 4; i++){
    r = await a('POST', '/api/invites?workspaceId=' + ownerWs, { role: 'member' });
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    inviteTokens.push(r.json.invitePath.split('invite=')[1]);
  }
  const evCancel = billingEvent('evt_sub_canceled', 'subscription.canceled',
    Object.assign({}, subData, { status: 'canceled' }));
  r = await anon('POST', '/api/billing/webhook', null,
    { 'Paddle-Signature': evCancel.header }, evCancel.raw);
  assert.strictEqual(r.status, 200);
  r = await a('GET', '/api/billing?workspaceId=' + ownerWs);
  assert.strictEqual(r.json.plan, 'starter');
  assert.strictEqual(r.json.usage.members, 2, 'existing members are never kicked');

  /* fill Starter to its 5-member limit via invite accepts */
  for(let i = 0; i < 3; i++){
    const c = client();
    r = await c('POST', '/api/auth?action=signup',
      { name: 'Filler ' + i, email: 'filler' + i + '@test.example', password: 'password123' });
    assert.strictEqual(r.status, 201);
    r = await c('POST', '/api/invites?action=accept', { token: inviteTokens[i] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  }
  r = await a('GET', '/api/billing?workspaceId=' + ownerWs);
  assert.strictEqual(r.json.usage.members, 5);
  /* 6th join blocked at accept */
  const sixth = client();
  r = await sixth('POST', '/api/auth?action=signup',
    { name: 'Sixth', email: 'sixth@test.example', password: 'password123' });
  assert.strictEqual(r.status, 201);
  r = await sixth('POST', '/api/invites?action=accept', { token: inviteTokens[3] });
  assert.strictEqual(r.status, 402, JSON.stringify(r.json));
  assert.strictEqual(r.json.error, 'plan_limit_reached');
  /* and creating another invite is blocked too */
  r = await a('POST', '/api/invites?workspaceId=' + ownerWs, { role: 'member' });
  assert.strictEqual(r.status, 402);
  assert.strictEqual(r.json.error, 'plan_limit_reached');

  /* transaction.completed can also activate a plan */
  const evTx = billingEvent('evt_tx_completed', 'transaction.completed',
    { id: 'txn_test1', customer_id: 'ctm_test1', subscription_id: 'sub_test1',
      billing_period: { ends_at: new Date(Date.now() + 30*864e5).toISOString() },
      items: [{ price: { id: 'pri_test_ent_yearly' } }],
      custom_data: { workspace_id: ownerWs, plan: 'enterprise', interval: 'yearly' } });
  r = await anon('POST', '/api/billing/webhook', null,
    { 'Paddle-Signature': evTx.header }, evTx.raw);
  assert.strictEqual(r.status, 200);
  r = await a('GET', '/api/billing?workspaceId=' + ownerWs);
  assert.strictEqual(r.json.plan, 'enterprise');

  /* support contact: public, validated, honeypot, rate-limited */
  r = await anon('POST', '/api/contact',
    { name: 'Visitor', email: 'visitor@test.example', subject: 'Billing question',
      message: 'How do I upgrade my workspace plan?' });
  assert.strictEqual(r.status, 201, JSON.stringify(r.json));
  assert.strictEqual(r.json.ok, true);
  r = await anon('POST', '/api/contact',
    { name: 'Bot', email: 'bot@test.example', message: 'spam spam spam spam',
      website: 'http://spam.example' });
  assert.strictEqual(r.status, 200, 'honeypot pretends success');
  r = await anon('POST', '/api/contact',
    { name: 'Bad', email: 'not-an-email', message: 'hello there, need help' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.json.error, 'invalid_email');
  r = await anon('POST', '/api/contact',
    { name: 'Short', email: 'short@test.example', message: 'hi' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.json.error, 'message_too_short');
  r = await anon('GET', '/api/contact');
  assert.strictEqual(r.status, 405);
  /* rate limit: 5 stored/hour per IP (1 already stored above) */
  for(let i = 0; i < 4; i++){
    r = await anon('POST', '/api/contact',
      { name: 'Visitor', email: 'visitor@test.example',
        message: 'Follow-up message number ' + i + ' about my workspace.' });
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
  }
  r = await anon('POST', '/api/contact',
    { name: 'Visitor', email: 'visitor@test.example',
      message: 'One message too many this hour, sorry.' });
  assert.strictEqual(r.status, 429);
  assert.strictEqual(r.json.error, 'too_many_messages');


  /* ---------- phase 3: subtasks, recurring, templates, reminders ---------- */
  const phaseWs = (await a('GET', '/api/auth?action=me')).json.workspaces[0].id;
  const today = new Date().toISOString().slice(0,10);
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0,10);
  const ownerId = (await a('GET', '/api/auth?action=me')).json.user.id;

  /* recurring task due today, assigned to owner -> reminder + spawn on complete */
  r = await a('POST', '/api/tasks?workspaceId=' + phaseWs, { task: {
    id:'rec1', title:'Daily standup notes', status:'todo', priority:'medium',
    due: today, repeat:'daily', assignee:'TO', assigneeId: ownerId } });
  assert.strictEqual(r.status, 201, JSON.stringify(r.json));
  assert.strictEqual(r.json.task.repeat, 'daily');

  /* subtask CRUD + reorder + progress in task list */
  r = await a('POST', '/api/subtasks?workspaceId=' + phaseWs,
    { taskId:'rec1', title:'Write update' });
  assert.strictEqual(r.status, 201, JSON.stringify(r.json));
  const sub1 = r.json.subtask.id;
  r = await a('POST', '/api/subtasks?workspaceId=' + phaseWs,
    { taskId:'rec1', title:'Share in channel' });
  assert.strictEqual(r.status, 201);
  const sub2 = r.json.subtask.id;
  r = await a('PUT', '/api/subtasks?workspaceId=' + phaseWs,
    { id:sub1, done:true, position:1 });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.json.subtask.done, true);
  r = await a('PUT', '/api/subtasks?workspaceId=' + phaseWs,
    { id:sub2, position:0 });
  assert.strictEqual(r.status, 200);
  r = await a('GET', '/api/tasks?workspaceId=' + phaseWs);
  const recTask = r.json.tasks.find(t => t.id === 'rec1');
  assert.strictEqual(recTask.subtasks.length, 2);
  assert.strictEqual(recTask.subtasks[0].id, sub2, 'reorder respected');
  assert.strictEqual(recTask.subtasks.filter(x => x.done).length, 1);
  r = await a('DELETE', '/api/subtasks?workspaceId=' + phaseWs + '&id=' + sub2);
  assert.strictEqual(r.status, 200);
  r = await a('GET', '/api/subtasks?workspaceId=' + phaseWs + '&taskId=rec1');
  assert.strictEqual(r.json.subtasks.length, 1);
  /* subtask on missing task + isolation */
  r = await a('POST', '/api/subtasks?workspaceId=' + phaseWs,
    { taskId:'nope', title:'x' });
  assert.strictEqual(r.status, 404);
  r = await b('GET', '/api/subtasks?workspaceId=w_nope&taskId=rec1');
  assert.strictEqual(r.status, 403);

  /* due reminder generated once, deduped on second load */
  await a('POST', '/api/notifications', {}); /* clear unread */
  r = await a('GET', '/api/notifications?today=' + today);
  const reminders1 = r.json.notifications.filter(n => n.type === 'reminder');
  assert.strictEqual(reminders1.length, 1, JSON.stringify(r.json.notifications));
  assert.ok(reminders1[0].text.includes('Due today'));
  r = await a('GET', '/api/notifications?today=' + today);
  assert.strictEqual(
    r.json.notifications.filter(n => n.type === 'reminder').length, 1,
    'reminder deduped');

  /* completing recurring spawns next occurrence with unchecked subtasks */
  r = await a('PUT', '/api/tasks?workspaceId=' + phaseWs, { task: {
    id:'rec1', title:'Daily standup notes', status:'done', priority:'medium',
    due: today, repeat:'daily', assignee:'TO', assigneeId: ownerId } });
  assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.spawned, 'next occurrence spawned');
  assert.strictEqual(r.json.spawned.due, tomorrow);
  assert.strictEqual(r.json.spawned.status, 'todo');
  const spawnedId = r.json.spawned.id;
  r = await a('GET', '/api/tasks?workspaceId=' + phaseWs);
  const spawnedTask = r.json.tasks.find(t => t.id === spawnedId);
  assert.ok(spawnedTask);
  assert.strictEqual(spawnedTask.subtasks.length, 1, 'subtasks copied');
  assert.strictEqual(spawnedTask.subtasks[0].done, false, 'copied unchecked');
  /* completing again (done->done) does not spawn another */
  r = await a('PUT', '/api/tasks?workspaceId=' + phaseWs, { task: {
    id:'rec1', title:'Daily standup notes', status:'done', priority:'medium',
    due: today, repeat:'daily', assignee:'TO', assigneeId: ownerId } });
  assert.strictEqual(r.json.spawned, null);

  /* templates: list + apply creates tasks with subtasks, assigned to applier */
  r = await a('GET', '/api/templates?workspaceId=' + phaseWs);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.json.templates.length, 5);
  const beforeCount = (await a('GET', '/api/tasks?workspaceId=' + phaseWs)).json.tasks.length;
  r = await a('POST', '/api/templates?workspaceId=' + phaseWs,
    { templateId:'agency', today });
  assert.strictEqual(r.status, 201, JSON.stringify(r.json));
  assert.strictEqual(r.json.created, 5);
  r = await a('GET', '/api/tasks?workspaceId=' + phaseWs);
  assert.strictEqual(r.json.tasks.length, beforeCount + 5);
  const kickoff = r.json.tasks.find(t => t.title === 'Client kickoff call');
  assert.ok(kickoff);
  assert.strictEqual(kickoff.assigneeId, ownerId);
  assert.strictEqual(kickoff.subtasks.length, 3);
  r = await a('POST', '/api/templates?workspaceId=' + phaseWs,
    { templateId:'bogus', today });
  assert.strictEqual(r.status, 400);

  /* per-task activity via comments endpoint */
  r = await a('GET', '/api/comments?workspaceId=' + phaseWs + '&taskId=rec1');
  assert.strictEqual(r.status, 200);
  assert.ok(Array.isArray(r.json.activity) && r.json.activity.length >= 1,
    'task activity surfaced');

  /* logout kills session */
  r = await a('POST', '/api/auth?action=logout', {});
  r = await a('GET', '/api/auth?action=me');
  assert.strictEqual(r.status, 401);

  server.close();
  console.log('ALL API TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
