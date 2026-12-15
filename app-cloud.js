'use strict';
/* ================= Cloud =================
   A real account is required. If the cloud service is unavailable, the
   app shows a service-unavailable state instead of local data. */
var cloud = {
  configured:false, user:null, workspaces:[], workspace:null,
  members:[], snapshot:{}, queue:[], syncing:false, inviteToken:null
};
function api(path, opts){
  opts = opts || {};
  return fetch(path, {
    method: opts.method || 'GET',
    headers: {'Content-Type':'application/json'},
    credentials: 'same-origin',
    body: opts.body ? JSON.stringify(opts.body) : undefined
  }).then(function(res){
    return res.json().catch(function(){ return {}; }).then(function(json){
      return {status:res.status, json:json};
    });
  });
}
function cloudTaskPayload(t){
  return {id:t.id, title:t.title, desc:t.desc||'', status:t.status,
    priority:t.priority, due:t.due||null, tags:t.tags||[],
    assignee:t.assignee||'', assigneeId:t.assigneeId||null, repeat:t.repeat||'none',
    createdAt:t.createdAt, completedAt:t.completedAt||null};
}
function snapshotTasks(){
  cloud.snapshot = {};
  state.tasks.forEach(function(t){ cloud.snapshot[t.id] = JSON.stringify(cloudTaskPayload(t)); });
}
function cloudSyncDiff(){
  if(!cloud.user || !cloud.workspace) return;
  var seen = {};
  state.tasks.forEach(function(t){
    seen[t.id] = true;
    var payload = cloudTaskPayload(t);
    var key = JSON.stringify(payload);
    if(cloud.snapshot[t.id] !== key){
      cloud.snapshot[t.id] = key;
      cloud.queue.push({method:'PUT', path:'/api/tasks?workspaceId=' + cloud.workspace.id,
        body:{task:payload}});
    }
  });
  Object.keys(cloud.snapshot).forEach(function(id){
    if(!seen[id]){
      delete cloud.snapshot[id];
      cloud.queue.push({method:'DELETE',
        path:'/api/tasks?workspaceId=' + cloud.workspace.id + '&id=' + encodeURIComponent(id)});
    }
  });
  cloudFlush();
}
function cloudFlush(){
  if(cloud.syncing || !cloud.queue.length) return;
  cloud.syncing = true;
  var op = cloud.queue.shift();
  api(op.path, {method:op.method, body:op.body}).then(function(r){
    cloud.syncing = false;
    if(r.json && r.json.spawned && !findTask(r.json.spawned.id)){
      var sp = r.json.spawned;
      sp.due = sp.due || ''; sp.prevStatus = null; sp.subtasks = [];
      state.tasks.unshift(sp);
      cloud.snapshot[sp.id] = JSON.stringify(cloudTaskPayload(sp));
      toast('Next occurrence created — due ' + fmtDate(sp.due));
      render();
    }
    if(r.status >= 400){
      cloud.queue.unshift(op);
      toast('Cloud sync failed — will retry');
      setTimeout(cloudFlush, 5000);
      return;
    }
    cloudFlush();
  }).catch(function(){
    cloud.syncing = false;
    cloud.queue.unshift(op);
    toast('Offline — changes will sync when you reconnect');
    setTimeout(cloudFlush, 8000);
  });
}
function memberByInitials(ini){
  for(var i=0;i<cloud.members.length;i++)
    if(cloud.members[i].initials === ini) return cloud.members[i];
  return null;
}
function loadCloudWorkspace(ws){
  cloud.workspace = ws;
  return Promise.all([
    api('/api/tasks?workspaceId=' + ws.id),
    api('/api/members?workspaceId=' + ws.id),
    api('/api/tasks?action=activity&workspaceId=' + ws.id)
  ]).then(function(results){
    var tasksRes = results[0], membersRes = results[1], actRes = results[2];
    if(tasksRes.status !== 200) throw new Error('load_failed');
    state.tasks = (tasksRes.json.tasks || []).map(function(t){
      t.due = t.due || ''; t.prevStatus = null; return t;
    });
    cloud.members = (membersRes.json.members || []);
    state.activity = (actRes.json.activity || []).map(function(a){
      return {id:uid(), type:a.type, at:a.at, ts:a.at, who:a.userName || null,
        text:a.text.charAt(0).toLowerCase() + a.text.slice(1)};
    });
    state.settings.workspaceName = ws.name;
    state.settings.profileName = cloud.user.name;
    snapshotTasks();
    save(); render(); refreshBell();
  });
}
function enterCloud(user, workspaces, preferWorkspaceId){
  cloud.user = user;
  cloud.workspaces = workspaces || [];
  clearStaleLocalData();
  var ws = cloud.workspaces.filter(function(w){ return w.id === preferWorkspaceId; })[0]
    || cloud.workspaces[0];
  if(!ws){ showServiceUnavailable(); return; }
  document.getElementById('authOverlay').classList.add('open');
  document.getElementById('authTitle').textContent = 'Loading your workspace';
  document.getElementById('authSub').textContent = 'Syncing your boards, deadlines and team.';
  document.getElementById('authInviteNote').style.display = 'none';
  document.getElementById('authTabs').style.display = 'none';
  document.getElementById('authForm').style.display = 'none';
  document.getElementById('authStatus').style.display = '';
  document.getElementById('authStatusText').textContent = 'Loading…';
  document.getElementById('authRetryBtn').style.display = 'none';
  loadCloudWorkspace(ws).then(function(){
    hideAuth();
    toast('Signed in as ' + user.name);
    if(cloud.billingIntent){
      cloud.billingIntent = null;
      try{ history.replaceState(null, '', location.pathname + '#/settings'); }catch(e){}
      location.hash = '#/settings';
      render();
      toast('Choose your plan in Billing below');
    }
  }).catch(function(){ showServiceUnavailable(); });
}
function refreshBell(){
  var bell = document.getElementById('bellBtn');
  if(!bell) return;
  bell.style.display = cloud.user ? '' : 'none';
  if(!cloud.user) return;
  api('/api/notifications?today=' + todayStr()).then(function(r){
    var n = r.json.unread || 0;
    var badge = document.getElementById('bellBadge');
    badge.textContent = n > 9 ? '9+' : n;
    badge.style.display = n ? '' : 'none';
  }).catch(function(){});
}
/* ----- generic panel (notifications / members / workspaces) ----- */
function openPanel(title, html){
  document.getElementById('panelTitle').textContent = title;
  document.getElementById('panelBody').innerHTML = html;
  document.getElementById('panelOverlay').classList.add('open');
}
function closePanel(){ document.getElementById('panelOverlay').classList.remove('open'); }
function showNotifications(){
  openPanel('Notifications', '<p class="card-sub">Loading…</p>');
  api('/api/notifications?today=' + todayStr()).then(function(r){
    var list = r.json.notifications || [];
    var html = list.length ? list.map(function(n){
      return '<div class="panel-row' + (n.read ? '' : ' unread') + '">' +
        '<span class="panel-dot"></span><span style="flex:1">' + esc(n.text) +
        '<br><small>' + esc(relTime(n.at)) + '</small></span></div>';
    }).join('') : '<p class="card-sub">Nothing yet. Assignments, comments and mentions will show up here.</p>';
    html += '<div class="btn-row" style="margin-top:14px">' +
      '<button class="btn btn-ghost btn-sm" id="markReadBtn">Mark all read</button></div>';
    openPanel('Notifications', html);
    document.getElementById('markReadBtn').addEventListener('click', function(){
      api('/api/notifications', {method:'POST', body:{}}).then(function(){
        refreshBell(); closePanel();
      });
    });
  });
}
function showMembers(){
  if(!cloud.user){ showAuth('login'); return; }
  var wsList = cloud.workspaces.map(function(w){
    var active = cloud.workspace && w.id === cloud.workspace.id;
    return '<div class="panel-row"><span style="flex:1"><strong>' + esc(w.name) + '</strong>' +
      '<br><small>' + esc(w.role) + (active ? ' · current' : '') + '</small></span>' +
      (active ? '' : '<button class="btn btn-ghost btn-sm" data-switch-ws="' + esc(w.id) + '">Switch</button>') +
      '</div>';
  }).join('');
  var memberList = cloud.members.map(function(m){
    return '<div class="panel-row"><span class="avatar" style="background:' + avatarBg(m.initials) + '">' +
      esc(m.initials) + '</span><span style="flex:1"><strong>' + esc(m.name) + '</strong>' +
      '<br><small>' + esc(m.email) + ' · ' + esc(m.role) + '</small></span></div>';
  }).join('');
  var canInvite = cloud.workspace &&
    (cloud.workspace.role === 'owner' || cloud.workspace.role === 'admin');
  openPanel('Workspace & team',
    '<p class="card-sub">Your workspaces</p>' + wsList +
    '<p class="card-sub" style="margin-top:18px">Members</p>' + memberList +
    (canInvite
      ? '<div class="btn-row" style="margin-top:16px">' +
        '<button class="btn btn-primary btn-sm" id="inviteBtn">Create invite link</button></div>' +
        '<div id="inviteOut"></div>' +
        '<p class="hint">Anyone with the link can join this workspace for 7 days. Share it privately.</p>'
      : '') +
    '<div class="btn-row" style="margin-top:18px">' +
    '<button class="btn btn-danger btn-sm" id="logoutBtn">Sign out</button></div>');
  document.querySelectorAll('[data-switch-ws]').forEach(function(b){
    b.addEventListener('click', function(){
      var ws = cloud.workspaces.filter(function(w){ return w.id === b.getAttribute('data-switch-ws'); })[0];
      closePanel();
      if(ws) loadCloudWorkspace(ws);
    });
  });
  var inviteBtn = document.getElementById('inviteBtn');
  if(inviteBtn) inviteBtn.addEventListener('click', function(){
    inviteBtn.disabled = true;
    api('/api/invites?workspaceId=' + cloud.workspace.id, {method:'POST', body:{role:'member'}})
    .then(function(r){
      inviteBtn.disabled = false;
      if(r.status !== 201){
        toast(r.json && r.json.message ? r.json.message : 'Could not create invite');
        return;
      }
      var link = location.origin + r.json.invitePath;
      document.getElementById('inviteOut').innerHTML =
        '<div class="field" style="margin-top:12px"><label>Invite link</label>' +
        '<input class="input" id="inviteLink" readonly value="' + esc(link) + '"></div>' +
        '<div class="btn-row"><button class="btn btn-ghost btn-sm" id="copyInviteBtn">Copy link</button></div>';
      document.getElementById('copyInviteBtn').addEventListener('click', function(){
        var input = document.getElementById('inviteLink');
        input.select();
        if(navigator.clipboard) navigator.clipboard.writeText(link);
        else document.execCommand('copy');
        toast('Invite link copied');
      });
    });
  });
  document.getElementById('logoutBtn').addEventListener('click', function(){
    api('/api/auth?action=logout', {method:'POST', body:{}}).then(function(){
      location.reload();
    });
  });
}
/* ----- auth screen ----- */
function showAuth(tab){
  var overlay = document.getElementById('authOverlay');
  overlay.classList.add('open');
  document.getElementById('authStatus').style.display = 'none';
  document.getElementById('authTabs').style.display = '';
  document.getElementById('authForm').style.display = '';
  document.getElementById('authSub').textContent =
    'Your boards, deadlines and team — synced across every device.';
  setAuthTab(tab || 'signup');
  if(cloud.inviteToken){
    document.getElementById('authInviteNote').style.display = '';
  }
}
function showServiceUnavailable(){
  clearStaleLocalData();
  cloud.user = null;
  cloud.workspace = null;
  state = emptyState();
  render();
  var overlay = document.getElementById('authOverlay');
  overlay.classList.add('open');
  document.getElementById('authTitle').textContent = 'Service temporarily unavailable';
  document.getElementById('authSub').textContent =
    'TaskGo accounts are unavailable right now. Please try again in a few minutes.';
  document.getElementById('authInviteNote').style.display = 'none';
  document.getElementById('authTabs').style.display = 'none';
  document.getElementById('authForm').style.display = 'none';
  document.getElementById('authStatus').style.display = '';
  document.getElementById('authStatusText').textContent = 'Your cloud workspace has not been changed.';
  document.getElementById('authRetryBtn').style.display = '';
}
function hideAuth(){ document.getElementById('authOverlay').classList.remove('open'); }
function setAuthTab(tab){
  document.querySelectorAll('[data-auth-tab]').forEach(function(b){
    b.classList.toggle('on', b.getAttribute('data-auth-tab') === tab);
  });
  document.getElementById('authNameField').style.display = tab === 'signup' ? '' : 'none';
  document.getElementById('authSubmit').textContent = tab === 'signup' ? 'Create account' : 'Sign in';
  document.getElementById('authTitle').textContent =
    tab === 'signup' ? 'Create your free workspace' : 'Welcome back';
  document.getElementById('authForm').setAttribute('data-tab', tab);
  document.getElementById('authError').textContent = '';
}
function afterAuth(user, workspaces){
  if(cloud.inviteToken){
    var token = cloud.inviteToken;
    cloud.inviteToken = null;
    try{ history.replaceState(null, '', location.pathname + location.hash); }catch(e){}
    api('/api/invites?action=accept', {method:'POST', body:{token:token}})
    .then(function(r){
      if(r.status === 200 && r.json.workspaces){
        toast('You joined the workspace');
        enterCloud(user, r.json.workspaces,
          r.json.workspaces[r.json.workspaces.length - 1].id);
      } else {
        toast('That invite link is no longer valid');
        enterCloud(user, workspaces);
      }
    });
  } else {
    enterCloud(user, workspaces);
  }
}
function wireCloudUi(){
  document.querySelectorAll('[data-auth-tab]').forEach(function(b){
    b.addEventListener('click', function(){ setAuthTab(b.getAttribute('data-auth-tab')); });
  });
  document.getElementById('authRetryBtn').addEventListener('click', function(){ location.reload(); });
  document.getElementById('authForgot').addEventListener('click', function(e){
    e.preventDefault();
    var email = document.getElementById('authEmail').value.trim();
    if(!email){ document.getElementById('authError').textContent = 'Enter your email first.'; return; }
    api('/api/auth?action=reset-request', {method:'POST', body:{email:email}}).then(function(){
      document.getElementById('authError').textContent =
        'Password reset email is not switched on yet. If you are locked out, contact the workspace owner.';
    });
  });
  document.getElementById('authForm').addEventListener('submit', function(e){
    e.preventDefault();
    var tab = this.getAttribute('data-tab') || 'signup';
    var name = document.getElementById('authName').value.trim();
    var email = document.getElementById('authEmail').value.trim();
    var password = document.getElementById('authPassword').value;
    var err = document.getElementById('authError');
    var btn = document.getElementById('authSubmit');
    btn.disabled = true;
    var body = tab === 'signup'
      ? {name:name, email:email, password:password}
      : {email:email, password:password};
    api('/api/auth?action=' + tab, {method:'POST', body:body}).then(function(r){
      btn.disabled = false;
      if(r.status === 200 || r.status === 201){
        afterAuth(r.json.user, r.json.workspaces);
        return;
      }
      var msgs = {
        email_taken:'That email already has an account — sign in instead.',
        invalid_credentials:'Email or password is incorrect.',
        password_too_short:'Password needs at least 8 characters.',
        invalid_email:'Please enter a valid email address.',
        name_required:'Please enter your name.',
        too_many_attempts:'Too many attempts. Wait a few minutes and try again.',
        cloud_not_configured:'Service temporarily unavailable. Please try again in a few minutes.'
      };
      err.textContent = msgs[r.json.error] || 'Something went wrong. Try again.';
    }).catch(function(){
      btn.disabled = false;
      err.textContent = 'Network error. Check your connection and try again.';
    });
  });
  document.getElementById('bellBtn').addEventListener('click', showNotifications);
  document.getElementById('panelClose').addEventListener('click', closePanel);
  document.getElementById('panelOverlay').addEventListener('click', function(e){
    if(e.target === this) closePanel();
  });
}
/* ----- comments inside the task modal ----- */
function renderModalComments(taskId){
  var box = document.getElementById('modalComments');
  if(!box) return;
  if(!cloud.user || !taskId){ box.innerHTML = ''; return; }
  box.innerHTML = '<p class="card-sub" style="margin-top:18px">Comments</p>' +
    '<div id="commentList"><p class="hint">Loading…</p></div>' +
    '<div class="comment-form"><input class="input" id="commentInput" maxlength="1000" ' +
    'placeholder="Add a comment — @FirstName to mention" aria-label="Add a comment">' +
    '<button type="button" class="btn btn-primary btn-sm" id="commentSend">Post</button></div>';
  function load(){
    api('/api/comments?workspaceId=' + cloud.workspace.id + '&taskId=' + encodeURIComponent(taskId))
    .then(function(r){
      var list = r.json.comments || [];
      var act = r.json.activity || [];
      var actHtml = act.length
        ? '<p class="card-sub" style="margin:16px 0 4px">Activity</p>' + act.map(function(a){
            return '<div class="panel-row"><span style="flex:1">' +
              esc(a.userName || 'Someone') + ' ' +
              esc(a.text.charAt(0).toLowerCase() + a.text.slice(1)) +
              '<br><small>' + esc(relTime(a.at)) + '</small></span></div>';
          }).join('')
        : '';
      document.getElementById('commentList').innerHTML = (list.length ? list.map(function(c){
        return '<div class="panel-row"><span class="avatar" style="background:' +
          avatarBg(c.initials) + '">' + esc(c.initials) + '</span>' +
          '<span style="flex:1"><strong>' + esc(c.userName) + '</strong> ' +
          '<small>' + esc(relTime(c.at)) + '</small><br>' + esc(c.body) + '</span></div>';
      }).join('') : '<p class="hint">No comments yet.</p>') + actHtml;
    });
  }
  load();
  document.getElementById('commentSend').addEventListener('click', function(){
    var input = document.getElementById('commentInput');
    var text = input.value.trim();
    if(!text) return;
    this.disabled = true;
    var btn = this;
    api('/api/comments?workspaceId=' + cloud.workspace.id,
      {method:'POST', body:{taskId:taskId, body:text}}).then(function(r){
      btn.disabled = false;
      if(r.status === 201){ input.value = ''; load(); }
      else toast('Could not post comment');
    });
  });
}

