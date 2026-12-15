'use strict';
/* ================= Helpers (pure) ================= */
function esc(s){
  return String(s == null ? '' : s)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
function pad(n){ return String(n).padStart(2,'0'); }
function dateStr(d){ return d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate()); }
function todayStr(){ return dateStr(new Date()); }
function offsetDate(days){
  var d = new Date(); d.setDate(d.getDate() + days); return dateStr(d);
}
function parseDate(s){
  if(!s) return null;
  var p = s.split('-'); if(p.length !== 3) return null;
  return new Date(+p[0], +p[1]-1, +p[2]);
}
function fmtDate(s){
  var d = parseDate(s); if(!d) return '';
  return d.toLocaleDateString('en-GB',{day:'numeric',month:'short'});
}
function fmtDateFull(d){
  return d.toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
}
function isOverdue(t){ return !!t.due && t.due < todayStr() && t.status !== 'done'; }
function isDueToday(t){ return t.due === todayStr() && t.status !== 'done'; }
function relTime(ts){
  var diff = Date.now() - ts;
  var m = Math.floor(diff/60000);
  if(m < 1) return 'just now';
  if(m < 60) return m + 'm ago';
  var h = Math.floor(m/60);
  if(h < 24) return h + 'h ago';
  var d = Math.floor(h/24);
  if(d < 7) return d + 'd ago';
  return new Date(ts).toLocaleDateString('en-GB',{day:'numeric',month:'short'});
}
function initialsOf(name){
  var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if(!parts.length) return 'G';
  if(parts.length === 1) return parts[0].slice(0,2).toUpperCase();
  return (parts[0][0] + parts[parts.length-1][0]).toUpperCase();
}
function uid(){ return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2,8); }

function computeStats(tasks){
  var total = tasks.length;
  var done = 0, inProgress = 0, overdue = 0;
  var byStatus = {todo:0, process:0, review:0, done:0};
  var byPriority = {low:0, medium:0, high:0};
  tasks.forEach(function(t){
    if(byStatus.hasOwnProperty(t.status)) byStatus[t.status]++;
    if(byPriority.hasOwnProperty(t.priority)) byPriority[t.priority]++;
    if(t.status === 'done') done++;
    if(t.status === 'process' || t.status === 'review') inProgress++;
    if(isOverdue(t)) overdue++;
  });
  var weekAgo = Date.now() - 7*24*60*60*1000;
  var completedWeek = tasks.filter(function(t){
    return t.status === 'done' && t.completedAt && t.completedAt >= weekAgo;
  }).length;
  return {
    total: total, done: done, inProgress: inProgress, overdue: overdue,
    byStatus: byStatus, byPriority: byPriority, completedWeek: completedWeek,
    rate: total ? Math.round(done/total*100) : 0
  };
}
function completionsLast7(tasks){
  var days = [];
  for(var i = 6; i >= 0; i--){
    var d = new Date(); d.setDate(d.getDate() - i);
    var key = dateStr(d);
    var count = tasks.filter(function(t){
      return t.completedAt && dateStr(new Date(t.completedAt)) === key;
    }).length;
    days.push({key:key, label:d.toLocaleDateString('en-GB',{weekday:'short'}).slice(0,2), count:count, isToday:i===0});
  }
  return days;
}