/* ----- billing (Paddle) ----- */
var billingInterval = 'monthly';
function usageBar(label, used, limit){
  var pct = limit ? Math.min(100, Math.round(used / limit * 100)) : 0;
  return '<div class="usage-row"><div class="u-head"><span>' + esc(label) + '</span><span>' +
    used + (limit ? ' of ' + limit : ' · unlimited') + '</span></div>' +
    (limit ? '<div class="rate-bar" style="margin-top:8px"><i style="width:' + pct + '%"></i></div>' : '') +
    '</div>';
}
function loadBilling(){
  var card = document.getElementById('billingCard');
  if(!card || !cloud.workspace) return;
  api('/api/billing?workspaceId=' + cloud.workspace.id).then(function(r){
    if(!document.getElementById('billingCard')) return;
    if(r.status !== 200){
      card.innerHTML = '<h3>Billing</h3><p class="card-sub">Could not load billing right now.</p>';
      return;
    }
    renderBilling(r.json);
  }).catch(function(){
    if(document.getElementById('billingCard'))
      card.innerHTML = '<h3>Billing</h3><p class="card-sub">Could not load billing right now.</p>';
  });
}
function renderBilling(b){
  var card = document.getElementById('billingCard');
  if(!card) return;
  var planName = b.plan.charAt(0).toUpperCase() + b.plan.slice(1);
  var statusNote = b.planStatus && b.planStatus !== 'active'
    ? ' · ' + esc(b.planStatus.replace(/_/g, ' ')) : '';
  var renewNote = b.currentPeriodEnd
    ? '<p class="hint">Current period ends ' +
      esc(new Date(b.currentPeriodEnd).toLocaleDateString()) + '.</p>' : '';
  var paid = (b.plans || []).filter(function(p){ return p.id !== 'starter'; });
  var plansHtml = paid.map(function(p){
    var price = billingInterval === 'yearly' ? p.yearly : p.monthly;
    var current = b.plan === p.id;
    return '<div class="billing-plan' + (current ? ' current' : '') + '">' +
      '<h4>' + esc(p.name) + (current ? ' · current plan' : '') + '</h4>' +
      '<div class="bp-price">$' + price + '</div>' +
      '<div class="bp-per">per user / month' +
      (billingInterval === 'yearly' ? ', billed yearly' : ', billed monthly') + '</div>' +
      '<p class="hint">' + (p.limits.members ? 'Up to ' + p.limits.members + ' members'
        : 'Unlimited members') + ' · unlimited tasks</p>' +
      (current
        ? '<button class="btn btn-ghost btn-sm" disabled>Current plan</button>'
        : '<button class="btn btn-primary btn-sm" data-upgrade="' + p.id + '"' +
          (b.canManage ? '' : ' disabled') + '>Upgrade to ' + esc(p.name) + '</button>') +
      '</div>';
  }).join('');
  card.innerHTML = '<h3>Billing</h3>' +
    '<p class="card-sub">Current plan: <strong>' + esc(planName) + '</strong>' + statusNote + '</p>' +
    renewNote +
    usageBar('Members', b.usage.members, b.limits.members) +
    usageBar('Tasks', b.usage.tasks, b.limits.tasks) +
    (b.billingConfigured
      ? '<div class="seg" style="max-width:280px;margin-top:20px" role="group" aria-label="Billing interval">' +
        '<button type="button" data-bill-interval="monthly" class="' +
          (billingInterval === 'monthly' ? 'on-medium' : '') + '">Monthly</button>' +
        '<button type="button" data-bill-interval="yearly" class="' +
          (billingInterval === 'yearly' ? 'on-medium' : '') + '">Yearly · save ~20%</button></div>' +
        '<div class="billing-plans">' + plansHtml + '</div>' +
        (b.canManage ? '' : '<p class="hint">Only workspace owners and admins can change billing.</p>') +
        (b.hasSubscription
          ? '<div class="btn-row"><button class="btn btn-ghost btn-sm" id="portalBtn">Manage billing</button></div>' +
            '<p class="hint">Invoices, payment method and cancellation live in the secure Paddle customer portal.</p>'
          : '')
      : '<div class="note">Paid plans are launching soon. Your Starter workspace stays free — ' +
        'upgrade options will appear here when billing opens.</div>');
  card.querySelectorAll('[data-bill-interval]').forEach(function(btn){
    btn.addEventListener('click', function(){
      billingInterval = btn.getAttribute('data-bill-interval');
      renderBilling(b);
    });
  });
  card.querySelectorAll('[data-upgrade]').forEach(function(btn){
    btn.addEventListener('click', function(){
      startCheckout(btn.getAttribute('data-upgrade'), btn);
    });
  });
  var portalBtn = document.getElementById('portalBtn');
  if(portalBtn) portalBtn.addEventListener('click', function(){
    portalBtn.disabled = true;
    api('/api/billing/portal?workspaceId=' + cloud.workspace.id, {method:'POST', body:{}})
    .then(function(r){
      portalBtn.disabled = false;
      if(r.status === 200 && r.json.url){ location.href = r.json.url; return; }
      toast((r.json && r.json.message) || 'Could not open billing portal');
    }).catch(function(){ portalBtn.disabled = false; toast('Network error. Try again.'); });
  });
}
var paddleLoading = null;
function loadPaddle(){
  if(window.Paddle) return Promise.resolve(window.Paddle);
  if(!paddleLoading){
    paddleLoading = new Promise(function(resolve, reject){
      var script = document.createElement('script');
      script.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
      script.onload = function(){ resolve(window.Paddle); };
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }
  return paddleLoading;
}
function startCheckout(plan, btn){
  btn.disabled = true;
  api('/api/billing/checkout?workspaceId=' + cloud.workspace.id,
    {method:'POST', body:{plan:plan, interval:billingInterval}})
  .then(function(r){
    if(r.status !== 200){
      btn.disabled = false;
      toast((r.json && r.json.message) || 'Billing is launching soon.');
      return null;
    }
    var cfg = r.json;
    return loadPaddle().then(function(Paddle){
      btn.disabled = false;
      if(cfg.environment === 'sandbox' && Paddle.Environment) Paddle.Environment.set('sandbox');
      Paddle.Initialize({
        token: cfg.clientToken,
        eventCallback: function(ev){
          if(ev && ev.name === 'checkout.completed'){
            toast('Payment complete — your plan is updating…');
            setTimeout(loadBilling, 2500);
            setTimeout(loadBilling, 7000);
          }
        }
      });
      Paddle.Checkout.open({
        items: [{priceId: cfg.priceId, quantity: cfg.quantity}],
        customer: {email: cfg.customerEmail},
        customData: cfg.customData,
        settings: {displayMode:'overlay',
          successUrl: location.origin + '/app.html#/settings'}
      });
    });
  }).catch(function(){
    btn.disabled = false;
    toast('Could not open checkout. Try again.');
  });
}
function cloudSettingsCard(){
  if(!cloud.configured || !cloud.user) return '';
  return '<section class="card" style="margin-top:18px"><h3>Cloud workspace</h3>' +
    '<p class="card-sub">Signed in as ' + esc(cloud.user.name) + ' (' + esc(cloud.user.email) +
    ') · ' + esc(cloud.workspace ? cloud.workspace.name : '') + ' · ' +
    cloud.members.length + ' member' + (cloud.members.length === 1 ? '' : 's') + '</p>' +
    '<p class="hint">Tasks sync to your cloud workspace automatically.</p>' +
    '<div class="btn-row"><button class="btn btn-primary btn-sm" id="membersBtn">Team &amp; invites</button>' +
    '<button class="btn btn-danger btn-sm" id="logoutBtn2">Sign out</button></div></section>';
}
function wireCloudSettings(){
  var m = document.getElementById('membersBtn');
  if(m) m.addEventListener('click', showMembers);
  var l = document.getElementById('logoutBtn2');
  if(l) l.addEventListener('click', function(){
    api('/api/auth?action=logout', {method:'POST', body:{}}).then(function(){ location.reload(); });
  });
}
function bootCloud(){
  var params = new URLSearchParams(location.search);
  cloud.inviteToken = params.get('invite');
  cloud.billingIntent = params.get('plan');
  wireCloudUi();
  api('/api/health').then(function(r){
    cloud.configured = !!(r.json && r.json.cloudConfigured);
    if(!cloud.configured){
      showServiceUnavailable();
      return null;
    }
    return api('/api/auth?action=me').then(function(me){
      if(me.status === 200){
        afterAuth(me.json.user, me.json.workspaces);
      } else if(me.status === 401){
        clearStaleLocalData();
        showAuth(cloud.inviteToken ? 'signup' : 'login');
      } else {
        showServiceUnavailable();
      }
    });
  }).catch(function(){
    showServiceUnavailable();
  });
}

/* ================= Boot ================= */
state = loadState();
buildNav();
applyAccent();
route = currentRoute();
render();
bootCloud();
window.addEventListener('hashchange', function(){
  route = currentRoute();
  render();
  window.scrollTo(0, 0);
});