/* ================= Constants ================= */
var STATUSES = [
  {id:'todo',    label:'To Do',     dot:'#f06595'},
  {id:'process', label:'In Process',dot:'#4c7dff'},
  {id:'review',  label:'In Review', dot:'#f5a623'},
  {id:'done',    label:'Completed', dot:'#2fbf71'}
];
var STATUS_LABEL = {todo:'To Do', process:'In Process', review:'In Review', done:'Completed'};
var ACCENTS = {
  violet:{name:'Violet', v:'#6c3bff', v2:'#8b5cff', deep:'#5527e0', soft2:'#efefff'},
  indigo:{name:'Indigo', v:'#4f46e5', v2:'#6366f1', deep:'#3730a3', soft2:'#eef2ff'},
  teal:  {name:'Teal',   v:'#0d9488', v2:'#14b8a6', deep:'#0f766e', soft2:'#ccfbf1'},
  rose:  {name:'Rose',   v:'#e11d48', v2:'#fb7185', deep:'#be123c', soft2:'#ffe4e6'},
  amber: {name:'Amber',  v:'#d97706', v2:'#f59e0b', deep:'#b45309', soft2:'#fef3c7'}
};
var ICONS = {
  dashboard:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7.5" height="9" rx="2"/><rect x="13.5" y="3" width="7.5" height="5.5" rx="2"/><rect x="13.5" y="11.5" width="7.5" height="9.5" rx="2"/><rect x="3" y="15" width="7.5" height="6" rx="2"/></svg>',
  tasks:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 6 1.8 1.8L9 4"/><path d="M12.5 6H21"/><path d="m3.5 12.5 1.8 1.8L9 10.5"/><path d="M12.5 12.5H21"/><path d="m3.5 19 1.8 1.8L9 17"/><path d="M12.5 19H21"/></svg>',
  boards:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="5.2" height="16" rx="1.8"/><rect x="9.4" y="4" width="5.2" height="11" rx="1.8"/><rect x="15.8" y="4" width="5.2" height="14" rx="1.8"/></svg>',
  calendar:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  reports:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-8M22 20H2" transform="translate(-1 0)"/></svg>',
  settings:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/></svg>',
  check:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11"/></svg>',
  clock:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
  alert:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5 22 20H2Z"/><path d="M12 10v4.5M12 17.4v.1"/></svg>',
  layers:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 9.5 5L12 13 2.5 8Z"/><path d="m2.5 13 9.5 5 9.5-5"/></svg>',
  plus:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  move:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/></svg>',
  edit:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4.2 1.2L5 15Z"/></svg>',
  trash:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13"/></svg>',
  chevL:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 5.5-6.5 6.5 6.5 6.5"/></svg>',
  repeat:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2.5 3.5 3.5L17 9.5"/><path d="M3 12.5v-1a4 4 0 0 1 4-4h13.5"/><path d="m7 21.5-3.5-3.5L7 14.5"/><path d="M21 11.5v1a4 4 0 0 1-4 4H3.5"/></svg>',
  list:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1 1 2-2.5M3.5 12l1 1 2-2.5M3.5 18l1 1 2-2.5"/></svg>',
  briefcase:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7.5" width="18" height="12.5" rx="2.5"/><path d="M9 7.5V6a3 3 0 0 1 3-3h0a3 3 0 0 1 3 3v1.5M3 13h18"/></svg>',
  rocket:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 15c-1.5 1.2-2 5-2 5s3.8-.5 5-2M14 4c3-2 7-2 7-2s0 4-2 7l-8.5 8.5a2.1 2.1 0 0 1-3-3Z"/><circle cx="15" cy="9" r="1.8"/></svg>',
  users:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 20c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5M16 5.6a3.5 3.5 0 0 1 0 5.8M18.5 15.4c1.6.7 2.7 2.2 3 4.6"/></svg>',
  sun:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5 5l1.8 1.8M17.2 17.2 19 19M19 5l-1.8 1.8M6.8 17.2 5 19"/></svg>',
  card:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3 10h18M7 15h4"/></svg>',
  logout:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3M16 17l5-5-5-5M21 12H9"/></svg>',
  template:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 21V9"/></svg>',
  chevR:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m9.5 5.5 6.5 6.5-6.5 6.5"/></svg>'
};
var ROUTES = [
  {id:'dashboard', label:'Dashboard', icon:'dashboard'},
  {id:'tasks',     label:'My Tasks',  icon:'tasks'},
  {id:'boards',    label:'Boards',    icon:'boards'},
  {id:'calendar',  label:'Calendar',  icon:'calendar'},
  {id:'reports',   label:'Reports',   icon:'reports'},
  {id:'settings',  label:'Settings',  icon:'settings'}
];
var AVATAR_COLORS = ['#6c3bff','#2456c8','#0d7a44','#c2255c','#9a6200','#0d9488','#be123c','#3730a3'];
function avatarBg(initials){
  var s = String(initials || '?'), h = 0;
  for(var i=0;i<s.length;i++) h = (h*31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

/* ================= State ================= */
var ACCENT_KEY = 'taskgo_accent';
var state = null;

function emptyState(){
  var accent = 'violet';
  try{
    var savedAccent = localStorage.getItem(ACCENT_KEY);
    if(savedAccent && ACCENTS.hasOwnProperty(savedAccent)) accent = savedAccent;
  }catch(e){}
  return {
    tasks: [],
    activity: [],
    settings: {profileName:'', workspaceName:'My workspace', accent:accent}
  };
}
function clearStaleLocalData(){
  try{
    var stale = [];
    for(var i = 0; i < localStorage.length; i++){
      var key = localStorage.key(i);
      if(key && key !== ACCENT_KEY &&
         (key.indexOf('taskgo_') === 0 || key === 'taskgo-signup')) stale.push(key);
    }
    stale.forEach(function(key){ localStorage.removeItem(key); });
  }catch(e){}
}
function loadState(){
  return emptyState();
}
function save(){
  try{ localStorage.setItem(ACCENT_KEY, state.settings.accent || 'violet'); }catch(e){}
  if(typeof cloudSyncDiff === 'function') cloudSyncDiff();
}
function displayName(){
  if(typeof cloud !== 'undefined' && cloud.user) return cloud.user.name;
  if(state.settings.profileName && state.settings.profileName.trim()) return state.settings.profileName.trim();
  return '';
}
function logActivity(type, text){
  state.activity.unshift({id:uid(), type:type, text:text, ts:Date.now()});
  if(state.activity.length > 100) state.activity = state.activity.slice(0,100);
}
function findTask(id){
  for(var i=0;i<state.tasks.length;i++) if(state.tasks[i].id === id) return state.tasks[i];
  return null;
}

/* ================= UI state ================= */
var route = 'dashboard';
var searchQuery = '';
var filterStatus = 'all';
var filterPriority = 'all';
var sortByDue = false;
var calCursor = (function(){ var d = new Date(); return {y:d.getFullYear(), m:d.getMonth()}; })();
var editingId = null;
var modalPriority = 'medium';
var deleteArmed = false;
var boardTag = 'all', boardAssignee = 'all', boardPriority = 'all';
var modalSubtasks = [];

var viewEl = document.getElementById('view');
var titleEl = document.getElementById('pageTitle');

function applyAccent(){
  var a = ACCENTS[state.settings.accent] || ACCENTS.violet;
  var r = document.documentElement.style;
  r.setProperty('--violet', a.v);
  r.setProperty('--violet2', a.v2);
  r.setProperty('--violet-deep', a.deep);
  r.setProperty('--soft2', a.soft2);
  var diamonds = document.querySelectorAll('.logo-diamond');
  diamonds.forEach(function(el){ el.setAttribute('fill', a.v.toUpperCase()); });
}
function refreshChrome(){
  var name = displayName();
  var ws = state.settings.workspaceName || 'My workspace';
  document.getElementById('wsName').textContent = ws;
  document.getElementById('wsBadge').textContent = (ws.trim()[0] || 'M').toUpperCase();
  document.getElementById('sideUserName').textContent = name || 'Your workspace';
  document.getElementById('sideUserRole').textContent =
    (typeof cloud !== 'undefined' && cloud.user && cloud.workspace)
      ? (cloud.workspace.role + ' · cloud')
      : 'Sign in required';
  var ini = name ? initialsOf(name) : 'Y';
  document.getElementById('sideAvatar').textContent = ini;
  document.getElementById('topAvatar').textContent = ini;
  var open = state.tasks.filter(function(t){ return t.status !== 'done'; }).length;
  document.querySelectorAll('[data-nav-count]').forEach(function(el){
    el.textContent = open;
    el.style.display = open ? '' : 'none';
  });
}
function buildNav(){
  var side = ROUTES.map(function(r){
    return '<a href="#/' + r.id + '" data-route="' + r.id + '">' + ICONS[r.icon] +
      '<span>' + r.label + '</span>' +
      (r.id === 'tasks' ? '<span class="count" data-nav-count></span>' : '') + '</a>';
  }).join('');
  document.getElementById('sideNav').innerHTML = side;
  document.getElementById('bottomNav').innerHTML = ROUTES.map(function(r){
    var short = r.id === 'tasks' ? 'Tasks' : r.label;
    return '<a href="#/' + r.id + '" data-route="' + r.id + '" aria-label="' + r.label + '">' +
      ICONS[r.icon] + '<span>' + short + '</span></a>';
  }).join('');
}
function markActiveNav(){
  document.querySelectorAll('[data-route]').forEach(function(a){
    var on = a.getAttribute('data-route') === route;
    a.classList.toggle('active', on);
    if(on) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');
  });
  var r = ROUTES.filter(function(x){ return x.id === route; })[0];
  titleEl.textContent = r ? r.label : 'Dashboard';
  document.title = 'TaskGo — ' + (r ? r.label : 'Dashboard');
}

/* ================= Search ================= */
function matchesSearch(t){
  if(!searchQuery) return true;
  var q = searchQuery.toLowerCase();
  return t.title.toLowerCase().indexOf(q) !== -1 ||
    (t.desc || '').toLowerCase().indexOf(q) !== -1 ||
    (t.tags || []).join(' ').toLowerCase().indexOf(q) !== -1;
}
function visibleTasks(){ return state.tasks.filter(matchesSearch); }
function updateSearchMeta(){
  var meta = document.getElementById('searchMeta');
  if(searchQuery){
    meta.classList.add('show');
    var n = visibleTasks().length;
    document.getElementById('searchCount').textContent = n + (n === 1 ? ' match' : ' matches');
  } else {
    meta.classList.remove('show');
  }
}

/* ================= Toasts ================= */
function toast(msg){
  var box = document.getElementById('toasts');
  var el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = '<span class="t-dot">' + ICONS.check + '</span><span>' + esc(msg) + '</span>';
  box.appendChild(el);
  setTimeout(function(){
    el.classList.add('out');
    setTimeout(function(){ el.remove(); }, 320);
  }, 2600);
}

/* ================= Shared fragments ================= */
function dueHtml(t){
  if(!t.due) return '';
  var cls = 'due', label = fmtDate(t.due);
  if(isOverdue(t)){ cls += ' overdue'; label = 'Overdue · ' + label; }
  else if(isDueToday(t)){ cls += ' today'; label = 'Today'; }
  else if(t.due === offsetDate(1)) label = 'Tomorrow';
  return '<span class="' + cls + '">' + ICONS.clock + esc(label) + '</span>';
}
function avatarHtml(initials){
  var ini = (initials || '?').toUpperCase();
  return '<span class="avatar sm" style="background:' + avatarBg(ini) + '" title="' + esc(ini) + '" aria-label="Assignee ' + esc(ini) + '">' + esc(ini) + '</span>';
}
function ringHtml(pct, size){
  size = size || 118;
  var stroke = 11, r = (size - stroke) / 2, c = 2 * Math.PI * r;
  var filled = c * Math.min(100, Math.max(0, pct)) / 100;
  return '<div class="ring-wrap" style="width:' + size + 'px;height:' + size + 'px">' +
    '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" role="img" aria-label="' + pct + '% complete">' +
    '<circle cx="' + size/2 + '" cy="' + size/2 + '" r="' + r + '" fill="none" stroke="#eef0f7" stroke-width="' + stroke + '"/>' +
    '<circle cx="' + size/2 + '" cy="' + size/2 + '" r="' + r + '" fill="none" stroke="url(#ringGrad)" stroke-width="' + stroke + '" stroke-linecap="round" stroke-dasharray="' + filled + ' ' + c + '"/>' +
    '<defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="var(--violet2)"/><stop offset="1" stop-color="var(--violet-deep)"/></linearGradient></defs></svg>' +
    '<div class="ring-center"><div><b>' + pct + '%</b><span>complete</span></div></div></div>';
}
function emptyHtml(title, text, withButton){
  return '<div class="empty"><div class="e-icon">' + ICONS.layers + '</div>' +
    '<p><strong>' + esc(title) + '</strong><br>' + esc(text) + '</p>' +
    (withButton ? '<button class="btn btn-primary btn-sm" data-action="new-task">+ New Task</button>' : '') +
    '</div>';
}

/* ================= Views ================= */
function viewDashboard(){
  var name = displayName();
  var first = name ? name.split(/\s+/)[0] : '';
  var hour = new Date().getHours();
  var greet = hour < 12 ? 'Good morning' : (hour < 18 ? 'Good afternoon' : 'Good evening');
  var s = computeStats(state.tasks);
  var dueToday = state.tasks.filter(isDueToday)
    .sort(function(a,b){ return a.title.localeCompare(b.title); });
  var overdueList = state.tasks.filter(isOverdue)
    .sort(function(a,b){ return a.due < b.due ? -1 : 1; });
  var focus = dueToday.concat(overdueList.filter(function(t){
    return dueToday.indexOf(t) === -1;
  })).slice(0,6);
  var days = completionsLast7(state.tasks);
  var max = Math.max(1, Math.max.apply(null, days.map(function(d){ return d.count; })));
  var feedIcons = {
    create:{icon:'plus', bg:'var(--soft2)', fg:'var(--violet)'},
    complete:{icon:'check', bg:'var(--green-bg)', fg:'#0d7a44'},
    move:{icon:'move', bg:'var(--blue-bg)', fg:'#2456c8'},
    edit:{icon:'edit', bg:'var(--amber-bg)', fg:'#9a6200'},
    delete:{icon:'trash', bg:'#ffe0ea', fg:'#c2255c'}
  };

  var html = '<section class="greet"><h2>' + greet + (first ? ', ' + esc(first) : '') + '</h2>' +
    '<p>' + esc(fmtDateFull(new Date())) + ' · ' + esc(state.settings.workspaceName || 'My workspace') +
    (name ? '' : ' · Set your name in Settings to personalise this space') + '</p></section>';

  html += '<div class="stat-grid">' +
    statCard('si-violet','layers', s.total, 'Total tasks') +
    statCard('si-green','check', s.done, 'Completed') +
    statCard('si-blue','clock', s.inProgress, 'In progress') +
    statCard('si-red','alert', s.overdue, 'Overdue') +
    '</div>';

  html += '<div class="dash-grid"><div style="display:flex;flex-direction:column;gap:16px;min-width:0">';

  html += '<section class="card"><h3>Progress</h3><p class="card-sub">Completion across this workspace</p>' +
    '<div class="ring-row" style="margin-top:18px">' + ringHtml(s.rate) +
    '<div style="min-width:0"><p style="font-size:14px;line-height:1.6;color:var(--gray)">' +
    (s.total === 0
      ? 'No tasks yet. Create your first one and start tracking progress here.'
      : '<strong style="color:var(--ink)">' + s.done + ' of ' + s.total + '</strong> tasks completed' +
        (s.overdue ? ', with <strong style="color:var(--danger)">' + s.overdue + ' overdue</strong> needing attention.' : '. Nothing overdue — nicely done.')) +
    '</p>' + (s.total === 0
      ? '<button class="btn btn-primary btn-sm" data-action="new-task" style="margin-top:14px">Create your first task</button>'
      : '<button class="btn btn-ghost btn-sm" data-action="goto" data-to="boards" style="margin-top:14px">Open boards</button>') + '</div></div>' +
    '<h3 style="margin-top:26px;font-size:13.5px">Completed — last 7 days</h3>' +
    '<div class="mini-chart" role="img" aria-label="Tasks completed per day, last 7 days">' +
    days.map(function(d){
      var h = d.count === 0 ? 5 : Math.max(14, Math.round(d.count / max * 100));
      return '<div class="mc-col"><span class="mc-val' + (d.count === 0 ? ' zero' : '') + '">' + d.count + '</span>' +
        '<div class="mc-bar' + (d.isToday ? ' hot' : '') + (d.count === 0 ? ' zero' : '') + '" style="height:' + h + '%"></div>' +
        '<span class="mc-lab">' + esc(d.label) + '</span></div>';
    }).join('') + '</div></section>';

  html += '<section class="card"><h3>Due today &amp; overdue</h3><p class="card-sub">Select a task to open it</p>';
  if(!focus.length){
    html += emptyHtml('All clear', 'Nothing is due today and nothing is overdue.', false);
  } else {
    html += '<div class="due-list">' + focus.map(function(t){
      return '<button class="due-row" data-action="edit-task" data-id="' + t.id + '">' +
        '<span class="d-title">' + esc(t.title) + '</span>' +
        '<span class="pill pill-' + t.priority + '">' + t.priority + '</span>' + dueHtml(t) + '</button>';
    }).join('') + '</div>';
  }
  html += '</section></div>';

  html += '<section class="card"><h3>Recent activity</h3><p class="card-sub">Latest changes in this workspace</p>';
  if(!state.activity.length){
    html += emptyHtml('No activity yet', 'Create, move or complete a task and it will show up here.', false);
  } else {
    html += '<div class="feed">' + state.activity.slice(0,8).map(function(a){
      var f = feedIcons[a.type] || feedIcons.edit;
      return '<div class="feed-row"><span class="feed-dot" style="background:' + f.bg + ';color:' + f.fg + '">' + ICONS[f.icon] + '</span>' +
        '<span class="f-text">' + esc(a.who || 'You') + ' ' + esc(a.text) + '</span><time>' + relTime(a.ts) + '</time></div>';
    }).join('') + '</div>';
  }
  html += '</section></div>';
  return html;
}
function statCard(cls, icon, num, label){
  return '<div class="stat-card"><div class="s-icon ' + cls + '">' + ICONS[icon] + '</div>' +
    '<div class="s-num">' + num + '</div><div class="s-label">' + label + '</div></div>';
}

var TAG_COLORS = [
  ['#ffe0ea','#c2255c'],['#dbe7ff','#2456c8'],['#ffe9c4','#9a6200'],
  ['#c9f2dc','#0d7a44'],['#e5dbff','#5f3dc4'],['#c5f6fa','#0b7285'],
  ['#ffd8a8','#a85b00'],['#fcc2d7','#a61e4d']
];
function tagStyle(tag){
  var h = 0, str = String(tag || '');
  for(var i=0;i<str.length;i++) h = (h*31 + str.charCodeAt(i)) >>> 0;
  var c = TAG_COLORS[h % TAG_COLORS.length];
  return 'background:' + c[0] + ';color:' + c[1] + ';border-color:transparent;font-weight:700';
}
function tagHtml(tag){ return '<span class="tag" style="' + tagStyle(tag) + '">' + esc(tag) + '</span>'; }
function subtaskProgressHtml(t){
  var subs = t.subtasks || [];
  if(!subs.length) return '';
  var done = subs.filter(function(x){ return x.done; }).length;
  return '<span class="tc-sub' + (done === subs.length ? ' done-all' : '') + '">' +
    ICONS.list.replace('<svg','<svg width="12" height="12"') + done + '/' + subs.length + '</span>';
}
function taskCardHtml(t){
  return '<article class="task-card' + (t.status === 'done' ? ' is-done' : '') + '" draggable="true" ' +
    'data-drag="' + t.id + '" data-action="edit-task" data-id="' + t.id + '" tabindex="0" role="button" ' +
    'aria-label="Open task: ' + esc(t.title) + '">' +
    '<div class="tc-top"><span class="pill pill-' + t.priority + '">' + t.priority + '</span>' + dueHtml(t) + '</div>' +
    '<h5>' + esc(t.title) + '</h5>' +
    ((t.tags && t.tags.length)
      ? '<div class="tc-tags">' + t.tags.map(tagHtml).join('') + '</div>'
      : '') +
    '<div class="tc-foot">' + subtaskProgressHtml(t) +
    (t.repeat && t.repeat !== 'none'
      ? '<span class="tc-repeat">' + ICONS.repeat.replace('<svg','<svg width="11" height="11"') + esc(t.repeat) + '</span>' : '') +
    avatarHtml(t.assignee) + '</div></article>';
}
function viewBoards(){
  var allTags = {}, assignees = {};
  state.tasks.forEach(function(t){
    (t.tags || []).forEach(function(tag){ allTags[tag] = true; });
    if(t.assignee) assignees[t.assignee] = true;
  });
  var tasks = visibleTasks().filter(function(t){
    return (boardTag === 'all' || (t.tags || []).indexOf(boardTag) !== -1) &&
      (boardAssignee === 'all' || t.assignee === boardAssignee) &&
      (boardPriority === 'all' || t.priority === boardPriority);
  });
  var filtersOn = boardTag !== 'all' || boardAssignee !== 'all' || boardPriority !== 'all';
  var html = '<div class="board-toolbar">' +
    '<button class="btn btn-ghost btn-sm" data-action="templates">' +
      ICONS.template.replace('<svg','<svg width="16" height="16"') + ' Templates</button>' +
    '<label style="font-size:12px;font-weight:700;color:var(--gray)">Tag ' +
      '<select class="select" id="boardTag" aria-label="Filter board by tag">' +
      '<option value="all"' + (boardTag==='all'?' selected':'') + '>All tags</option>' +
      Object.keys(allTags).sort().map(function(tag){
        return '<option value="' + esc(tag) + '"' + (boardTag===tag?' selected':'') + '>' + esc(tag) + '</option>';
      }).join('') + '</select></label>' +
    '<label style="font-size:12px;font-weight:700;color:var(--gray)">Assignee ' +
      '<select class="select" id="boardAssignee" aria-label="Filter board by assignee">' +
      '<option value="all"' + (boardAssignee==='all'?' selected':'') + '>Everyone</option>' +
      Object.keys(assignees).sort().map(function(a){
        return '<option value="' + esc(a) + '"' + (boardAssignee===a?' selected':'') + '>' + esc(a) + '</option>';
      }).join('') + '</select></label>' +
    '<label style="font-size:12px;font-weight:700;color:var(--gray)">Priority ' +
      '<select class="select" id="boardPriority" aria-label="Filter board by priority">' +
      '<option value="all"' + (boardPriority==='all'?' selected':'') + '>All</option>' +
      ['low','medium','high'].map(function(pr){
        return '<option value="' + pr + '"' + (boardPriority===pr?' selected':'') + '>' +
          pr[0].toUpperCase() + pr.slice(1) + '</option>';
      }).join('') + '</select></label>' +
    (filtersOn ? '<button class="toggle-btn" data-action="clear-board-filters">Clear filters</button>' : '') +
    '<span class="spacer"></span>' +
    '<span style="font-size:12.5px;color:var(--gray2);font-weight:700">' + tasks.length +
      ' task' + (tasks.length===1?'':'s') + '</span></div>';
  if(searchQuery){
    html += '<p style="font-size:13px;color:var(--gray);font-weight:600;margin-bottom:14px">Showing ' +
      tasks.length + ' task' + (tasks.length === 1 ? '' : 's') + ' matching “' + esc(searchQuery) + '”</p>';
  }
  if(!state.tasks.length && !searchQuery){
    html += '<div class="card" style="margin-bottom:16px"><div class="empty">' +
      '<div class="e-icon">' + ICONS.layers + '</div>' +
      '<p><strong>Your board is empty</strong><br>Create your first task, or start from a template.</p>' +
      '<div class="btn-row" style="justify-content:center">' +
      '<button class="btn btn-primary btn-sm" data-action="new-task">+ New Task</button>' +
      '<button class="btn btn-ghost btn-sm" data-action="templates">Browse templates</button>' +
      '</div></div></div>';
  }
  html += '<div class="board">' + STATUSES.map(function(st){
    var col = tasks.filter(function(t){ return t.status === st.id; })
      .sort(function(a,b){ return (a.due || '9999') < (b.due || '9999') ? -1 : 1; });
    return '<section class="col col-' + st.id + '" data-col="' + st.id + '" aria-label="' + st.label + ' column">' +
      '<h4><span class="cdot" style="background:' + st.dot + '"></span>' + st.label +
      '<span class="n">' + col.length + '</span></h4>' +
      (col.length ? col.map(taskCardHtml).join('') : '<p class="col-empty">No tasks here yet</p>') +
      '<form class="quick-add" data-quick-add="' + st.id + '">' +
        '<input type="text" maxlength="140" placeholder="Quick add — type &amp; Enter" ' +
          'aria-label="Quick add task to ' + st.label + '" autocomplete="off">' +
        '<button type="submit" aria-label="Add task to ' + st.label + '">+</button></form>' +
      '</section>';
  }).join('') + '</div>';
  html += '<p style="font-size:12px;color:var(--gray2);font-weight:600;margin-top:16px">Drag cards between columns, or select a card and change its status. Press Ctrl/⌘ K to jump anywhere.</p>';
  return html;
}

function viewTasks(){
  var tasks = visibleTasks().filter(function(t){
    return (filterStatus === 'all' || t.status === filterStatus) &&
           (filterPriority === 'all' || t.priority === filterPriority);
  });
  if(sortByDue){
    tasks = tasks.slice().sort(function(a,b){
      if(!a.due && !b.due) return 0;
      if(!a.due) return 1;
      if(!b.due) return -1;
      return a.due < b.due ? -1 : (a.due > b.due ? 1 : 0);
    });
  } else {
    tasks = tasks.slice().sort(function(a,b){
      var da = a.status === 'done' ? 1 : 0, db = b.status === 'done' ? 1 : 0;
      if(da !== db) return da - db;
      return b.createdAt - a.createdAt;
    });
  }
  var html = '<div class="filters">' +
    '<label>Status <select class="select" id="filterStatus" aria-label="Filter by status">' +
      '<option value="all"' + (filterStatus==='all'?' selected':'') + '>All statuses</option>' +
      STATUSES.map(function(st){
        return '<option value="' + st.id + '"' + (filterStatus===st.id?' selected':'') + '>' + st.label + '</option>';
      }).join('') + '</select></label>' +
    '<label>Priority <select class="select" id="filterPriority" aria-label="Filter by priority">' +
      '<option value="all"' + (filterPriority==='all'?' selected':'') + '>All priorities</option>' +
      ['low','medium','high'].map(function(p){
        return '<option value="' + p + '"' + (filterPriority===p?' selected':'') + '>' + p[0].toUpperCase() + p.slice(1) + '</option>';
      }).join('') + '</select></label>' +
    '<button class="toggle-btn' + (sortByDue ? ' on' : '') + '" data-action="toggle-sort" aria-pressed="' + sortByDue + '">Sort by due date</button>' +
    '<span style="font-size:12.5px;color:var(--gray2);font-weight:700">' + tasks.length + ' task' + (tasks.length===1?'':'s') + '</span>' +
    '</div>';

  if(!tasks.length){
    html += '<div class="card">' + (searchQuery || filterStatus !== 'all' || filterPriority !== 'all'
      ? emptyHtml('No matching tasks', 'Try a different search or clear the filters.', false)
      : emptyHtml('No tasks yet', 'Create your first task to get started.', true)) + '</div>';
    return html;
  }
  html += '<div class="task-list">' + tasks.map(function(t){
    return '<div class="task-row' + (t.status === 'done' ? ' is-done' : '') + '">' +
      '<label class="check"><input type="checkbox" data-complete="' + t.id + '"' +
        (t.status === 'done' ? ' checked' : '') +
        ' aria-label="Mark “' + esc(t.title) + '” ' + (t.status === 'done' ? 'not complete' : 'complete') + '">' +
        '<span class="box">' + ICONS.check + '</span></label>' +
      '<button class="tr-main" data-action="edit-task" data-id="' + t.id + '">' +
        '<span class="tr-title">' + esc(t.title) + '</span>' +
        '<span class="tr-meta"><span class="pill pill-' + t.priority + '">' + t.priority + '</span>' +
        '<span class="pill pill-' + t.status + '">' + STATUS_LABEL[t.status] + '</span>' +
        dueHtml(t) +
        ((t.tags || []).map(tagHtml).join('')) + subtaskProgressHtml(t) +
        (t.repeat && t.repeat !== 'none' ? '<span class="tc-repeat">' + esc(t.repeat) + '</span>' : '') +
        '</span></button>' +
      avatarHtml(t.assignee) + '</div>';
  }).join('') + '</div>';
  return html;
}

function viewCalendar(){
  var y = calCursor.y, m = calCursor.m;
  var first = new Date(y, m, 1);
  var monthName = first.toLocaleDateString('en-GB',{month:'long', year:'numeric'});
  var startOffset = (first.getDay() + 6) % 7; /* Monday first */
  var start = new Date(y, m, 1 - startOffset);
  var byDue = {};
  state.tasks.forEach(function(t){
    if(t.due){ (byDue[t.due] = byDue[t.due] || []).push(t); }
  });
  var daysInMonth = new Date(y, m + 1, 0).getDate();
  var cellCount = Math.ceil((startOffset + daysInMonth) / 7) * 7;
  var cells = '';
  for(var i = 0; i < cellCount; i++){
    var d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    var key = dateStr(d);
    var dayTasks = (byDue[key] || []).slice().sort(function(a,b){
      var rank = {high:0, medium:1, low:2};
      return rank[a.priority] - rank[b.priority];
    });
    var shown = dayTasks.slice(0,3);
    cells += '<div class="cal-day' + (d.getMonth() !== m ? ' other' : '') + (key === todayStr() ? ' is-today' : '') +
      '" data-action="day-add" data-date="' + key + '" role="button" tabindex="0" aria-label="' +
      esc(fmtDateFull(d)) + (dayTasks.length ? ', ' + dayTasks.length + ' task' + (dayTasks.length===1?'':'s') : '') + '. Activate to add a task.">' +
      '<div class="d-num"><span class="num">' + d.getDate() + '</span>' +
      '<span class="d-plus" aria-hidden="true">+</span></div>' +
      shown.map(function(t){
        return '<button class="cal-chip chip-' + t.priority + (t.status === 'done' ? ' is-done' : '') +
          '" data-action="edit-task" data-id="' + t.id + '" title="' + esc(t.title) + '">' + esc(t.title) + '</button>';
      }).join('') +
      (dayTasks.length > 3 ? '<div class="cal-more">+' + (dayTasks.length - 3) + ' more</div>' : '') +
      (dayTasks.length ? '<span class="d-count">' + dayTasks.length + ' task' + (dayTasks.length===1?'':'s') + '</span>' : '') +
      '</div>';
  }
  var emptyBanner = !state.tasks.length
    ? '<div class="card" style="margin-bottom:16px">' +
      emptyHtml('No tasks scheduled yet', 'Create your first task with a due date and it will appear on the calendar.', true) + '</div>'
    : '';
  return emptyBanner + '<div class="cal-head"><h2>' + esc(monthName) + '</h2>' +
    '<button class="btn btn-ghost btn-sm" data-action="cal-today">Today</button>' +
    '<button class="cal-nav-btn" data-action="cal-prev" aria-label="Previous month">' + ICONS.chevL + '</button>' +
    '<button class="cal-nav-btn" data-action="cal-next" aria-label="Next month">' + ICONS.chevR + '</button></div>' +
    '<div class="cal-grid"><div class="cal-dows">' +
    ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(function(d){ return '<span>' + d + '</span>'; }).join('') +
    '</div><div class="cal-days">' + cells + '</div></div>' +
    '<p style="font-size:12px;color:var(--gray2);font-weight:600;margin-top:14px">Select a day to add a task due then. Chip colour shows priority.</p>';
}

function barRow(label, value, max, color){
  var pct = max ? Math.round(value / max * 100) : 0;
  return '<div class="bar-row"><span>' + esc(label) + '</span>' +
    '<span class="track"><i style="width:' + pct + '%;background:' + color + '"></i></span>' +
    '<span class="val">' + value + '</span></div>';
}
function viewReports(){
  var s = computeStats(state.tasks);
  if(s.total === 0){
    return '<div class="card">' + emptyHtml('Nothing to report yet',
      'Add a few tasks and your completion rate, status and priority breakdowns will appear here.', true) + '</div>';
  }
  var statusColors = {todo:'#f06595', process:'#4c7dff', review:'#f5a623', done:'#2fbf71'};
  var prioColors = {high:'#e64980', medium:'#f5a623', low:'#4c7dff'};
  var maxStatus = Math.max.apply(null, STATUSES.map(function(st){ return s.byStatus[st.id]; }).concat([1]));
  var maxPrio = Math.max(s.byPriority.low, s.byPriority.medium, s.byPriority.high, 1);
  return '<div class="report-grid">' +
    '<section class="card"><h3>Completion rate</h3><p class="card-sub">' + s.done + ' of ' + s.total + ' tasks completed</p>' +
      '<div class="ring-row" style="margin-top:20px">' + ringHtml(s.rate) +
      '<div><p style="font-size:13px;color:var(--gray);line-height:1.6">' +
      (s.rate >= 75 ? 'Strong progress — most work in this workspace is done.'
        : s.rate >= 40 ? 'Good momentum. Keep moving tasks across the board.'
        : 'Plenty still open. Pick one task and finish it today.') + '</p></div></div>' +
      '<div class="rate-bar"><i style="width:' + s.rate + '%"></i></div></section>' +
    '<div style="display:flex;flex-direction:column;gap:16px;min-width:0">' +
      '<div class="report-stats">' +
        statCard('si-red','alert', s.overdue, 'Overdue now') +
        statCard('si-green','check', s.completedWeek, 'Completed this week') +
      '</div>' +
      '<section class="card"><h3>Tasks by status</h3><div class="bar-rows">' +
        STATUSES.map(function(st){ return barRow(st.label, s.byStatus[st.id], maxStatus, statusColors[st.id]); }).join('') +
      '</div></section>' +
      '<section class="card"><h3>Tasks by priority</h3><div class="bar-rows">' +
        barRow('High', s.byPriority.high, maxPrio, prioColors.high) +
        barRow('Medium', s.byPriority.medium, maxPrio, prioColors.medium) +
        barRow('Low', s.byPriority.low, maxPrio, prioColors.low) +
      '</div></section>' +
    '</div></div>' +
    '<p class="credit">Every number here is computed live from your tasks — nothing is estimated.</p>';
}

function viewSettings(){
  var name = displayName();
  var ws = state.settings.workspaceName || 'My workspace';
  var accent = state.settings.accent || 'violet';
  return '<div class="settings-grid">' +
    '<section class="card"><h3>Profile &amp; workspace</h3><p class="card-sub">How you appear in TaskGo</p>' +
      '<div class="field"><label for="setName">Your name</label>' +
        '<input class="input" id="setName" type="text" value="' + esc(name) + '" placeholder="Your full name" maxlength="60" autocomplete="name"></div>' +
      '<div class="field"><label for="setWorkspace">Workspace name</label>' +
        '<input class="input" id="setWorkspace" type="text" value="' + esc(ws) + '" maxlength="60">' +
        '<p class="hint">Shown in the sidebar.</p></div>' +
      '<div class="btn-row"><button class="btn btn-primary btn-sm" data-action="save-settings">Save changes</button></div>' +
      '<div class="field" style="margin-top:26px"><label>Accent colour</label>' +
        '<div class="swatches" role="group" aria-label="Accent colour">' +
        Object.keys(ACCENTS).map(function(key){
          var a = ACCENTS[key];
          return '<button class="swatch' + (accent === key ? ' on' : '') + '" data-action="set-accent" data-accent="' + key +
            '" style="background:linear-gradient(135deg,' + a.v2 + ',' + a.deep + ')" aria-label="' + a.name + ' accent" aria-pressed="' + (accent === key) + '">' +
            ICONS.check + '</button>';
        }).join('') + '</div>' +
        '<p class="hint">Currently: <strong>' + esc((ACCENTS[accent] || ACCENTS.violet).name) + '</strong>. Applies instantly and is remembered.</p></div>' +
    '</section>' +
    '<section class="card"><h3>Your data</h3><p class="card-sub">Back up, move or reset this workspace</p>' +
      '<div class="btn-row">' +
        '<button class="btn btn-ghost btn-sm" data-action="export">Export JSON</button>' +
        '<button class="btn btn-ghost btn-sm" data-action="import">Import JSON</button>' +
      '</div>' +
      '<div class="btn-row">' +
        '<button class="btn btn-danger btn-sm" data-action="clear-tasks" id="clearBtn">Clear all tasks</button>' +
      '</div>' +
      '<div class="note">Your tasks sync to your cloud workspace automatically. Export JSON any time for your own backup.</div>' +
      '<p class="hint" style="font-size:12px;color:var(--gray2);margin-top:14px">' +
      state.tasks.length + ' task' + (state.tasks.length===1?'':'s') + ' · ' +
      state.activity.length + ' activity entr' + (state.activity.length===1?'y':'ies') + ' stored.</p>' +
    '</section></div>' +
    '<p class="credit">© 2026 TaskGo. All rights reserved.</p>';
}

var VIEWS = {
  dashboard: viewDashboard,
  tasks: viewTasks,
  boards: viewBoards,
  calendar: viewCalendar,
  reports: viewReports,
  settings: viewSettings
};
function render(){
  markActiveNav();
  viewEl.innerHTML = VIEWS[route]();
  if(route === 'settings' && typeof cloudSettingsCard === 'function'){
    var card = cloudSettingsCard();
    if(card){
      var holder = document.createElement('div');
      holder.innerHTML = card;
      viewEl.appendChild(holder.firstChild);
      wireCloudSettings();
    }
    if(cloud.user){
      var bHolder = document.createElement('div');
      bHolder.innerHTML = '<section class="card" style="margin-top:18px" id="billingCard">' +
        '<h3>Billing</h3><p class="card-sub">Loading your plan…</p></section>';
      viewEl.appendChild(bHolder.firstChild);
      loadBilling();
    }
  }
  refreshChrome();
  updateSearchMeta();
}
function currentRoute(){
  var h = (location.hash || '').replace(/^#\/?/, '');
  return VIEWS.hasOwnProperty(h) ? h : 'dashboard';
}

/* ================= Task operations ================= */
function moveTask(t, newStatus, silent){
  if(t.status === newStatus) return;
  var was = t.status;
  t.status = newStatus;
  if(newStatus === 'done'){
    t.prevStatus = was;
    t.completedAt = Date.now();
    logActivity('complete', 'completed “' + t.title + '”');
    if(!silent) toast('Task completed');
  } else {
    if(was === 'done') t.completedAt = null;
    logActivity('move', 'moved “' + t.title + '” to ' + STATUS_LABEL[newStatus]);
    if(!silent) toast('Moved to ' + STATUS_LABEL[newStatus]);
  }
  save(); render();
}

/* ================= Modal ================= */
var overlay = document.getElementById('overlay');
function setModalPriority(p){
  modalPriority = p;
  document.querySelectorAll('#prioritySeg button').forEach(function(b){
    var on = b.getAttribute('data-priority') === p;
    b.className = on ? 'on-' + p : '';
    b.setAttribute('aria-pressed', on);
  });
}
function openModal(opts){
  if(typeof cloud === 'undefined' || !cloud.user) return;
  opts = opts || {};
  editingId = opts.id || null;
  deleteArmed = false;
  var t = editingId ? findTask(editingId) : null;
  document.getElementById('modalTitle').textContent = t ? 'Edit task' : 'New task';
  document.getElementById('fTitle').value = t ? t.title : '';
  document.getElementById('fDesc').value = t ? (t.desc || '') : '';
  document.getElementById('fStatus').value = t ? t.status : (opts.status || 'todo');
  document.getElementById('fDue').value = t ? (t.due || '') : (opts.due || '');
  document.getElementById('fTags').value = t ? (t.tags || []).join(', ') : '';
  document.getElementById('fRepeat').value = t ? (t.repeat || 'none') : 'none';
  modalSubtasks = t ? (t.subtasks || []).map(function(x){
    return {id:x.id, title:x.title, done:!!x.done, position:x.position};
  }) : [];
  renderModalSubtasks();
  var name = displayName();
  document.getElementById('fAssignee').value = t ? (t.assignee || '') : (name ? initialsOf(name) : 'AA');
  setModalPriority(t ? t.priority : 'medium');
  document.getElementById('titleField').classList.remove('invalid');
  var del = document.getElementById('deleteBtn');
  del.style.display = t ? '' : 'none';
  del.textContent = 'Delete';
  del.classList.remove('armed');
  var comp = document.getElementById('completeBtn');
  comp.style.display = (t && t.status !== 'done') ? '' : 'none';
  document.getElementById('saveBtn').textContent = t ? 'Save changes' : 'Create task';
  var dl = document.getElementById('memberInitials');
  if(dl && typeof cloud !== 'undefined'){
    dl.innerHTML = cloud.members.map(function(m){
      return '<option value="' + esc(m.initials) + '">' + esc(m.name) + '</option>';
    }).join('');
  }
  overlay.classList.add('open');
  if(typeof renderModalComments === 'function') renderModalComments(t ? t.id : null);
  setTimeout(function(){ document.getElementById('fTitle').focus(); }, 60);
}
function closeModal(){
  overlay.classList.remove('open');
  editingId = null;
}
document.getElementById('taskForm').addEventListener('submit', function(e){
  e.preventDefault();
  var title = document.getElementById('fTitle').value.trim();
  if(!title){
    document.getElementById('titleField').classList.add('invalid');
    document.getElementById('fTitle').focus();
    return;
  }
  var data = {
    title: title,
    desc: document.getElementById('fDesc').value.trim(),
    status: document.getElementById('fStatus').value,
    priority: modalPriority,
    due: document.getElementById('fDue').value || '',
    tags: document.getElementById('fTags').value.split(',')
      .map(function(s){ return s.trim(); }).filter(Boolean).slice(0,8),
    assignee: (document.getElementById('fAssignee').value.trim().toUpperCase() || 'AA').slice(0,3),
    repeat: document.getElementById('fRepeat').value || 'none'
  };
  if(typeof cloud !== 'undefined' && cloud.user){
    var matched = memberByInitials(data.assignee);
    data.assigneeId = matched ? matched.id : null;
  }
  if(editingId){
    var t = findTask(editingId);
    if(t){
      var oldStatus = t.status;
      Object.assign(t, data);
      if(data.status === 'done' && oldStatus !== 'done'){
        t.prevStatus = oldStatus;
        t.completedAt = Date.now();
        logActivity('complete', 'completed “' + t.title + '”');
      } else if(data.status !== 'done' && oldStatus === 'done'){
        t.completedAt = null;
        logActivity('move', 'moved “' + t.title + '” to ' + STATUS_LABEL[data.status]);
      } else if(data.status !== oldStatus){
        logActivity('move', 'moved “' + t.title + '” to ' + STATUS_LABEL[data.status]);
      } else {
        logActivity('edit', 'edited “' + t.title + '”');
      }
      t.subtasks = modalSubtasks.slice();
      save(); syncSubtasks(t); closeModal(); render();
      toast('Task updated');
    }
  } else {
    var nt = Object.assign({
      id: uid(), createdAt: Date.now(),
      completedAt: data.status === 'done' ? Date.now() : null,
      prevStatus: null
    }, data);
    nt.subtasks = modalSubtasks.slice();
    state.tasks.unshift(nt);
    logActivity('create', 'created “' + nt.title + '”');
    save(); syncSubtasks(nt); closeModal(); render();
    toast('Task created');
  }
});
document.getElementById('deleteBtn').addEventListener('click', function(){
  var btn = this;
  if(!deleteArmed){
    deleteArmed = true;
    btn.textContent = 'Click again to delete';
    btn.classList.add('armed');
    setTimeout(function(){
      deleteArmed = false;
      btn.textContent = 'Delete';
      btn.classList.remove('armed');
    }, 3200);
    return;
  }
  var t = findTask(editingId);
  if(t){
    state.tasks = state.tasks.filter(function(x){ return x.id !== t.id; });
    logActivity('delete', 'deleted “' + t.title + '”');
    save(); closeModal(); render();
    toast('Task deleted');
  }
});
document.getElementById('completeBtn').addEventListener('click', function(){
  var t = findTask(editingId);
  if(t){ closeModal(); moveTask(t, 'done'); }
});
document.getElementById('modalClose').addEventListener('click', closeModal);
document.getElementById('cancelBtn').addEventListener('click', closeModal);
overlay.addEventListener('click', function(e){ if(e.target === overlay) closeModal(); });
document.getElementById('prioritySeg').addEventListener('click', function(e){
  var b = e.target.closest('[data-priority]');
  if(b) setModalPriority(b.getAttribute('data-priority'));
});
document.getElementById('fTitle').addEventListener('input', function(){
  document.getElementById('titleField').classList.remove('invalid');
});

/* ================= Modal subtasks ================= */
function renderModalSubtasks(){
  var box = document.getElementById('modalSubtasks');
  if(!box) return;
  var done = modalSubtasks.filter(function(x){ return x.done; }).length;
  var pct = modalSubtasks.length ? Math.round(done / modalSubtasks.length * 100) : 0;
  box.innerHTML = '<div class="subtask-box">' +
    '<div class="subtask-head"><h3>Subtasks</h3>' +
    '<span class="tc-sub' + (modalSubtasks.length && done === modalSubtasks.length ? ' done-all' : '') + '">' +
      done + '/' + modalSubtasks.length + '</span></div>' +
    (modalSubtasks.length
      ? '<div class="subtask-progress"><i style="width:' + pct + '%"></i></div>' : '') +
    modalSubtasks.map(function(st, i){
      return '<div class="subtask-row' + (st.done ? ' is-done' : '') + '">' +
        '<label class="check"><input type="checkbox" data-sub-toggle="' + i + '"' +
          (st.done ? ' checked' : '') + ' aria-label="Mark subtask ' + esc(st.title) + ' done">' +
          '<span class="box">' + ICONS.check + '</span></label>' +
        '<span class="st-title">' + esc(st.title) + '</span>' +
        '<button type="button" class="icon-btn" data-sub-up="' + i + '" aria-label="Move subtask up"' +
          (i === 0 ? ' disabled' : '') + '>↑</button>' +
        '<button type="button" class="icon-btn" data-sub-down="' + i + '" aria-label="Move subtask down"' +
          (i === modalSubtasks.length - 1 ? ' disabled' : '') + '>↓</button>' +
        '<button type="button" class="icon-btn" data-sub-del="' + i + '" aria-label="Delete subtask">✕</button>' +
        '</div>';
    }).join('') +
    '<div class="quick-add" style="margin-top:10px">' +
      '<input type="text" id="subtaskInput" maxlength="140" placeholder="Add a subtask — Enter" aria-label="New subtask" autocomplete="off">' +
      '<button type="button" id="subtaskAddBtn" aria-label="Add subtask">+</button></div>' +
    '</div>';
  function addSub(){
    var input = document.getElementById('subtaskInput');
    var title = input.value.trim();
    if(!title) return;
    modalSubtasks.push({id:null, title:title, done:false, position:modalSubtasks.length});
    renderModalSubtasks();
    document.getElementById('subtaskInput').focus();
  }
  document.getElementById('subtaskAddBtn').addEventListener('click', addSub);
  document.getElementById('subtaskInput').addEventListener('keydown', function(e){
    if(e.key === 'Enter'){ e.preventDefault(); addSub(); }
  });
  box.querySelectorAll('[data-sub-toggle]').forEach(function(cb){
    cb.addEventListener('change', function(){
      modalSubtasks[Number(cb.getAttribute('data-sub-toggle'))].done = cb.checked;
      renderModalSubtasks();
    });
  });
  box.querySelectorAll('[data-sub-del]').forEach(function(b){
    b.addEventListener('click', function(){
      modalSubtasks.splice(Number(b.getAttribute('data-sub-del')), 1);
      renderModalSubtasks();
    });
  });
  box.querySelectorAll('[data-sub-up],[data-sub-down]').forEach(function(b){
    b.addEventListener('click', function(){
      var i = Number(b.getAttribute('data-sub-up') != null
        ? b.getAttribute('data-sub-up') : b.getAttribute('data-sub-down'));
      var j = b.hasAttribute('data-sub-up') ? i - 1 : i + 1;
      if(j < 0 || j >= modalSubtasks.length) return;
      var tmp = modalSubtasks[i]; modalSubtasks[i] = modalSubtasks[j]; modalSubtasks[j] = tmp;
      renderModalSubtasks();
    });
  });
}
/* Persist modal subtasks: ensure the task row exists first, then diff. */
function syncSubtasks(task){
  if(!cloud.user || !cloud.workspace) return;
  var wanted = (task.subtasks || []).slice();
  api('/api/tasks?workspaceId=' + cloud.workspace.id,
    {method:'PUT', body:{task:cloudTaskPayload(task)}})
  .then(function(){
    return api('/api/subtasks?workspaceId=' + cloud.workspace.id +
      '&taskId=' + encodeURIComponent(task.id));
  }).then(function(r){
    var existing = (r.json && r.json.subtasks) || [];
    var wantedIds = {};
    wanted.forEach(function(x){ if(x.id) wantedIds[x.id] = true; });
    var ops = [];
    existing.forEach(function(x){
      if(!wantedIds[x.id]) ops.push(api('/api/subtasks?workspaceId=' + cloud.workspace.id +
        '&id=' + encodeURIComponent(x.id), {method:'DELETE'}));
    });
    wanted.forEach(function(x, i){
      x.position = i;
      if(x.id){
        ops.push(api('/api/subtasks?workspaceId=' + cloud.workspace.id,
          {method:'PUT', body:{id:x.id, title:x.title, done:x.done, position:i}}));
      } else {
        ops.push(api('/api/subtasks?workspaceId=' + cloud.workspace.id,
          {method:'POST', body:{taskId:task.id, title:x.title}}).then(function(res){
            if(res.json && res.json.subtask){
              x.id = res.json.subtask.id;
              if(x.done || i !== res.json.subtask.position){
                return api('/api/subtasks?workspaceId=' + cloud.workspace.id,
                  {method:'PUT', body:{id:x.id, title:x.title, done:x.done, position:i}});
              }
            }
          }));
      }
    });
    return Promise.all(ops);
  }).then(function(){ render(); })
  .catch(function(){ toast('Subtasks will sync when you reconnect'); });
}

/* ================= Global actions ================= */
var armedAction = null;
function armOrRun(btn, key, label, fn){
  if(armedAction === key){
    armedAction = null;
    fn();
  } else {
    armedAction = key;
    var old = btn.textContent;
    btn.textContent = label;
    btn.classList.add('armed');
    setTimeout(function(){
      if(armedAction === key) armedAction = null;
      btn.textContent = old;
      btn.classList.remove('armed');
    }, 3400);
  }
}
document.addEventListener('click', function(e){
  var el = e.target.closest('[data-action]');
  if(!el) return;
  var action = el.getAttribute('data-action');
  if(action === 'new-task'){
    openModal({status: el.getAttribute('data-status') || 'todo'});
  } else if(action === 'edit-task'){
    e.stopPropagation();
    openModal({id: el.getAttribute('data-id')});
  } else if(action === 'day-add'){
    openModal({due: el.getAttribute('data-date')});
  } else if(action === 'goto'){
    location.hash = '#/' + el.getAttribute('data-to');
  } else if(action === 'templates'){
    showTemplates();
  } else if(action === 'clear-board-filters'){
    boardTag = 'all'; boardAssignee = 'all'; boardPriority = 'all'; render();
  } else if(action === 'toggle-sort'){
    sortByDue = !sortByDue; render();
  } else if(action === 'cal-prev' || action === 'cal-next'){
    var d = new Date(calCursor.y, calCursor.m + (action === 'cal-next' ? 1 : -1), 1);
    calCursor = {y:d.getFullYear(), m:d.getMonth()};
    render();
  } else if(action === 'cal-today'){
    var now = new Date();
    calCursor = {y:now.getFullYear(), m:now.getMonth()};
    render();
  } else if(action === 'save-settings'){
    var nameVal = document.getElementById('setName').value.trim();
    var wsVal = document.getElementById('setWorkspace').value.trim();
    state.settings.profileName = nameVal;
    state.settings.workspaceName = wsVal || 'My workspace';
    save(); render();
    toast('Settings saved');
  } else if(action === 'set-accent'){
    state.settings.accent = el.getAttribute('data-accent');
    save(); applyAccent(); render();
    toast('Accent set to ' + ACCENTS[state.settings.accent].name);
  } else if(action === 'export'){
    var blob = new Blob([JSON.stringify(state, null, 2)], {type:'application/json'});
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'taskgo-backup-' + todayStr() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function(){ URL.revokeObjectURL(url); }, 800);
    toast('Backup downloaded');
  } else if(action === 'import'){
    document.getElementById('importFile').click();
  } else if(action === 'clear-tasks'){
    armOrRun(el, 'clear', 'Click again to delete all tasks', function(){
      state.tasks = [];
      logActivity('delete', 'cleared all tasks');
      save(); render();
      toast('All tasks cleared');
    });
  }
});
document.addEventListener('change', function(e){
  if(e.target.id === 'filterStatus'){ filterStatus = e.target.value; render(); }
  if(e.target.id === 'filterPriority'){ filterPriority = e.target.value; render(); }
  if(e.target.id === 'boardTag'){ boardTag = e.target.value; render(); }
  if(e.target.id === 'boardAssignee'){ boardAssignee = e.target.value; render(); }
  if(e.target.id === 'boardPriority'){ boardPriority = e.target.value; render(); }
  var completeId = e.target.getAttribute && e.target.getAttribute('data-complete');
  if(completeId){
    var t = findTask(completeId);
    if(t){
      if(e.target.checked) moveTask(t, 'done');
      else moveTask(t, (t.prevStatus && t.prevStatus !== 'done') ? t.prevStatus : 'todo');
    }
  }
});
document.addEventListener('keydown', function(e){
  if((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')){
    e.preventDefault();
    if(document.getElementById('paletteOverlay').classList.contains('open')) closePalette();
    else openPalette();
    return;
  }
  if(e.key === 'Escape'){
    if(document.getElementById('paletteOverlay').classList.contains('open')){ closePalette(); return; }
    if(profileMenuEl.classList.contains('open')){ closeProfileMenu(); return; }
    if(overlay.classList.contains('open')){ closeModal(); return; }
  }
  var tag = (e.target.tagName || '').toLowerCase();
  var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
  if(!typing && (e.key === 'n' || e.key === 'N') && !e.metaKey && !e.ctrlKey && !e.altKey){
    e.preventDefault();
    openModal({});
    return;
  }
  if(!typing && (e.key === 'Enter' || e.key === ' ')){
    var card = e.target.closest && e.target.closest('.task-card, .cal-day');
    if(card && e.target === card){
      e.preventDefault();
      card.click();
    }
  }
});

/* Import */
document.getElementById('importFile').addEventListener('change', function(e){
  var file = e.target.files && e.target.files[0];
  e.target.value = '';
  if(!file) return;
  var reader = new FileReader();
  reader.onload = function(){
    try{
      var parsed = JSON.parse(String(reader.result));
      if(!parsed || !Array.isArray(parsed.tasks) || !Array.isArray(parsed.activity) ||
         !parsed.settings || typeof parsed.settings !== 'object'){
        throw new Error('shape');
      }
      parsed.tasks.forEach(function(t){
        if(!t || typeof t.title !== 'string' || !STATUS_LABEL.hasOwnProperty(t.status)){
          throw new Error('task shape');
        }
        t.id = t.id || uid();
        t.desc = t.desc || '';
        t.priority = ['low','medium','high'].indexOf(t.priority) !== -1 ? t.priority : 'medium';
        t.due = t.due || '';
        t.tags = Array.isArray(t.tags) ? t.tags : [];
        t.assignee = t.assignee || 'AA';
        t.repeat = ['daily','weekly','monthly'].indexOf(t.repeat) !== -1 ? t.repeat : 'none';
        t.subtasks = Array.isArray(t.subtasks) ? t.subtasks : [];
        t.createdAt = t.createdAt || Date.now();
        t.completedAt = t.completedAt || null;
      });
      if(!ACCENTS.hasOwnProperty(parsed.settings.accent)) parsed.settings.accent = 'violet';
      parsed.settings.workspaceName = parsed.settings.workspaceName || 'My workspace';
      parsed.settings.profileName = parsed.settings.profileName || '';
      state = parsed;
      logActivity('edit', 'imported a backup (' + state.tasks.length + ' tasks)');
      save(); applyAccent(); render();
      toast('Import complete — ' + state.tasks.length + ' tasks loaded');
    }catch(err){
      toast('That file is not a valid TaskGo backup');
    }
  };
  reader.readAsText(file);
});

/* ================= Quick add / templates ================= */
document.addEventListener('submit', function(e){
  var form = e.target.closest && e.target.closest('[data-quick-add]');
  if(!form) return;
  e.preventDefault();
  var input = form.querySelector('input');
  var title = input.value.trim();
  if(!title) return;
  var name = displayName();
  var ini = name ? initialsOf(name) : 'AA';
  var matched = cloud.user ? memberByInitials(ini) : null;
  var nt = { id:uid(), title:title, desc:'', status:form.getAttribute('data-quick-add'),
    priority:'medium', due:'', tags:[], assignee:ini,
    assigneeId:matched ? matched.id : null, repeat:'none', subtasks:[],
    createdAt:Date.now(), completedAt:null, prevStatus:null };
  state.tasks.unshift(nt);
  logActivity('create', 'created “' + nt.title + '”');
  save(); render();
  toast('Task added');
  var next = document.querySelector('[data-quick-add="' + nt.status + '"] input');
  if(next) next.focus();
});
function showTemplates(){
  if(!cloud.user){ showAuth('login'); return; }
  openPanel('Board templates', '<p class="card-sub">Loading templates…</p>');
  api('/api/templates?workspaceId=' + cloud.workspace.id).then(function(r){
    var list = (r.json && r.json.templates) || [];
    openPanel('Board templates',
      '<p class="card-sub">Pick a starting point — tasks are added to this workspace, assigned to you. Nothing is added until you choose.</p>' +
      '<div class="template-grid">' + list.map(function(t){
        return '<button class="template-card" data-apply-template="' + esc(t.id) + '">' +
          '<span class="t-icon">' + (ICONS[t.icon] || ICONS.template) + '</span>' +
          '<h4>' + esc(t.name) + '</h4><p>' + esc(t.blurb) + '</p>' +
          '<div class="t-meta">' + t.taskCount + ' tasks · Use template →</div></button>';
      }).join('') + '</div>');
    document.querySelectorAll('[data-apply-template]').forEach(function(btn){
      btn.addEventListener('click', function(){
        btn.disabled = true;
        api('/api/templates?workspaceId=' + cloud.workspace.id,
          {method:'POST', body:{templateId:btn.getAttribute('data-apply-template'), today:todayStr()}})
        .then(function(res){
          if(res.status === 201){
            closePanel();
            toast('Template added — ' + res.json.created + ' tasks created');
            loadCloudWorkspace(cloud.workspace);
            location.hash = '#/boards';
          } else {
            btn.disabled = false;
            toast('Could not apply template');
          }
        }).catch(function(){ btn.disabled = false; toast('Network error. Try again.'); });
      });
    });
  }).catch(function(){ openPanel('Board templates', '<p class="card-sub">Could not load templates.</p>'); });
}

/* ================= Profile menu ================= */
var profileMenuEl = document.getElementById('profileMenu');
function closeProfileMenu(){
  profileMenuEl.classList.remove('open');
  ['topAvatarBtn','sideUserCard'].forEach(function(id){
    var el = document.getElementById(id);
    if(el) el.setAttribute('aria-expanded','false');
  });
}
function toggleProfileMenu(anchor){
  if(profileMenuEl.classList.contains('open')){ closeProfileMenu(); return; }
  if(!cloud.user){ showAuth('login'); return; }
  var name = cloud.user.name, ini = initialsOf(name);
  var wsName = cloud.workspace ? cloud.workspace.name : 'Workspace';
  var plan = cloud.plan || (cloud.workspace && cloud.workspace.plan) || 'starter';
  profileMenuEl.innerHTML =
    '<div class="pm-head"><span class="avatar" style="background:' + avatarBg(ini) + '">' + esc(ini) + '</span>' +
      '<span style="min-width:0"><span class="pm-name">' + esc(name) + '</span><br>' +
      '<span class="pm-email">' + esc(cloud.user.email) + '</span></span></div>' +
    '<div class="pm-ws"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
      esc(wsName) + '</span><span class="plan-badge">' + esc(plan) + ' plan</span></div>' +
    '<button class="pm-item" role="menuitem" data-pm="settings">' + ICONS.settings + 'Settings</button>' +
    '<button class="pm-item" role="menuitem" data-pm="billing">' + ICONS.card + 'Billing &amp; plan</button>' +
    '<button class="pm-item" role="menuitem" data-pm="members">' + ICONS.users + 'Members &amp; invite</button>' +
    '<button class="pm-item danger" role="menuitem" data-pm="logout">' + ICONS.logout + 'Sign out</button>';
  profileMenuEl.classList.add('open');
  anchor.setAttribute('aria-expanded','true');
  var rect = anchor.getBoundingClientRect();
  var width = Math.min(300, window.innerWidth - 24);
  var left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
  if(anchor.id === 'sideUserCard') left = Math.max(12, rect.left);
  profileMenuEl.style.left = left + 'px';
  profileMenuEl.style.width = width + 'px';
  if(anchor.id === 'sideUserCard'){
    profileMenuEl.style.top = '';
    profileMenuEl.style.bottom = Math.max(12, window.innerHeight - rect.top + 8) + 'px';
  } else {
    profileMenuEl.style.bottom = '';
    profileMenuEl.style.top = (rect.bottom + 8) + 'px';
  }
  profileMenuEl.querySelectorAll('[data-pm]').forEach(function(item){
    item.addEventListener('click', function(){
      var act = item.getAttribute('data-pm');
      closeProfileMenu();
      if(act === 'settings'){ location.hash = '#/settings'; }
      else if(act === 'billing'){
        location.hash = '#/settings';
        setTimeout(function(){
          var card = document.getElementById('billingCard');
          if(card) card.scrollIntoView({behavior:'smooth', block:'start'});
        }, 450);
      }
      else if(act === 'members'){ showMembers(); }
      else if(act === 'logout'){
        api('/api/auth?action=logout', {method:'POST', body:{}}).then(function(){ location.reload(); });
      }
    });
  });
  var first = profileMenuEl.querySelector('.pm-item');
  if(first) first.focus();
  /* Refresh plan badge in background */
  if(cloud.workspace){
    api('/api/billing?workspaceId=' + cloud.workspace.id).then(function(r){
      if(r.status === 200 && r.json.plan){
        cloud.plan = r.json.plan;
        var badge = profileMenuEl.querySelector('.plan-badge');
        if(badge) badge.textContent = cloud.plan + ' plan';
      }
    }).catch(function(){});
  }
}
document.getElementById('topAvatarBtn').addEventListener('click', function(e){
  e.stopPropagation(); toggleProfileMenu(this);
});
document.getElementById('sideUserCard').addEventListener('click', function(e){
  e.stopPropagation(); toggleProfileMenu(this);
});
document.addEventListener('click', function(e){
  if(profileMenuEl.classList.contains('open') && !profileMenuEl.contains(e.target))
    closeProfileMenu();
});

/* ================= Command palette (Ctrl/Cmd+K) ================= */
var paletteSel = 0;
function paletteItems(q){
  q = (q || '').trim().toLowerCase();
  var items = [];
  items.push({kind:'create', label:'Create new task', sub:'Opens the task form', icon:'plus'});
  ROUTES.forEach(function(r){
    items.push({kind:'view', id:r.id, label:'Go to ' + r.label, sub:'View', icon:r.icon});
  });
  items.push({kind:'templates', label:'Browse board templates', sub:'Agency, launch, content…', icon:'template'});
  state.tasks.forEach(function(t){
    items.push({kind:'task', id:t.id, label:t.title,
      sub:STATUS_LABEL[t.status] + (t.due ? ' · due ' + fmtDate(t.due) : ''), icon:'tasks'});
  });
  if(!q) return items.slice(0, 12);
  return items.filter(function(i){
    return i.label.toLowerCase().indexOf(q) !== -1 || i.sub.toLowerCase().indexOf(q) !== -1;
  }).slice(0, 12);
}
function renderPalette(){
  var input = document.getElementById('paletteInput');
  var items = paletteItems(input.value);
  if(paletteSel >= items.length) paletteSel = Math.max(0, items.length - 1);
  document.getElementById('paletteList').innerHTML = items.length ? items.map(function(i, idx){
    return '<button class="palette-item' + (idx === paletteSel ? ' sel' : '') +
      '" data-palette-idx="' + idx + '">' + (ICONS[i.icon] || ICONS.tasks) +
      '<span style="min-width:0">' + esc(i.label) + '<small>' + esc(i.sub) + '</small></span></button>';
  }).join('') : '<div class="palette-empty">No matches. Try a task title or a view name.</div>';
  document.querySelectorAll('[data-palette-idx]').forEach(function(el){
    el.addEventListener('click', function(){
      runPaletteItem(items[Number(el.getAttribute('data-palette-idx'))]);
    });
  });
  return items;
}
function openPalette(){
  if(!cloud.user) return;
  paletteSel = 0;
  document.getElementById('paletteOverlay').classList.add('open');
  var input = document.getElementById('paletteInput');
  input.value = '';
  renderPalette();
  setTimeout(function(){ input.focus(); }, 40);
}
function closePalette(){ document.getElementById('paletteOverlay').classList.remove('open'); }
function runPaletteItem(item){
  if(!item) return;
  closePalette();
  if(item.kind === 'create') openModal({});
  else if(item.kind === 'view') location.hash = '#/' + item.id;
  else if(item.kind === 'templates') showTemplates();
  else if(item.kind === 'task') openModal({id:item.id});
}
document.getElementById('paletteInput').addEventListener('input', function(){
  paletteSel = 0; renderPalette();
});
document.getElementById('paletteInput').addEventListener('keydown', function(e){
  var items = paletteItems(this.value);
  if(e.key === 'ArrowDown'){ e.preventDefault(); paletteSel = Math.min(items.length - 1, paletteSel + 1); renderPalette(); }
  else if(e.key === 'ArrowUp'){ e.preventDefault(); paletteSel = Math.max(0, paletteSel - 1); renderPalette(); }
  else if(e.key === 'Enter'){ e.preventDefault(); runPaletteItem(items[paletteSel]); }
});
document.getElementById('paletteOverlay').addEventListener('click', function(e){
  if(e.target === this) closePalette();
});

/* ================= Drag and drop ================= */
var dragId = null;
document.addEventListener('dragstart', function(e){
  var card = e.target.closest && e.target.closest('[data-drag]');
  if(!card) return;
  dragId = card.getAttribute('data-drag');
  card.classList.add('dragging');
  if(e.dataTransfer){
    e.dataTransfer.effectAllowed = 'move';
    try{ e.dataTransfer.setData('text/plain', dragId); }catch(err){}
  }
});
document.addEventListener('dragend', function(){
  dragId = null;
  document.querySelectorAll('.dragging').forEach(function(el){ el.classList.remove('dragging'); });
  document.querySelectorAll('.col.drag-over').forEach(function(el){ el.classList.remove('drag-over'); });
});
document.addEventListener('dragover', function(e){
  var col = e.target.closest && e.target.closest('[data-col]');
  if(!col || !dragId) return;
  e.preventDefault();
  if(e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('.col.drag-over').forEach(function(el){
    if(el !== col) el.classList.remove('drag-over');
  });
  col.classList.add('drag-over');
});
document.addEventListener('dragleave', function(e){
  var col = e.target.closest && e.target.closest('[data-col]');
  if(col && !col.contains(e.relatedTarget)) col.classList.remove('drag-over');
});
document.addEventListener('drop', function(e){
  var col = e.target.closest && e.target.closest('[data-col]');
  if(!col) return;
  e.preventDefault();
  var id = dragId || (e.dataTransfer && e.dataTransfer.getData('text/plain'));
  var t = id ? findTask(id) : null;
  dragId = null;
  if(t) moveTask(t, col.getAttribute('data-col'));
});

/* ================= Search wiring ================= */
var searchInput = document.getElementById('searchInput');
searchInput.addEventListener('input', function(){
  searchQuery = searchInput.value.trim();
  if(searchQuery){
    /* Search spans every status/priority, so clear the My Tasks filters —
       otherwise the match count and the filtered list can disagree. The
       re-render rebuilds the selects from these values, so they reflect it. */
    filterStatus = 'all';
    filterPriority = 'all';
  }
  if(searchQuery && route !== 'tasks' && route !== 'boards'){
    location.hash = '#/tasks'; /* hashchange renders */
    updateSearchMeta();
    return;
  }
  render();
});
document.getElementById('searchClear').addEventListener('click', function(){
  searchQuery = '';
  searchInput.value = '';
  render();
  searchInput.focus();
});
document.getElementById('newTaskBtn').addEventListener('click', function(){ openModal({}); });
document.getElementById('wsSwitch').addEventListener('click', function(){
  if(typeof cloud !== 'undefined' && cloud.user) showMembers();
  else location.hash = '#/settings';
});
