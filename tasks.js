/* tasks.js — Tasks module frontend (vanilla JS, RTL, Hebrew).
 * Single global entry: window.TasksApp = { mount(selector) }.
 * All state kept locally; API lives at /api/tasks/*.
 * Design tokens come from index.html :root (no duplication).
 */
(function () {
  'use strict';

  // ── State ──────────────────────────────────────────────────────────────
  const S = {
    root: null,
    token: localStorage.getItem('tasks_token') || '',
    user: null,
    boards: [],
    currentBoardId: null,
    board: null,          // full tree of current board
    view: 'landing',      // landing | table | kanban | calendar | gantt | mywork | dashboard
    users: [],
    notifications: [],
    presence: [],
    selection: new Set(), // selected item ids
    filters: JSON.parse(localStorage.getItem('tasks_filters') || '{}'),
    drawerItemId: null,
    drawerTab: 'updates', // updates | files | activity | fields
    poll: null,
    charts: {},           // Chart.js instances by canvas id
    _mounted: false,
  };

  // ── Utilities ──────────────────────────────────────────────────────────
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function el(tag, attrs = {}, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) n.setAttribute(k, v);
    }
    for (const c of children) {
      if (c == null || c === false) continue;
      n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return n;
  }

  function fmtDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(+d)) return String(iso);
    return d.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  function fmtRel(iso) {
    if (!iso) return '';
    const d = new Date(iso); if (isNaN(+d)) return '';
    const s = (Date.now() - +d) / 1000;
    if (s < 60) return 'עכשיו';
    if (s < 3600) return Math.floor(s / 60) + ' דק׳';
    if (s < 86400) return Math.floor(s / 3600) + ' שעות';
    if (s < 86400 * 7) return Math.floor(s / 86400) + ' ימים';
    return fmtDate(iso);
  }
  function today() { return new Date().toISOString().slice(0, 10); }
  function greeting() {
    const h = new Date().getHours();
    if (h < 12) return 'בוקר טוב';
    if (h < 17) return 'צהריים טובים';
    return 'ערב טוב';
  }
  function initials(name) {
    return String(name || '').split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('');
  }

  // ── API ────────────────────────────────────────────────────────────────
  // If S.local is true, all calls go to the local (localStorage) DB.
  // Otherwise we try the real /api/tasks/* endpoints on Vercel.
  async function api(path, opts = {}) {
    if (S.local) return localApi(path, opts);
    const method = (opts.method || 'GET').toUpperCase();
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (S.token) headers.Authorization = 'Bearer ' + S.token;
    // Timeout: 8 seconds — enough for cold-start, short enough not to hang forever.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let res;
    try {
      res = await fetch('/api/tasks/' + path, { ...opts, method, headers, signal: controller.signal,
        body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body });
    } catch (e) {
      clearTimeout(timer);
      const err = new Error('network'); err.status = 0; err.networkFail = true; throw err;
    }
    clearTimeout(timer);
    let data = null;
    try { if (res.status !== 204) data = await res.json(); } catch { /* non-json */ }
    if (!res.ok) {
      const msg = (data && (data.error || data.detail)) || `HTTP ${res.status}`;
      const e = new Error(msg); e.status = res.status;
      if (res.status === 401) { S.token = ''; localStorage.removeItem('tasks_token'); }
      // 404 or 5xx on our own endpoints means the backend isn't wired — treat as network fail.
      if (res.status === 404 || res.status >= 500) e.networkFail = true;
      throw e;
    }
    return data;
  }

  // ── Local mode (fully browser-side, uses localStorage) ────────────────
  const LOCAL_KEY = 'tasks_local_db_v1';
  function loadLocalDb() {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (raw) return JSON.parse(raw);
    } catch { /* corrupt — start fresh */ }
    return seedLocalDb();
  }
  function saveLocalDb() { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(S.localDb)); } catch {} }
  function uid() { return Math.random().toString(36).slice(2) + Date.now().toString(36); }

  function seedLocalDb() {
    const users = [
      { id: uid(), username: 'נועה אזולאי',   email: 'noa@pampasmood.co.il',    job_title: 'CEO' },
      { id: uid(), username: 'ליאור פרץ',     email: 'lior@pampasmood.co.il',   job_title: 'שיווק' },
      { id: uid(), username: 'ירדן שרעבי',    email: 'yarden@pampasmood.co.il', job_title: 'E-Commerce' },
      { id: uid(), username: 'עומר דהן',      email: 'omer@pampasmood.co.il',   job_title: 'עיצוב' },
      { id: uid(), username: 'טל בן-ארי',     email: 'tal@pampasmood.co.il',    job_title: 'לוגיסטיקה' },
      { id: uid(), username: 'שירה גולדשטיין', email: 'shira@pampasmood.co.il',  job_title: 'לקוחות' },
    ];
    const boardId = uid();
    const groups = [
      { id: uid(), board_id: boardId, title: 'לביצוע',  color: '#5a7fb8', position: 0, collapsed: false },
      { id: uid(), board_id: boardId, title: 'בעבודה', color: '#c98a3b', position: 1, collapsed: false },
      { id: uid(), board_id: boardId, title: 'הושלם',  color: '#7a9d72', position: 2, collapsed: false },
    ];
    const colPerson   = { id: uid(), board_id: boardId, title: 'אחראי',      column_type: 'person',   position: 0, width: 160, config: null };
    const colStatus   = { id: uid(), board_id: boardId, title: 'סטטוס',      column_type: 'status',   position: 1, width: 140, config: { labels: [
      { name: 'בעבודה',   color: '#c98a3b' },
      { name: 'בוצע',     color: '#2e7d5c' },
      { name: 'תקוע',     color: '#b84545' },
      { name: 'לא התחיל', color: '#b8b8b8' },
    ]}};
    const colPriority = { id: uid(), board_id: boardId, title: 'עדיפות',     column_type: 'priority', position: 2, width: 120, config: { labels: [
      { name: 'קריטית',  color: '#333333' },
      { name: 'גבוהה',   color: '#b84545' },
      { name: 'בינונית', color: '#c98a3b' },
      { name: 'נמוכה',   color: '#5a7fb8' },
    ]}};
    const colDate = { id: uid(), board_id: boardId, title: 'תאריך יעד', column_type: 'date', position: 3, width: 140, config: null };
    const columns = [colPerson, colStatus, colPriority, colDate];
    const mkItem = (g, name, values, pos) => ({
      id: uid(), board_id: boardId, group_id: g, parent_id: null, name, position: pos,
      values, dependencies: [], attachments: [],
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    const items = [
      mkItem(groups[1].id, 'Instagram Reels — קולקציית קיץ',   { [colPerson.id]: 'ליאור פרץ',   [colStatus.id]: 'בעבודה', [colPriority.id]: 'גבוהה',  [colDate.id]: '2026-07-15' }, 0),
      mkItem(groups[1].id, 'Google Ads — קמפיין זרים',         { [colPerson.id]: 'ירדן שרעבי', [colStatus.id]: 'בעבודה', [colPriority.id]: 'קריטית', [colDate.id]: '2026-07-12' }, 1),
      mkItem(groups[2].id, 'שיתוף פעולה עם משפיענית TikTok',    { [colPerson.id]: 'ליאור פרץ',   [colStatus.id]: 'בוצע',   [colPriority.id]: 'גבוהה',  [colDate.id]: '2026-07-10' }, 0),
      mkItem(groups[0].id, 'קמפיין וולנטיין',                    { [colPerson.id]: 'ליאור פרץ',   [colStatus.id]: 'לא התחיל', [colPriority.id]: 'בינונית', [colDate.id]: '2026-08-01' }, 0),
      mkItem(groups[0].id, 'שיתוף פעולה עם בלוג עיצוב',          { [colPerson.id]: 'נועה אזולאי', [colStatus.id]: 'לא התחיל', [colPriority.id]: 'גבוהה',   [colDate.id]: '2026-07-25' }, 1),
      mkItem(groups[2].id, 'אירוע השקה — קולקציית אביב',         { [colPerson.id]: 'נועה אזולאי', [colStatus.id]: 'בוצע',   [colPriority.id]: 'קריטית', [colDate.id]: '2026-06-20' }, 1),
    ];
    return {
      me: users[0], // Noa is the "logged-in" user
      users, boards: [{ id: boardId, owner_id: users[0].id, name: 'שיווק וקמפיינים', description: 'קמפיינים ורשתות חברתיות',
        created_at: new Date().toISOString(), updated_at: new Date().toISOString() }],
      groups, columns, items,
      comments: [], activity: [], notifications: [], automations: [], presence: [],
    };
  }

  function localApi(path, opts = {}) {
    // Parse
    const method = (opts.method || 'GET').toUpperCase();
    const body = opts.body || {};
    const segs = path.split('?')[0].split('/').filter(Boolean);
    const db = S.localDb;
    const now = () => new Date().toISOString();
    // Helpers
    const find = (arr, id) => arr.find(x => x.id === id);
    const tree = (bid) => {
      const b = find(db.boards, bid); if (!b) return null;
      return { ...b,
        groups:  db.groups.filter(g => g.board_id === bid).sort((a,b)=>a.position-b.position),
        columns: db.columns.filter(c => c.board_id === bid).sort((a,b)=>a.position-b.position),
        items:   db.items.filter(i => i.board_id === bid).sort((a,b)=>a.position-b.position),
      };
    };
    const persist = (v) => { saveLocalDb(); return v; };

    // Auth
    if (segs[0] === 'auth' && segs[1] === 'me' && method === 'GET') return Promise.resolve(db.me);
    if (segs[0] === 'auth' && segs[1] === 'login' && method === 'POST') return Promise.resolve({ access_token: 'local', user: db.me });
    if (segs[0] === 'auth' && segs[1] === 'register' && method === 'POST') return Promise.resolve({ access_token: 'local', user: db.me });
    if (segs[0] === 'auth' && segs[1] === 'profile' && method === 'PATCH') { Object.assign(db.me, body); return Promise.resolve(persist(db.me)); }

    if (segs[0] === 'users' && !segs[1] && method === 'GET') return Promise.resolve(db.users);
    if (segs[0] === 'seed'  && method === 'POST') return Promise.resolve({ detail: 'Local mode — already seeded' });

    if (segs[0] === 'notifications' && !segs[1] && method === 'GET') return Promise.resolve(db.notifications);
    if (segs[0] === 'notifications' && segs[1] === 'read' && method === 'POST') { db.notifications.forEach(n => n.read = true); return Promise.resolve(persist({ ok: true })); }

    if (segs[0] === 'presence' && method === 'POST') return Promise.resolve({ ok: true });
    if (segs[0] === 'presence' && method === 'GET')  return Promise.resolve([]);
    if (segs[0] === 'my-tasks' && method === 'GET') {
      const meName = db.me.username;
      const personColIds = new Set(db.columns.filter(c => c.column_type === 'person').map(c => c.id));
      const mine = db.items.filter(it => {
        for (const cid of personColIds) {
          const v = String((it.values||{})[cid] || '');
          if (v.split(',').map(s => s.trim()).includes(meName)) return true;
        }
        return false;
      });
      return Promise.resolve(mine);
    }

    // Boards
    if (segs[0] === 'boards' && !segs[1] && method === 'GET') return Promise.resolve(db.boards);
    if (segs[0] === 'boards' && !segs[1] && method === 'POST') {
      const bid = uid();
      const board = { id: bid, owner_id: db.me.id, name: body.name || 'בורד חדש', description: body.description || '',
        created_at: now(), updated_at: now() };
      db.boards.push(board);
      // seed defaults
      const gs = [
        { title: 'לביצוע',  color: '#5a7fb8', position: 0 },
        { title: 'בעבודה', color: '#c98a3b', position: 1 },
        { title: 'הושלם',  color: '#7a9d72', position: 2 },
      ];
      for (const g of gs) db.groups.push({ id: uid(), board_id: bid, ...g, collapsed: false });
      const cs = [
        { title: 'אחראי',   column_type: 'person',   position: 0, config: null },
        { title: 'סטטוס',   column_type: 'status',   position: 1, config: { labels: [{name:'בעבודה',color:'#c98a3b'},{name:'בוצע',color:'#2e7d5c'},{name:'תקוע',color:'#b84545'},{name:'לא התחיל',color:'#b8b8b8'}] } },
        { title: 'עדיפות',  column_type: 'priority', position: 2, config: { labels: [{name:'קריטית',color:'#333'},{name:'גבוהה',color:'#b84545'},{name:'בינונית',color:'#c98a3b'},{name:'נמוכה',color:'#5a7fb8'}] } },
        { title: 'תאריך יעד', column_type: 'date', position: 3, config: null },
      ];
      for (const c of cs) db.columns.push({ id: uid(), board_id: bid, ...c, width: 140 });
      persist(); return Promise.resolve(tree(bid));
    }
    if (segs[0] === 'boards' && segs[1] && !segs[2] && method === 'GET')    return Promise.resolve(tree(segs[1]));
    if (segs[0] === 'boards' && segs[1] && !segs[2] && method === 'PATCH')  {
      const b = find(db.boards, segs[1]); if (!b) return Promise.reject(new Error('Not found'));
      Object.assign(b, body, { updated_at: now() }); return Promise.resolve(persist(tree(segs[1])));
    }
    if (segs[0] === 'boards' && segs[1] && !segs[2] && method === 'DELETE') {
      db.boards = db.boards.filter(x => x.id !== segs[1]);
      db.groups = db.groups.filter(x => x.board_id !== segs[1]);
      db.columns = db.columns.filter(x => x.board_id !== segs[1]);
      db.items = db.items.filter(x => x.board_id !== segs[1]);
      return Promise.resolve(persist({}));
    }
    if (segs[0] === 'boards' && segs[1] && segs[2] === 'duplicate' && method === 'POST') {
      const t = tree(segs[1]); if (!t) return Promise.reject(new Error('Not found'));
      const nb = uid();
      db.boards.push({ id: nb, owner_id: db.me.id, name: t.name + ' (עותק)', description: t.description, created_at: now(), updated_at: now() });
      const gmap = {}; for (const g of t.groups) { const ng = uid(); gmap[g.id] = ng; db.groups.push({ ...g, id: ng, board_id: nb }); }
      const cmap = {}; for (const c of t.columns) { const nc = uid(); cmap[c.id] = nc; db.columns.push({ ...c, id: nc, board_id: nb }); }
      if (body.with_items) for (const it of t.items) {
        const nvals = {}; for (const [k, v] of Object.entries(it.values || {})) nvals[cmap[k] || k] = v;
        db.items.push({ ...it, id: uid(), board_id: nb, group_id: gmap[it.group_id], values: nvals, dependencies: [] });
      }
      return Promise.resolve(persist(tree(nb)));
    }
    if (segs[0] === 'boards' && segs[1] && segs[2] === 'groups' && method === 'POST') {
      const g = { id: uid(), board_id: segs[1], title: body.title || 'קבוצה', color: body.color || '#8c7ab8', position: body.position || 0, collapsed: false };
      db.groups.push(g); return Promise.resolve(persist(g));
    }
    if (segs[0] === 'boards' && segs[1] && segs[2] === 'columns' && method === 'POST') {
      const c = { id: uid(), board_id: segs[1], title: body.title, column_type: body.column_type, position: body.position || 0, width: body.width || 140, config: body.config || null };
      db.columns.push(c); return Promise.resolve(persist(c));
    }
    if (segs[0] === 'boards' && segs[1] && segs[2] === 'items' && method === 'POST') {
      const it = { id: uid(), board_id: segs[1], group_id: body.group_id, parent_id: body.parent_id || null, name: body.name,
        position: body.position || 0, values: body.values || {}, dependencies: body.dependencies || [], attachments: body.attachments || [],
        created_at: now(), updated_at: now() };
      db.items.push(it); return Promise.resolve(persist(it));
    }
    if (segs[0] === 'boards' && segs[1] && segs[2] === 'activity' && method === 'GET') return Promise.resolve(db.activity.filter(a => a.board_id === segs[1]));
    if (segs[0] === 'boards' && segs[1] && segs[2] === 'automations' && method === 'GET') return Promise.resolve(db.automations.filter(a => a.board_id === segs[1]));
    if (segs[0] === 'boards' && segs[1] && segs[2] === 'automations' && method === 'POST') {
      const a = { id: uid(), board_id: segs[1], trigger: body.trigger, action: body.action, enabled: body.enabled !== false };
      db.automations.push(a); return Promise.resolve(persist({ id: a.id }));
    }

    // Groups by id
    if (segs[0] === 'groups' && segs[1] && method === 'PATCH') {
      const g = find(db.groups, segs[1]); if (!g) return Promise.reject(new Error('Not found'));
      Object.assign(g, body); return Promise.resolve(persist(g));
    }
    if (segs[0] === 'groups' && segs[1] && method === 'DELETE') {
      db.groups = db.groups.filter(x => x.id !== segs[1]);
      db.items = db.items.filter(x => x.group_id !== segs[1]);
      return Promise.resolve(persist({}));
    }
    // Columns by id
    if (segs[0] === 'columns' && segs[1] && method === 'PATCH') {
      const c = find(db.columns, segs[1]); if (!c) return Promise.reject(new Error('Not found'));
      Object.assign(c, body); return Promise.resolve(persist(c));
    }
    if (segs[0] === 'columns' && segs[1] && method === 'DELETE') {
      db.columns = db.columns.filter(x => x.id !== segs[1]);
      return Promise.resolve(persist({}));
    }
    // Items by id
    if (segs[0] === 'items' && segs[1] && !segs[2] && method === 'GET') { const it = find(db.items, segs[1]); return it ? Promise.resolve(it) : Promise.reject(new Error('Not found')); }
    if (segs[0] === 'items' && segs[1] && !segs[2] && method === 'PATCH') {
      const it = find(db.items, segs[1]); if (!it) return Promise.reject(new Error('Not found'));
      if (body.values) it.values = { ...(it.values || {}), ...body.values };
      for (const k of ['name', 'group_id', 'position', 'parent_id', 'dependencies', 'attachments']) if (body[k] !== undefined) it[k] = body[k];
      it.updated_at = now();
      return Promise.resolve(persist(it));
    }
    if (segs[0] === 'items' && segs[1] && !segs[2] && method === 'DELETE') {
      db.items = db.items.filter(x => x.id !== segs[1]);
      return Promise.resolve(persist({}));
    }
    if (segs[0] === 'items' && segs[1] && segs[2] === 'duplicate' && method === 'POST') {
      const src = find(db.items, segs[1]); if (!src) return Promise.reject(new Error('Not found'));
      const it = { ...src, id: uid(), name: src.name + ' (עותק)', position: (src.position || 0) + 1, updated_at: now(), dependencies: [] };
      db.items.push(it); return Promise.resolve(persist(it));
    }
    if (segs[0] === 'items' && segs[1] && segs[2] === 'comments' && method === 'GET') {
      const cs = db.comments.filter(c => c.item_id === segs[1]);
      return Promise.resolve(cs.map(c => ({ ...c, username: db.me.username, avatar_url: db.me.avatar_url })));
    }
    if (segs[0] === 'items' && segs[1] && segs[2] === 'comments' && method === 'POST') {
      const c = { id: uid(), item_id: segs[1], user_id: db.me.id, text: body.text, created_at: now() };
      db.comments.push(c);
      return Promise.resolve(persist({ ...c, username: db.me.username, avatar_url: db.me.avatar_url }));
    }

    return Promise.reject(new Error('Unknown local endpoint: ' + path));
  }

  function enterLocalMode(reason) {
    if (S.local) return;
    S.local = true;
    S.localDb = loadLocalDb();
    S.user = S.localDb.me;
    S.token = 'local';
    console.info('[tasks] entering LOCAL mode:', reason);
  }

  function localCsvExport() {
    const b = S.board; if (!b) return;
    const cols = (b.columns || []).slice().sort((a,b)=>a.position-b.position);
    const groupsById = Object.fromEntries((b.groups || []).map(g => [g.id, g]));
    const header = ['קבוצה', 'משימה', ...cols.map(c => c.title)];
    const rows = [header];
    for (const it of (b.items || []).slice().sort((a,b)=>a.position-b.position)) {
      const gr = groupsById[it.group_id]?.title || '';
      const line = [gr, it.name];
      for (const c of cols) {
        const v = (it.values || {})[c.id];
        line.push(v && typeof v === 'object' ? JSON.stringify(v) : (v == null ? '' : String(v)));
      }
      rows.push(line);
    }
    const csv = '﻿' + rows.map(r => r.map(cell => {
      const s = String(cell);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `board-${b.name || 'export'}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── Toasts ─────────────────────────────────────────────────────────────
  function toast(msg, opts = {}) {
    let host = $('.toasts');
    if (!host) { host = el('div', { class: 'toasts' }); document.body.appendChild(host); }
    const t = el('div', { class: 'toast' }, el('span', {}, msg));
    if (opts.action) {
      const btn = el('button', { onclick: () => { opts.action(); t.remove(); } }, opts.action.label || 'בטל');
      t.appendChild(btn);
    }
    host.appendChild(t);
    setTimeout(() => t.remove(), opts.ttl || 4000);
  }

  // ── Modal (confirm/prompt) ─────────────────────────────────────────────
  function modal({ title, body, actions = [{ label: 'סגור', primary: true }] }) {
    return new Promise((resolve) => {
      const back = el('div', { class: 'modal-back' });
      const box = el('div', { class: 'modal' });
      if (title) box.appendChild(el('h3', {}, title));
      if (typeof body === 'string') box.appendChild(el('p', {}, body));
      else if (body) box.appendChild(body);
      const actionsEl = el('div', { class: 'actions' });
      for (const a of actions) {
        actionsEl.appendChild(el('button', {
          class: (a.primary ? 'primary' : '') + (a.danger ? ' danger' : ''),
          onclick: () => { back.remove(); resolve(a.value); },
        }, a.label));
      }
      box.appendChild(actionsEl);
      back.appendChild(box);
      document.body.appendChild(back);
      requestAnimationFrame(() => back.classList.add('open'));
    });
  }

  // ── Popover (close on outside click) ───────────────────────────────────
  function popover(anchor, contentBuilder) {
    document.querySelectorAll('.popover').forEach(p => p.remove());
    const pop = el('div', { class: 'popover' });
    contentBuilder(pop, () => pop.remove());
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.top = (r.bottom + window.scrollY + 4) + 'px';
    pop.style.right = (window.innerWidth - r.right) + 'px';
    setTimeout(() => {
      const close = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('mousedown', close); } };
      document.addEventListener('mousedown', close);
    }, 0);
    return pop;
  }

  // ── Boot / mount ───────────────────────────────────────────────────────
  // Default demo identity — used for silent auto-login so the user never
  // sees a login screen when switching to the Tasks tab.
  const DEFAULT_EMAIL = 'noa@pampasmood.co.il';
  const DEFAULT_PASSWORD = 'demo123';
  const DEFAULT_USERNAME = 'נועה אזולאי';

  async function silentLogin() {
    // 1. Try existing token against the live API
    if (S.token) {
      try { S.user = await api('auth/me'); return true; }
      catch (e) {
        if (e.networkFail) { enterLocalMode('token check network fail'); return true; }
        S.token = ''; localStorage.removeItem('tasks_token');
      }
    }
    // 2. Try login with the default demo user
    try {
      const r = await api('auth/login', { method: 'POST', body: { email: DEFAULT_EMAIL, password: DEFAULT_PASSWORD } });
      S.token = r.access_token; localStorage.setItem('tasks_token', S.token);
      S.user = r.user; return true;
    } catch (e) { if (e.networkFail) { enterLocalMode('login network fail'); return true; } }
    // 3. Seed the DB then retry login
    try { await api('seed', { method: 'POST' }); } catch (e) { if (e.networkFail) { enterLocalMode('seed network fail'); return true; } }
    try {
      const r = await api('auth/login', { method: 'POST', body: { email: DEFAULT_EMAIL, password: DEFAULT_PASSWORD } });
      S.token = r.access_token; localStorage.setItem('tasks_token', S.token);
      S.user = r.user; return true;
    } catch (e) { if (e.networkFail) { enterLocalMode('login retry network fail'); return true; } }
    // 4. Last resort: register a fresh demo user
    try {
      const r = await api('auth/register', { method: 'POST', body: { email: DEFAULT_EMAIL, password: DEFAULT_PASSWORD, username: DEFAULT_USERNAME } });
      S.token = r.access_token; localStorage.setItem('tasks_token', S.token);
      S.user = r.user; return true;
    } catch (e) {
      // If everything failed, fall back to fully-local demo mode.
      enterLocalMode('all-auth-paths failed: ' + (e.message || 'unknown'));
      return true;
    }
  }

  window.TasksApp = {
    _mounted: false,
    async mount(selector) {
      S.root = typeof selector === 'string' ? document.querySelector(selector) : selector;
      if (!S.root) return;
      this._mounted = true;
      S.root.innerHTML = '';
      const shell = el('div', { class: 'tasks-shell' });
      S.root.appendChild(shell);
      S.shellEl = shell;

      // Show a small loading state while we auto-authenticate.
      shell.appendChild(el('div', { class: 'empty-state' }, el('p', {}, 'טוען...')));
      const ok = await silentLogin();
      if (!ok) return; // toast already shown
      await bootstrapWorkspace();
      startPolling();
    },
  };

  async function bootstrapWorkspace() {
    S.shellEl.innerHTML = '';
    S.shellEl.appendChild(renderTopbar());
    const body = el('div', { class: 'tasks-body' });
    body.appendChild(renderSidebar());
    const ws = el('div', { class: 'tasks-workspace', id: 'tasks-workspace' });
    body.appendChild(ws);
    S.shellEl.appendChild(body);

    try {
      const [users, boards, notif] = await Promise.all([
        api('users'), api('boards'), api('notifications'),
      ]);
      S.users = users; S.boards = boards; S.notifications = notif;
    } catch (e) {
      toast('שגיאה בטעינת נתונים: ' + e.message);
    }
    // Auto-seed if empty
    if (S.boards.length === 0) {
      try {
        await api('seed', { method: 'POST' });
        S.boards = await api('boards');
      } catch { /* silent */ }
    }
    if (S.boards.length && !S.currentBoardId) S.currentBoardId = S.boards[0].id;
    updateBellBadge();
    refreshSidebar();
    if (S.currentBoardId) {
      await loadBoard(S.currentBoardId);
      S.view = 'table';
      renderWorkspace();
    } else {
      S.view = 'landing';
      renderWorkspace();
    }
  }

  async function loadBoard(id) {
    try {
      S.board = await api('boards/' + id);
      S.currentBoardId = id;
      S.selection.clear();
    } catch (e) { toast('שגיאה בטעינת בורד: ' + e.message); }
  }

  // ── Login / Register ───────────────────────────────────────────────────
  function renderLogin() {
    let mode = 'login'; // or 'register'
    const wrap = el('div', { class: 'login-wrap' });
    function paint() {
      wrap.innerHTML = '';
      wrap.appendChild(el('h2', {}, mode === 'login' ? 'התחברות' : 'הרשמה'));
      wrap.appendChild(el('div', { class: 'sub' }, 'ניהול משימות של NOVIIA'));
      const err = el('div', { class: 'err' });
      const fields = {};
      const addField = (key, label, type='text') => {
        wrap.appendChild(el('label', {}, label));
        const inp = el('input', { type, name: key });
        fields[key] = inp;
        wrap.appendChild(inp);
      };
      if (mode === 'register') addField('username', 'שם מלא');
      addField('email', 'אימייל', 'email');
      addField('password', 'סיסמה', 'password');
      wrap.appendChild(err);
      const submit = el('button', { class: 'primary' }, mode === 'login' ? 'התחבר' : 'הרשם');
      submit.addEventListener('click', async () => {
        err.textContent = '';
        submit.disabled = true; submit.textContent = 'מעבד...';
        try {
          const body = {}; for (const [k, v] of Object.entries(fields)) body[k] = v.value.trim();
          const path = mode === 'login' ? 'auth/login' : 'auth/register';
          const r = await api(path, { method: 'POST', body });
          S.token = r.access_token; localStorage.setItem('tasks_token', S.token);
          S.user = r.user;
          await bootstrapWorkspace();
          startPolling();
        } catch (e) {
          err.textContent = e.message || 'שגיאה';
          submit.disabled = false; submit.textContent = mode === 'login' ? 'התחבר' : 'הרשם';
        }
      });
      wrap.appendChild(submit);
      const sw = el('div', { class: 'switch' });
      const link = el('a', {}, mode === 'login' ? 'עדיין אין לך חשבון? הרשמה' : 'כבר יש לך חשבון? התחבר');
      link.addEventListener('click', () => { mode = mode === 'login' ? 'register' : 'login'; paint(); });
      sw.appendChild(link);
      wrap.appendChild(sw);
      wrap.appendChild(el('div', { class: 'demo-hint' }, 'דמו: noa@pampasmood.co.il · demo123'));
    }
    paint();
    S.shellEl.innerHTML = '';
    S.shellEl.appendChild(wrap);
  }

  // ── Topbar ─────────────────────────────────────────────────────────────
  function renderTopbar() {
    const bar = el('div', { class: 'tasks-topbar' });
    bar.appendChild(el('div', {},
      el('div', { class: 't-title' }, 'ניהול משימות'),
      el('div', { class: 't-sub' },
        (S.user ? 'שלום, ' + S.user.username : '') +
        (S.local ? '  ·  מצב הדגמה מקומי' : ''))));
    bar.appendChild(el('div', { class: 't-spacer' }));

    const views = el('div', { class: 'tasks-views' });
    const viewDefs = [
      ['table', 'טבלה'], ['kanban', 'קנבן'], ['calendar', 'לוח שנה'],
      ['gantt', 'ציר זמן'], ['mywork', 'העבודה שלי'], ['dashboard', 'דשבורד'],
    ];
    for (const [key, label] of viewDefs) {
      const btn = el('button', { class: S.view === key ? 'active' : '' }, label);
      btn.addEventListener('click', () => { S.view = key; renderWorkspace(); renderTopbarViews(); });
      views.appendChild(btn);
    }
    S.topbarViewsEl = views;
    bar.appendChild(views);

    const search = el('div', { class: 'tasks-search' });
    search.appendChild(el('span', { class: 'icon' }, '⌕'));
    const searchInp = el('input', { placeholder: 'חיפוש...', value: S.filters.q || '' });
    searchInp.addEventListener('input', () => { S.filters.q = searchInp.value; saveFilters(); refreshWorkspaceThrottled(); });
    search.appendChild(searchInp);
    bar.appendChild(search);

    const bell = el('div', { class: 'tasks-bell', title: 'התראות' }, '🔔');
    bell.addEventListener('click', () => showNotifications(bell));
    S.bellEl = bell; bar.appendChild(bell);

    const presence = el('div', { class: 'tasks-presence' });
    S.presenceEl = presence; bar.appendChild(presence);
    refreshPresence();

    return bar;
  }

  function renderTopbarViews() {
    if (!S.topbarViewsEl) return;
    S.topbarViewsEl.querySelectorAll('button').forEach((b, i) => {
      const keys = ['table','kanban','calendar','gantt','mywork','dashboard'];
      b.classList.toggle('active', keys[i] === S.view);
    });
  }

  let _searchDebounce;
  function refreshWorkspaceThrottled() {
    clearTimeout(_searchDebounce);
    _searchDebounce = setTimeout(() => renderWorkspace(), 200);
  }

  function updateBellBadge() {
    if (!S.bellEl) return;
    const unread = (S.notifications || []).filter(n => !n.read).length;
    S.bellEl.querySelectorAll('.badge').forEach(b => b.remove());
    if (unread) S.bellEl.appendChild(el('span', { class: 'badge' }, String(unread)));
  }

  function refreshPresence() {
    if (!S.presenceEl) return;
    S.presenceEl.innerHTML = '';
    for (const p of (S.presence || []).slice(0, 5)) {
      const a = el('div', { class: 'av', title: p.username });
      if (p.avatar_url) a.appendChild(el('img', { src: p.avatar_url, alt: p.username }));
      else a.textContent = initials(p.username);
      S.presenceEl.appendChild(a);
    }
  }

  function saveFilters() { localStorage.setItem('tasks_filters', JSON.stringify(S.filters)); }

  // ── Sidebar (boards) ───────────────────────────────────────────────────
  let _sidebarEl = null;
  function renderSidebar() {
    _sidebarEl = el('div', { class: 'tasks-side' });
    refreshSidebar();
    return _sidebarEl;
  }
  function refreshSidebar() {
    if (!_sidebarEl) return;
    _sidebarEl.innerHTML = '';
    _sidebarEl.appendChild(el('div', { class: 'side-label' }, 'הבורדים שלי'));
    for (const b of S.boards) {
      const it = el('div', { class: 'board-item' + (b.id === S.currentBoardId ? ' active' : '') });
      it.appendChild(el('div', { class: 'dot' }));
      it.appendChild(el('span', {}, b.name));
      it.addEventListener('click', async () => { await loadBoard(b.id); S.view = 'table'; renderWorkspace(); refreshSidebar(); });
      _sidebarEl.appendChild(it);
    }
    const btn = el('button', { class: 'new-board' }, '+ בורד חדש');
    btn.addEventListener('click', createBoardFlow);
    _sidebarEl.appendChild(btn);

    _sidebarEl.appendChild(el('div', { class: 'side-label', style: { marginTop: '14px' } }, 'תבניות'));
    for (const tpl of BOARD_TEMPLATES) {
      const it = el('div', { class: 'board-item' });
      it.appendChild(el('div', { class: 'dot', style: { background: tpl.color } }));
      it.appendChild(el('span', {}, tpl.name));
      it.addEventListener('click', () => createFromTemplate(tpl));
      _sidebarEl.appendChild(it);
    }
  }

  async function createBoardFlow() {
    let name = '';
    const inp = el('input', { placeholder: 'שם הבורד', value: '' });
    inp.addEventListener('input', () => { name = inp.value; });
    const res = await modal({
      title: 'בורד חדש',
      body: inp,
      actions: [
        { label: 'ביטול', value: false },
        { label: 'צור', primary: true, value: true },
      ],
    });
    if (!res || !inp.value.trim()) return;
    try {
      const b = await api('boards', { method: 'POST', body: { name: inp.value.trim() } });
      S.boards.push({ id: b.id, name: b.name, description: b.description, owner_id: b.owner_id, created_at: b.created_at });
      S.currentBoardId = b.id; S.board = b; S.view = 'table';
      refreshSidebar(); renderWorkspace();
    } catch (e) { toast('שגיאה: ' + e.message); }
  }

  const BOARD_TEMPLATES = [
    {
      name: 'ניהול הזמנות ספקים', color: '#c98a3b',
      groups: [{ title: 'ממתין', color: '#c98a3b' }, { title: 'נשלח', color: '#5a7fb8' }, { title: 'התקבל', color: '#7a9d72' }],
      columns: [
        { title: 'ספק', column_type: 'text' },
        { title: 'סטטוס', column_type: 'status', config: { labels: [{name:'הזמנתי',color:'#c98a3b'},{name:'נשלח',color:'#5a7fb8'},{name:'התקבל',color:'#2e7d5c'},{name:'עיכוב',color:'#b84545'}] } },
        { title: 'סכום', column_type: 'number' },
        { title: 'תאריך הזמנה', column_type: 'date' },
      ],
    },
    {
      name: 'קמפיין שיווק', color: '#8c7ab8',
      groups: [{ title: 'רעיונות', color: '#8c7ab8' }, { title: 'בהפקה', color: '#c98a3b' }, { title: 'עלה לאוויר', color: '#7a9d72' }],
      columns: [
        { title: 'אחראי', column_type: 'person' },
        { title: 'סטטוס', column_type: 'status', config: { labels: [{name:'רעיון',color:'#b8b8b8'},{name:'בעבודה',color:'#c98a3b'},{name:'עלה',color:'#2e7d5c'},{name:'תקוע',color:'#b84545'}] } },
        { title: 'עדיפות', column_type: 'priority', config: { labels: [{name:'גבוהה',color:'#b84545'},{name:'בינונית',color:'#c98a3b'},{name:'נמוכה',color:'#5a7fb8'}] } },
        { title: 'תאריך יעד', column_type: 'date' },
        { title: 'קישור', column_type: 'link' },
      ],
    },
    {
      name: 'To-Do שבועי', color: '#4ea29c',
      groups: [{ title: 'היום', color: '#b84545' }, { title: 'השבוע', color: '#c98a3b' }, { title: 'הבא', color: '#5a7fb8' }],
      columns: [
        { title: 'סטטוס', column_type: 'status', config: { labels: [{name:'לביצוע',color:'#b8b8b8'},{name:'בעבודה',color:'#c98a3b'},{name:'בוצע',color:'#2e7d5c'}] } },
        { title: 'עדיפות', column_type: 'priority', config: { labels: [{name:'גבוהה',color:'#b84545'},{name:'בינונית',color:'#c98a3b'},{name:'נמוכה',color:'#5a7fb8'}] } },
        { title: 'הושלם', column_type: 'checkbox' },
      ],
    },
  ];

  async function createFromTemplate(tpl) {
    try {
      const b = await api('boards', { method: 'POST', body: { name: tpl.name } });
      // Delete default groups+columns from freshly-created board
      for (const g of (b.groups || [])) await api('groups/' + g.id, { method: 'DELETE' }).catch(()=>{});
      for (const c of (b.columns || [])) await api('columns/' + c.id, { method: 'DELETE' }).catch(()=>{});
      // Add template groups+columns
      let pos = 0;
      for (const g of tpl.groups) {
        await api('boards/' + b.id + '/groups', { method: 'POST', body: { title: g.title, color: g.color, position: pos++ } });
      }
      pos = 0;
      for (const c of tpl.columns) {
        await api('boards/' + b.id + '/columns', { method: 'POST', body: { title: c.title, column_type: c.column_type, config: c.config || null, position: pos++ } });
      }
      S.boards.push({ id: b.id, name: b.name });
      await loadBoard(b.id);
      S.view = 'table'; refreshSidebar(); renderWorkspace();
      toast('נוצר בורד מתבנית "' + tpl.name + '"');
    } catch (e) { toast('שגיאה: ' + e.message); }
  }

  // ── Workspace router ───────────────────────────────────────────────────
  function renderWorkspace() {
    const ws = $('#tasks-workspace'); if (!ws) return;
    ws.innerHTML = '';
    if (S.view === 'landing' || !S.currentBoardId) return ws.appendChild(renderLanding());
    ws.appendChild(renderBoardHead());
    if (S.view !== 'mywork' && S.view !== 'dashboard') ws.appendChild(renderFilterBar());
    if (S.view === 'table') ws.appendChild(renderTableView());
    else if (S.view === 'kanban') ws.appendChild(renderKanbanView());
    else if (S.view === 'calendar') ws.appendChild(renderCalendarView());
    else if (S.view === 'gantt') ws.appendChild(renderGanttView());
    else if (S.view === 'mywork') ws.appendChild(renderMyWorkView());
    else if (S.view === 'dashboard') ws.appendChild(renderDashboardView());
  }

  function renderLanding() {
    const wrap = el('div', { class: 'landing' });
    wrap.appendChild(el('div', { class: 'greet' }, `${greeting()}, ${S.user.username} 👋`));
    wrap.appendChild(el('div', { class: 'greet-sub' }, 'הנה מבט מהיר על היום שלך'));
    const grid = el('div', { class: 'landing-grid' });
    grid.appendChild(el('div', { class: 'landing-card' },
      el('div', { class: 'lc-label' }, 'בורדים'),
      el('div', { class: 'lc-num' }, String(S.boards.length))));
    grid.appendChild(el('div', { class: 'landing-card' },
      el('div', { class: 'lc-label' }, 'התראות שלא נקראו'),
      el('div', { class: 'lc-num' }, String((S.notifications||[]).filter(n => !n.read).length))));
    const cta = el('div', { class: 'landing-card' });
    cta.appendChild(el('div', { class: 'lc-label' }, 'התחל'));
    const btn = el('button', { style: { marginTop: '8px', background: 'linear-gradient(135deg,var(--c-rose),var(--c-violet))', color: 'white', border: 0, borderRadius: '10px', padding: '10px 18px', cursor: 'pointer', fontFamily: 'inherit' } }, '+ בורד ראשון');
    btn.addEventListener('click', createBoardFlow);
    cta.appendChild(btn);
    grid.appendChild(cta);
    wrap.appendChild(grid);
    return wrap;
  }

  function renderBoardHead() {
    const head = el('div', { class: 'board-head' });
    const b = S.board || {};
    head.appendChild(el('div', {},
      el('div', { class: 'b-title' }, b.name || ''),
      el('div', { class: 'b-desc' }, b.description || '')));
    head.appendChild(el('div', { class: 'b-spacer' }));
    const addBtn = el('button', { class: 'b-btn primary' }, '+ הוסף משימה');
    addBtn.addEventListener('click', () => quickAddFocus());
    head.appendChild(addBtn);
    const menu = el('button', { class: 'b-btn' }, '⋯');
    menu.addEventListener('click', (e) => openBoardMenu(menu));
    head.appendChild(menu);
    return head;
  }

  function openBoardMenu(anchor) {
    popover(anchor, (pop, close) => {
      const add = (label, fn) => {
        const o = el('div', { class: 'opt' }, label);
        o.addEventListener('click', () => { close(); fn(); });
        pop.appendChild(o);
      };
      add('הוסף עמודה', addColumnFlow);
      add('הוסף קבוצה', addGroupFlow);
      add('ייצא CSV', () => S.local ? localCsvExport() : window.open('/api/tasks/boards/' + S.currentBoardId + '/export.csv' + '?token=' + encodeURIComponent(S.token), '_blank'));
      add('שכפל בורד', duplicateBoardFlow);
      add('אוטומציות', openAutomationsPanel);
      add('יומן פעילות', openActivityPanel);
      const del = el('div', { class: 'opt', style: { color: 'var(--danger)' } }, 'מחק בורד');
      del.addEventListener('click', () => { close(); deleteBoardFlow(); });
      pop.appendChild(del);
    });
  }

  async function deleteBoardFlow() {
    const b = S.board;
    const inp = el('input', { placeholder: 'הקלד את שם הבורד לאישור' });
    const res = await modal({
      title: 'מחיקת בורד', body: (() => {
        const w = el('div');
        w.appendChild(el('p', {}, `כדי למחוק את הבורד "${b.name}" הקלד את שמו במדויק. הפעולה בלתי-הפיכה.`));
        w.appendChild(inp);
        return w;
      })(),
      actions: [{ label: 'ביטול', value: false }, { label: 'מחק לצמיתות', danger: true, value: true }],
    });
    if (!res) return;
    if (inp.value.trim() !== b.name) { toast('השם לא תואם — הבורד לא נמחק'); return; }
    try {
      await api('boards/' + b.id, { method: 'DELETE' });
      S.boards = S.boards.filter(x => x.id !== b.id);
      S.currentBoardId = S.boards[0]?.id || null;
      if (S.currentBoardId) await loadBoard(S.currentBoardId); else S.board = null;
      refreshSidebar(); renderWorkspace();
      toast('הבורד נמחק');
    } catch (e) { toast('שגיאה: ' + e.message); }
  }

  async function duplicateBoardFlow() {
    const withItems = await modal({
      title: 'שכפל בורד',
      body: 'לכלול את הפריטים או רק את המבנה?',
      actions: [
        { label: 'ביטול', value: null },
        { label: 'מבנה בלבד', value: false },
        { label: 'כולל פריטים', primary: true, value: true },
      ],
    });
    if (withItems == null) return;
    try {
      const nb = await api('boards/' + S.currentBoardId + '/duplicate', { method: 'POST', body: { with_items: withItems } });
      S.boards.push({ id: nb.id, name: nb.name });
      await loadBoard(nb.id); refreshSidebar(); renderWorkspace();
      toast('הבורד שוכפל');
    } catch (e) { toast('שגיאה: ' + e.message); }
  }

  // ── Filter bar ─────────────────────────────────────────────────────────
  function renderFilterBar() {
    const bar = el('div', { class: 'filter-bar' });
    const persons = [...new Set(S.users.map(u => u.username))];
    const statuses = statusOptions();
    const priorities = priorityOptions();
    const groups = (S.board?.groups || []);
    // Person
    const pSel = el('select', {});
    pSel.appendChild(el('option', { value: '' }, 'כל האחראים'));
    for (const n of persons) pSel.appendChild(el('option', { value: n, selected: S.filters.person === n }, n));
    pSel.value = S.filters.person || '';
    pSel.addEventListener('change', () => { S.filters.person = pSel.value; saveFilters(); renderWorkspace(); });
    bar.appendChild(pSel);
    // Status
    const sSel = el('select', {});
    sSel.appendChild(el('option', { value: '' }, 'כל הסטטוסים'));
    for (const s of statuses) sSel.appendChild(el('option', { value: s.name }, s.name));
    sSel.value = S.filters.status || '';
    sSel.addEventListener('change', () => { S.filters.status = sSel.value; saveFilters(); renderWorkspace(); });
    bar.appendChild(sSel);
    // Priority
    const prSel = el('select', {});
    prSel.appendChild(el('option', { value: '' }, 'כל העדיפויות'));
    for (const p of priorities) prSel.appendChild(el('option', { value: p.name }, p.name));
    prSel.value = S.filters.priority || '';
    prSel.addEventListener('change', () => { S.filters.priority = prSel.value; saveFilters(); renderWorkspace(); });
    bar.appendChild(prSel);
    // Group
    const gSel = el('select', {});
    gSel.appendChild(el('option', { value: '' }, 'כל הקבוצות'));
    for (const g of groups) gSel.appendChild(el('option', { value: g.id }, g.title));
    gSel.value = S.filters.group || '';
    gSel.addEventListener('change', () => { S.filters.group = gSel.value; saveFilters(); renderWorkspace(); });
    bar.appendChild(gSel);

    const count = el('div', { class: 'f-count' }, `${filteredItems().length} משימות`);
    bar.appendChild(count);
    const clr = el('button', { class: 'f-clear' }, 'נקה הכל');
    clr.addEventListener('click', () => { S.filters = {}; saveFilters(); renderWorkspace(); });
    bar.appendChild(clr);
    return bar;
  }

  function statusOptions() {
    const col = (S.board?.columns || []).find(c => c.column_type === 'status');
    return (col?.config?.labels || []);
  }
  function priorityOptions() {
    const col = (S.board?.columns || []).find(c => c.column_type === 'priority');
    return (col?.config?.labels || []);
  }
  function personCols() { return (S.board?.columns || []).filter(c => c.column_type === 'person'); }
  function statusCol() { return (S.board?.columns || []).find(c => c.column_type === 'status'); }
  function dateCol() { return (S.board?.columns || []).find(c => c.column_type === 'date'); }
  function labelColor(col, name) {
    const l = (col?.config?.labels || []).find(x => x.name === name);
    return l ? l.color : '#8a8a8a';
  }

  function filteredItems() {
    const items = S.board?.items || [];
    const q = (S.filters.q || '').trim().toLowerCase();
    const person = S.filters.person, status = S.filters.status, priority = S.filters.priority, group = S.filters.group;
    const stCol = statusCol();
    const prCol = (S.board?.columns || []).find(c => c.column_type === 'priority');
    return items.filter(it => {
      if (q && !String(it.name).toLowerCase().includes(q)) return false;
      if (group && it.group_id !== group) return false;
      if (person) {
        const hits = personCols().some(c => String((it.values||{})[c.id] || '').split(',').map(s=>s.trim()).includes(person));
        if (!hits) return false;
      }
      if (status && stCol && (it.values||{})[stCol.id] !== status) return false;
      if (priority && prCol && (it.values||{})[prCol.id] !== priority) return false;
      return true;
    });
  }

  // ── Table view ─────────────────────────────────────────────────────────
  let _quickAddInputs = new Map(); // group_id -> input el
  function quickAddFocus() {
    const anyGroup = (S.board?.groups || [])[0];
    if (!anyGroup) return;
    const inp = _quickAddInputs.get(anyGroup.id);
    if (inp) inp.focus();
  }

  function renderTableView() {
    const wrap = el('div', { class: 'groups-wrap' });
    _quickAddInputs = new Map();
    const cols = (S.board?.columns || []).slice().sort((a,b) => a.position - b.position);
    const items = filteredItems();
    const byGroup = new Map();
    for (const g of (S.board?.groups || [])) byGroup.set(g.id, []);
    for (const it of items) { if (byGroup.has(it.group_id)) byGroup.get(it.group_id).push(it); else { if (!byGroup.has(it.group_id)) byGroup.set(it.group_id, []); byGroup.get(it.group_id).push(it); } }

    for (const g of (S.board?.groups || []).slice().sort((a,b) => a.position - b.position)) {
      const groupItems = (byGroup.get(g.id) || []).slice().sort((a,b) => a.position - b.position);
      wrap.appendChild(renderGroupBlock(g, groupItems, cols));
    }

    if (!(S.board?.groups || []).length) {
      wrap.appendChild(emptyState('אין קבוצות בבורד', 'התחל בהוספת קבוצה ראשונה', 'הוסף קבוצה', addGroupFlow));
    }
    if (S.selection.size) renderBulkBar();
    else removeBulkBar();
    return wrap;
  }

  function renderGroupBlock(g, items, cols) {
    const block = el('div', { class: 'group-block' });
    const collapsed = !!g.collapsed;
    // Head
    const head = el('div', { class: 'group-head' + (collapsed ? ' collapsed' : '') });
    const chev = el('span', { class: 'chev' }, '▼');
    head.appendChild(chev);
    head.appendChild(el('div', { class: 'g-color', style: { background: g.color } }));
    const titleInp = el('input', { class: 'g-title', value: g.title });
    titleInp.addEventListener('blur', async () => {
      if (titleInp.value.trim() && titleInp.value.trim() !== g.title) {
        try { await api('groups/' + g.id, { method: 'PATCH', body: { title: titleInp.value.trim() } }); g.title = titleInp.value.trim(); }
        catch (e) { toast(e.message); titleInp.value = g.title; }
      }
    });
    head.appendChild(titleInp);
    head.appendChild(el('div', { class: 'g-count' }, String(items.length)));
    const menu = el('div', { class: 'g-menu' }, '⋯');
    menu.addEventListener('click', (e) => { e.stopPropagation(); openGroupMenu(menu, g); });
    head.appendChild(menu);
    head.addEventListener('click', async (e) => {
      if (e.target === titleInp || e.target === menu) return;
      const newCollapsed = !head.classList.contains('collapsed');
      head.classList.toggle('collapsed', newCollapsed);
      body.classList.toggle('collapsed', newCollapsed);
      g.collapsed = newCollapsed;
      try { await api('groups/' + g.id, { method: 'PATCH', body: { collapsed: newCollapsed } }); } catch {}
    });
    block.appendChild(head);

    // Body
    const body = el('div', { class: 'group-body' + (collapsed ? ' collapsed' : '') });
    const tblWrap = el('div', { class: 'tbl-wrap' });
    const tbl = el('table', { class: 'tbl' });
    // Header row
    const thead = el('thead');
    const hrow = el('tr');
    hrow.appendChild(el('th', { class: 'col-check' }));
    const nameTh = el('th', { class: 'col-name' }, el('span', { class: 'col-title' }, 'משימה'));
    hrow.appendChild(nameTh);
    for (const c of cols) {
      const th = el('th', { style: { width: (c.width || 140) + 'px' } });
      th.appendChild(el('span', { class: 'col-title' }, c.title));
      const cm = el('span', { class: 'col-menu' }, '⋯');
      cm.addEventListener('click', (e) => { e.stopPropagation(); openColumnMenu(cm, c); });
      th.appendChild(cm);
      // Resizer
      const rez = el('div', { class: 'col-resizer' });
      rez.addEventListener('mousedown', (e) => startColResize(e, c, th));
      th.appendChild(rez);
      hrow.appendChild(th);
    }
    thead.appendChild(hrow);
    tbl.appendChild(thead);

    // Body rows
    const tbody = el('tbody');
    for (const it of items) tbody.appendChild(renderRow(it, cols));
    // Quick-add row
    const qrow = el('tr', { class: 'add-item-row' });
    qrow.appendChild(el('td', {}, '+'));
    const nameTd = el('td', { colspan: String(cols.length + 1) });
    const nameInp = el('input', { placeholder: '+ הוסף משימה...' });
    nameInp.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter' && nameInp.value.trim()) {
        try {
          const it = await api('boards/' + S.currentBoardId + '/items', { method: 'POST', body: { name: nameInp.value.trim(), group_id: g.id, position: items.length } });
          S.board.items.push(it);
          nameInp.value = '';
          renderWorkspace();
        } catch (err) { toast(err.message); }
      }
    });
    _quickAddInputs.set(g.id, nameInp);
    nameTd.appendChild(nameInp);
    qrow.appendChild(nameTd);
    tbody.appendChild(qrow);

    // Summary row
    if (items.length) tbody.appendChild(renderSummaryRow(items, cols));

    tbl.appendChild(tbody);
    tblWrap.appendChild(tbl);
    body.appendChild(tblWrap);
    block.appendChild(body);

    // Group DnD reordering
    head.setAttribute('draggable', 'true');
    head.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', 'group:' + g.id); });
    head.addEventListener('dragover', (e) => { const d = e.dataTransfer.getData('text/plain'); if (d && d.startsWith('group:')) e.preventDefault(); });
    head.addEventListener('drop', async (e) => {
      e.preventDefault();
      const d = e.dataTransfer.getData('text/plain');
      if (!d.startsWith('group:')) return;
      const fromId = d.slice(6);
      if (fromId === g.id) return;
      const order = (S.board.groups || []).slice().sort((a,b)=>a.position-b.position).map(x => x.id);
      const fromIdx = order.indexOf(fromId), toIdx = order.indexOf(g.id);
      if (fromIdx < 0 || toIdx < 0) return;
      order.splice(toIdx, 0, order.splice(fromIdx, 1)[0]);
      const patches = order.map((id, i) => api('groups/' + id, { method: 'PATCH', body: { position: i } }));
      await Promise.all(patches);
      order.forEach((id, i) => { const gg = S.board.groups.find(x => x.id === id); if (gg) gg.position = i; });
      renderWorkspace();
    });

    return block;
  }

  function renderRow(it, cols) {
    const tr = el('tr', { 'data-item': it.id });
    if (S.selection.has(it.id)) tr.classList.add('selected');
    // Checkbox
    const chkTd = el('td', { class: 'col-check' });
    const chk = el('input', { type: 'checkbox' });
    chk.checked = S.selection.has(it.id);
    chk.addEventListener('change', () => {
      if (chk.checked) S.selection.add(it.id); else S.selection.delete(it.id);
      tr.classList.toggle('selected', chk.checked);
      if (S.selection.size) renderBulkBar(); else removeBulkBar();
    });
    chkTd.appendChild(chk);
    tr.appendChild(chkTd);
    // Name (also drawer opener)
    const nameTd = el('td', { class: 'cell-name' });
    nameTd.appendChild(el('span', { class: 'item-drag' }, '⋮⋮'));
    nameTd.appendChild(document.createTextNode(it.name));
    nameTd.addEventListener('click', () => openDrawer(it.id));
    tr.appendChild(nameTd);
    // Value cells
    for (const c of cols) tr.appendChild(renderCell(it, c));

    // DnD: rows
    tr.setAttribute('draggable', 'true');
    tr.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', 'item:' + it.id); });
    tr.addEventListener('dragover', (e) => { const d = e.dataTransfer.getData('text/plain'); if (d && d.startsWith('item:')) e.preventDefault(); });
    tr.addEventListener('drop', async (e) => {
      e.preventDefault();
      const d = e.dataTransfer.getData('text/plain');
      if (!d.startsWith('item:')) return;
      const fromId = d.slice(5); if (fromId === it.id) return;
      const from = S.board.items.find(x => x.id === fromId); if (!from) return;
      try {
        await api('items/' + fromId, { method: 'PATCH', body: { group_id: it.group_id, position: it.position } });
        from.group_id = it.group_id; from.position = it.position;
        renderWorkspace();
      } catch (err) { toast(err.message); }
    });
    return tr;
  }

  function renderCell(it, col) {
    const td = el('td', { class: 'cell' });
    const v = (it.values || {})[col.id];
    switch (col.column_type) {
      case 'text': {
        const inp = el('input', { value: v || '' });
        inp.addEventListener('blur', () => saveCell(it, col, inp.value));
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
        td.appendChild(inp); break;
      }
      case 'status':
      case 'priority': {
        const chip = el('div', { class: 'status-chip' + (v ? '' : ' empty') }, v || '—');
        if (v) chip.style.background = labelColor(col, v);
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          popover(chip, (pop, close) => {
            for (const lbl of (col.config?.labels || [])) {
              const o = el('div', { class: 'opt' });
              o.appendChild(el('div', { class: 'swatch', style: { background: lbl.color } }));
              o.appendChild(el('span', {}, lbl.name));
              o.addEventListener('click', () => { close(); saveCell(it, col, lbl.name); });
              pop.appendChild(o);
            }
            const clr = el('div', { class: 'opt clear' }, 'נקה');
            clr.addEventListener('click', () => { close(); saveCell(it, col, ''); });
            pop.appendChild(clr);
          });
        });
        td.appendChild(chip); break;
      }
      case 'date': {
        const isOverdue = v && v < today() && (statusCol() && (it.values||{})[statusCol().id] !== 'בוצע');
        const span = el('div', { class: 'date-cell' + (v ? (isOverdue ? ' overdue' : '') : ' empty') }, v ? fmtDate(v) : '—');
        span.addEventListener('click', (e) => {
          const inp = el('input', { type: 'date', value: v || '' });
          inp.style.cssText = 'border:0;background:transparent;font-family:inherit;font-size:12px;';
          td.innerHTML = ''; td.appendChild(inp); inp.focus();
          inp.addEventListener('blur', () => { saveCell(it, col, inp.value); });
        });
        td.appendChild(span); break;
      }
      case 'person': {
        const val = String(v || '');
        const names = val ? val.split(',').map(s => s.trim()).filter(Boolean) : [];
        const cell = el('div', { class: 'person-cell' + (names.length ? '' : ' empty') });
        for (const n of names) {
          const u = S.users.find(x => x.username === n);
          const av = el('div', { class: 'p-av', title: n });
          if (u?.avatar_url) av.appendChild(el('img', { src: u.avatar_url, alt: n }));
          else av.textContent = initials(n);
          cell.appendChild(av);
        }
        cell.addEventListener('click', (e) => {
          e.stopPropagation();
          popover(cell, (pop, close) => {
            for (const u of S.users) {
              const o = el('div', { class: 'opt' });
              const av = el('div', { class: 'p-av', style: { width: '22px', height: '22px' } });
              if (u.avatar_url) av.appendChild(el('img', { src: u.avatar_url }));
              else av.textContent = initials(u.username);
              o.appendChild(av);
              o.appendChild(el('span', {}, u.username));
              o.addEventListener('click', () => {
                close();
                const set = new Set(names);
                if (set.has(u.username)) set.delete(u.username); else set.add(u.username);
                saveCell(it, col, Array.from(set).join(', '));
              });
              pop.appendChild(o);
            }
            const clr = el('div', { class: 'opt clear' }, 'נקה');
            clr.addEventListener('click', () => { close(); saveCell(it, col, ''); });
            pop.appendChild(clr);
          });
        });
        td.appendChild(cell); break;
      }
      case 'number': {
        const inp = el('input', { type: 'number', value: v == null ? '' : v, style: { textAlign: 'left' } });
        inp.addEventListener('blur', () => saveCell(it, col, inp.value === '' ? null : Number(inp.value)));
        td.appendChild(inp); td.classList.add('num-cell'); break;
      }
      case 'checkbox': {
        const inp = el('input', { type: 'checkbox' });
        if (v) inp.checked = true;
        inp.addEventListener('change', () => saveCell(it, col, inp.checked));
        td.appendChild(inp); td.classList.add('chk-cell'); break;
      }
      case 'dropdown': {
        const opts = (col.config?.options || []).map(o => o.name || o);
        const arr = Array.isArray(v) ? v : (v ? String(v).split(',').map(s=>s.trim()).filter(Boolean) : []);
        const wrap = el('div', {});
        for (const n of arr) wrap.appendChild(el('span', { class: 'chip' }, n));
        wrap.addEventListener('click', (e) => {
          e.stopPropagation();
          popover(wrap, (pop, close) => {
            for (const o of opts) {
              const it2 = el('div', { class: 'opt' }, o);
              it2.addEventListener('click', () => {
                close();
                const set = new Set(arr);
                if (set.has(o)) set.delete(o); else set.add(o);
                saveCell(it, col, Array.from(set));
              });
              pop.appendChild(it2);
            }
          });
        });
        td.appendChild(wrap); break;
      }
      case 'timeline': {
        const tv = v || {};
        td.appendChild(el('span', { class: 'date-cell' }, tv.start && tv.end ? `${fmtDate(tv.start)} → ${fmtDate(tv.end)}` : '—'));
        td.addEventListener('click', async () => {
          const start = el('input', { type: 'date', value: tv.start || '' });
          const end = el('input', { type: 'date', value: tv.end || '' });
          const body = el('div');
          body.appendChild(el('label', {}, 'התחלה')); body.appendChild(start);
          body.appendChild(el('label', {}, 'סיום')); body.appendChild(end);
          const r = await modal({ title: 'טווח תאריכים', body, actions: [{ label: 'ביטול', value: false }, { label: 'שמור', primary: true, value: true }] });
          if (r) saveCell(it, col, { start: start.value, end: end.value });
        });
        break;
      }
      case 'link': {
        const lv = v || {};
        const cell = el('div', { class: 'link-cell' });
        if (lv.url) cell.appendChild(el('a', { href: lv.url, target: '_blank', rel: 'noopener' }, lv.text || lv.url));
        else cell.appendChild(el('span', { class: 'date-cell empty' }, '—'));
        cell.addEventListener('click', async (e) => {
          if (e.target.tagName === 'A') return;
          const url = el('input', { placeholder: 'https://...', value: lv.url || '' });
          const text = el('input', { placeholder: 'טקסט (אופציונלי)', value: lv.text || '' });
          const body = el('div');
          body.appendChild(el('label', {}, 'קישור')); body.appendChild(url);
          body.appendChild(el('label', {}, 'טקסט')); body.appendChild(text);
          const r = await modal({ title: 'קישור', body, actions: [{ label: 'ביטול', value: false }, { label: 'שמור', primary: true, value: true }] });
          if (r) saveCell(it, col, { url: url.value.trim(), text: text.value.trim() });
        });
        td.appendChild(cell); break;
      }
      case 'rating': {
        const n = typeof v === 'number' ? v : 0;
        const cell = el('div', { class: 'rating-cell' });
        for (let i = 1; i <= 5; i++) {
          const s = el('span', { class: i <= n ? '' : 'star-off' }, '★');
          s.addEventListener('click', (e) => { e.stopPropagation(); saveCell(it, col, i === n ? 0 : i); });
          cell.appendChild(s);
        }
        td.appendChild(cell); break;
      }
      case 'reminder':
      default: {
        const inp = el('input', { value: v == null ? '' : String(v) });
        inp.addEventListener('blur', () => saveCell(it, col, inp.value));
        td.appendChild(inp);
      }
    }
    return td;
  }

  async function saveCell(it, col, value) {
    try {
      const updated = await api('items/' + it.id, { method: 'PATCH', body: { values: { [col.id]: value } } });
      Object.assign(it, updated);
      renderWorkspace();
    } catch (e) { toast('שגיאה בשמירה: ' + e.message); }
  }

  function renderSummaryRow(items, cols) {
    const stCol = statusCol();
    const cells = 2 + cols.length;
    const tr = el('tr', { class: 'summary-row' });
    const td = el('td', { colspan: String(cells) });
    if (stCol) {
      const counts = new Map();
      for (const it of items) {
        const s = (it.values || {})[stCol.id] || '—';
        counts.set(s, (counts.get(s) || 0) + 1);
      }
      const total = items.length;
      const bar = el('div', { class: 'summary-bar' });
      for (const [name, cnt] of counts.entries()) {
        const pct = (cnt / total) * 100;
        const seg = el('div', { style: { width: pct + '%', background: labelColor(stCol, name), height: '100%' }, title: `${name}: ${cnt}` });
        bar.appendChild(seg);
      }
      td.appendChild(bar);
    }
    // Number sums
    const nums = cols.filter(c => c.column_type === 'number');
    if (nums.length) {
      const sums = nums.map(c => {
        const total = items.reduce((s, it) => s + (Number((it.values||{})[c.id]) || 0), 0);
        return `${c.title}: ${total.toLocaleString('he-IL')}`;
      });
      td.appendChild(el('div', { style: { marginTop: '4px', fontSize: '11px', color: 'var(--text-3)' } }, sums.join('  ·  ')));
    }
    tr.appendChild(td);
    return tr;
  }

  function openGroupMenu(anchor, g) {
    popover(anchor, (pop, close) => {
      const add = (label, fn) => { const o = el('div', { class: 'opt' }, label); o.addEventListener('click', () => { close(); fn(); }); pop.appendChild(o); };
      add('שנה צבע', () => changeGroupColor(g));
      add('שנה שם', () => renameGroupFlow(g));
      const del = el('div', { class: 'opt', style: { color: 'var(--danger)' } }, 'מחק קבוצה');
      del.addEventListener('click', () => { close(); deleteGroup(g); });
      pop.appendChild(del);
    });
  }
  const PALETTE = ['#d4708f', '#8c7ab8', '#4ea29c', '#c98a3b', '#5a7fb8', '#7a9d72', '#b8b8b8', '#0a0a0a'];
  function changeGroupColor(g) {
    popover($('.group-head'), (pop, close) => {
      pop.style.display = 'flex'; pop.style.gap = '6px';
      for (const col of PALETTE) {
        const sw = el('div', { class: 'swatch', style: { width: '22px', height: '22px', background: col, cursor: 'pointer', borderRadius: '6px' } });
        sw.addEventListener('click', async () => {
          close();
          try { await api('groups/' + g.id, { method: 'PATCH', body: { color: col } }); g.color = col; renderWorkspace(); } catch (e) { toast(e.message); }
        });
        pop.appendChild(sw);
      }
    });
  }
  async function renameGroupFlow(g) {
    const inp = el('input', { value: g.title });
    const r = await modal({ title: 'שנה שם קבוצה', body: inp, actions: [{ label: 'ביטול', value: false }, { label: 'שמור', primary: true, value: true }] });
    if (!r || !inp.value.trim()) return;
    try { await api('groups/' + g.id, { method: 'PATCH', body: { title: inp.value.trim() } }); g.title = inp.value.trim(); renderWorkspace(); } catch (e) { toast(e.message); }
  }
  async function deleteGroup(g) {
    const r = await modal({ title: 'מחיקת קבוצה', body: `למחוק את "${g.title}" ואת כל המשימות בה?`, actions: [{ label: 'ביטול', value: false }, { label: 'מחק', danger: true, value: true }] });
    if (!r) return;
    try { await api('groups/' + g.id, { method: 'DELETE' }); await loadBoard(S.currentBoardId); renderWorkspace(); }
    catch (e) { toast(e.message); }
  }
  async function addGroupFlow() {
    const inp = el('input', { placeholder: 'שם הקבוצה' });
    const r = await modal({ title: 'הוסף קבוצה', body: inp, actions: [{ label: 'ביטול', value: false }, { label: 'הוסף', primary: true, value: true }] });
    if (!r || !inp.value.trim()) return;
    try {
      const g = await api('boards/' + S.currentBoardId + '/groups', { method: 'POST', body: { title: inp.value.trim(), position: (S.board.groups || []).length, color: PALETTE[(S.board.groups || []).length % PALETTE.length] } });
      S.board.groups.push(g); renderWorkspace();
    } catch (e) { toast(e.message); }
  }

  function openColumnMenu(anchor, col) {
    popover(anchor, (pop, close) => {
      const add = (label, fn) => { const o = el('div', { class: 'opt' }, label); o.addEventListener('click', () => { close(); fn(); }); pop.appendChild(o); };
      add('שנה שם', () => renameColumnFlow(col));
      if (['status', 'priority', 'dropdown'].includes(col.column_type)) add('ערוך תוויות', () => editLabelsFlow(col));
      const del = el('div', { class: 'opt', style: { color: 'var(--danger)' } }, 'מחק עמודה');
      del.addEventListener('click', () => { close(); deleteColumn(col); });
      pop.appendChild(del);
    });
  }
  async function renameColumnFlow(col) {
    const inp = el('input', { value: col.title });
    const r = await modal({ title: 'שנה שם עמודה', body: inp, actions: [{ label: 'ביטול', value: false }, { label: 'שמור', primary: true, value: true }] });
    if (!r || !inp.value.trim()) return;
    try { await api('columns/' + col.id, { method: 'PATCH', body: { title: inp.value.trim() } }); col.title = inp.value.trim(); renderWorkspace(); } catch (e) { toast(e.message); }
  }
  async function deleteColumn(col) {
    const r = await modal({ title: 'מחיקת עמודה', body: `למחוק את העמודה "${col.title}"?`, actions: [{ label: 'ביטול', value: false }, { label: 'מחק', danger: true, value: true }] });
    if (!r) return;
    try { await api('columns/' + col.id, { method: 'DELETE' }); await loadBoard(S.currentBoardId); renderWorkspace(); }
    catch (e) { toast(e.message); }
  }
  async function editLabelsFlow(col) {
    const wrap = el('div');
    const rows = [];
    const list = el('div');
    function paintList() {
      list.innerHTML = '';
      (col.config?.labels || []).forEach((lbl, i) => {
        const r = el('div', { style: { display: 'flex', gap: '6px', margin: '4px 0', alignItems: 'center' } });
        const swatch = el('input', { type: 'color', value: lbl.color });
        const name = el('input', { value: lbl.name, style: { flex: 1 } });
        const rm = el('button', { style: { border: 0, background: 'var(--danger)', color: 'white', borderRadius: '6px', padding: '4px 8px', cursor: 'pointer' } }, '×');
        rm.addEventListener('click', () => { col.config.labels.splice(i, 1); paintList(); });
        r.appendChild(swatch); r.appendChild(name); r.appendChild(rm);
        rows[i] = { swatch, name };
        list.appendChild(r);
      });
    }
    if (!col.config) col.config = { labels: [] };
    if (!col.config.labels) col.config.labels = [];
    paintList();
    wrap.appendChild(list);
    const addBtn = el('button', { style: { marginTop: '6px', border: '1px dashed var(--glass-border)', background: 'transparent', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer' } }, '+ הוסף תווית');
    addBtn.addEventListener('click', () => { col.config.labels.push({ name: 'חדש', color: '#8c7ab8' }); paintList(); });
    wrap.appendChild(addBtn);
    const r = await modal({ title: 'תוויות: ' + col.title, body: wrap, actions: [{ label: 'ביטול', value: false }, { label: 'שמור', primary: true, value: true }] });
    if (!r) return;
    col.config.labels = rows.map(r => ({ name: r.name.value.trim(), color: r.swatch.value })).filter(l => l.name);
    try { await api('columns/' + col.id, { method: 'PATCH', body: { config: col.config } }); renderWorkspace(); } catch (e) { toast(e.message); }
  }

  async function addColumnFlow() {
    const nameInp = el('input', { placeholder: 'שם העמודה' });
    const typeSel = el('select', {});
    for (const [key, label] of [
      ['text','טקסט'], ['status','סטטוס'], ['priority','עדיפות'], ['date','תאריך'],
      ['person','אחראי'], ['number','מספר'], ['checkbox','תיבת סימון'], ['dropdown','רשימה'],
      ['timeline','טווח תאריכים'], ['link','קישור'], ['rating','דירוג'],
    ]) typeSel.appendChild(el('option', { value: key }, label));
    const body = el('div');
    body.appendChild(el('label', {}, 'שם'));   body.appendChild(nameInp);
    body.appendChild(el('label', {}, 'סוג'));  body.appendChild(typeSel);
    const r = await modal({ title: 'עמודה חדשה', body, actions: [{ label: 'ביטול', value: false }, { label: 'הוסף', primary: true, value: true }] });
    if (!r || !nameInp.value.trim()) return;
    let cfg = null;
    if (['status','priority','dropdown'].includes(typeSel.value)) {
      cfg = { labels: [
        { name: 'אפשרות 1', color: '#8c7ab8' },
        { name: 'אפשרות 2', color: '#4ea29c' },
        { name: 'אפשרות 3', color: '#c98a3b' },
      ]};
    }
    try {
      const c = await api('boards/' + S.currentBoardId + '/columns', { method: 'POST', body: { title: nameInp.value.trim(), column_type: typeSel.value, position: (S.board.columns || []).length, config: cfg } });
      S.board.columns.push(c); renderWorkspace();
    } catch (e) { toast(e.message); }
  }

  function startColResize(e, col, th) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = th.offsetWidth;
    const onMove = (ev) => { const w = Math.max(60, startW + (startX - ev.clientX)); th.style.width = w + 'px'; };
    const onUp = async (ev) => {
      window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp);
      const w = th.offsetWidth;
      col.width = w;
      try { await api('columns/' + col.id, { method: 'PATCH', body: { width: w } }); } catch {}
    };
    window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
  }

  // ── Bulk bar ───────────────────────────────────────────────────────────
  let _bulkEl = null;
  function renderBulkBar() {
    removeBulkBar();
    _bulkEl = el('div', { class: 'bulk-bar' });
    _bulkEl.appendChild(el('span', { class: 'b-count' }, `${S.selection.size} נבחרו`));
    const dup = el('button', {}, 'שכפל');
    dup.addEventListener('click', async () => {
      for (const id of Array.from(S.selection)) { try { const it = await api('items/' + id + '/duplicate', { method: 'POST' }); S.board.items.push(it); } catch {} }
      S.selection.clear(); renderWorkspace();
    });
    const del = el('button', {}, 'מחק');
    del.addEventListener('click', async () => {
      const ids = Array.from(S.selection);
      // Soft-delete UX: hide immediately, allow undo
      const backup = ids.map(id => S.board.items.find(x => x.id === id)).filter(Boolean);
      S.board.items = S.board.items.filter(x => !S.selection.has(x.id));
      S.selection.clear(); renderWorkspace();
      let timer;
      const commit = () => Promise.all(ids.map(id => api('items/' + id, { method: 'DELETE' }).catch(()=>{})));
      timer = setTimeout(commit, 6000);
      toast(`${ids.length} משימות נמחקו`, { ttl: 6000, action: (() => { clearTimeout(timer); S.board.items.push(...backup); renderWorkspace(); }) });
    });
    const clr = el('button', {}, 'בטל בחירה');
    clr.addEventListener('click', () => { S.selection.clear(); renderWorkspace(); });
    _bulkEl.appendChild(dup); _bulkEl.appendChild(del); _bulkEl.appendChild(clr);
    document.body.appendChild(_bulkEl);
  }
  function removeBulkBar() { if (_bulkEl) { _bulkEl.remove(); _bulkEl = null; } }

  // ── Drawer ─────────────────────────────────────────────────────────────
  let _drawerEl = null, _drawerBackEl = null;
  async function openDrawer(itemId) {
    S.drawerItemId = itemId;
    if (!_drawerEl) {
      _drawerBackEl = el('div', { class: 'drawer-back' });
      _drawerBackEl.addEventListener('click', closeDrawer);
      document.body.appendChild(_drawerBackEl);
      _drawerEl = el('div', { class: 'drawer' });
      document.body.appendChild(_drawerEl);
    }
    _drawerBackEl.classList.add('open');
    _drawerEl.classList.add('open');
    await paintDrawer();
  }
  function closeDrawer() {
    if (_drawerBackEl) _drawerBackEl.classList.remove('open');
    if (_drawerEl) _drawerEl.classList.remove('open');
    S.drawerItemId = null;
  }

  async function paintDrawer() {
    const it = S.board?.items.find(x => x.id === S.drawerItemId);
    if (!it) return closeDrawer();
    _drawerEl.innerHTML = '';
    const head = el('div', { class: 'd-head', style: { position: 'relative' } });
    head.appendChild(el('button', { class: 'd-close', onclick: closeDrawer }, '×'));
    const titleInp = el('input', { class: 'd-title', value: it.name });
    titleInp.addEventListener('blur', async () => {
      if (titleInp.value.trim() && titleInp.value.trim() !== it.name) {
        try { const u = await api('items/' + it.id, { method: 'PATCH', body: { name: titleInp.value.trim() } }); Object.assign(it, u); renderWorkspace(); } catch (e) { toast(e.message); }
      }
    });
    head.appendChild(titleInp);
    _drawerEl.appendChild(head);

    const tabs = el('div', { class: 'd-tabs' });
    for (const [k, l] of [['updates','עדכונים'], ['fields','שדות'], ['files','קבצים'], ['activity','יומן']]) {
      const b = el('button', { class: k === S.drawerTab ? 'active' : '' }, l);
      b.addEventListener('click', () => { S.drawerTab = k; paintDrawer(); });
      tabs.appendChild(b);
    }
    _drawerEl.appendChild(tabs);

    const body = el('div', { class: 'd-body' });
    if (S.drawerTab === 'updates') await paintCommentsTab(body, it);
    else if (S.drawerTab === 'fields') paintFieldsTab(body, it);
    else if (S.drawerTab === 'files') paintFilesTab(body, it);
    else if (S.drawerTab === 'activity') await paintActivityTab(body, it);
    _drawerEl.appendChild(body);
  }

  function paintFieldsTab(body, it) {
    for (const col of (S.board.columns || []).slice().sort((a,b)=>a.position-b.position)) {
      const row = el('div', { class: 'field-row' });
      row.appendChild(el('div', { class: 'fr-label' }, col.title));
      const wrap = el('div');
      // Reuse the same cell renderer
      const td = renderCell(it, col);
      // Extract inner content for drawer
      while (td.firstChild) wrap.appendChild(td.firstChild);
      row.appendChild(wrap);
      body.appendChild(row);
    }
    // Deps
    const deps = it.dependencies || [];
    const depsRow = el('div', { class: 'field-row' });
    depsRow.appendChild(el('div', { class: 'fr-label' }, 'תלויות'));
    const dw = el('div');
    for (const did of deps) {
      const dep = S.board.items.find(x => x.id === did);
      const chip = el('span', { class: 'chip' }, dep ? dep.name : did);
      const x = el('span', { class: 'x' }, '×');
      x.addEventListener('click', async () => {
        const newDeps = deps.filter(d => d !== did);
        try { const u = await api('items/' + it.id, { method: 'PATCH', body: { dependencies: newDeps } }); Object.assign(it, u); paintDrawer(); } catch (e) { toast(e.message); }
      });
      chip.appendChild(x);
      dw.appendChild(chip);
    }
    const addBtn = el('button', { style: { border: '1px dashed var(--glass-border)', background: 'transparent', borderRadius: '999px', padding: '2px 10px', cursor: 'pointer', fontSize: '12px' } }, '+ תלות');
    addBtn.addEventListener('click', () => {
      popover(addBtn, (pop, close) => {
        for (const other of S.board.items) {
          if (other.id === it.id || deps.includes(other.id)) continue;
          const o = el('div', { class: 'opt' }, other.name);
          o.addEventListener('click', async () => {
            close();
            const newDeps = [...deps, other.id];
            try { const u = await api('items/' + it.id, { method: 'PATCH', body: { dependencies: newDeps } }); Object.assign(it, u); paintDrawer(); } catch (e) { toast(e.message); }
          });
          pop.appendChild(o);
        }
      });
    });
    dw.appendChild(addBtn);
    depsRow.appendChild(dw);
    body.appendChild(depsRow);
    // Subitems
    const subs = S.board.items.filter(x => x.parent_id === it.id);
    const subRow = el('div', { class: 'field-row' });
    subRow.appendChild(el('div', { class: 'fr-label' }, `תת-משימות (${subs.length})`));
    const sw = el('div');
    for (const s of subs) sw.appendChild(el('div', { style: { padding: '4px 0', cursor: 'pointer' }, onclick: () => openDrawer(s.id) }, '• ' + s.name));
    const subAdd = el('input', { placeholder: '+ הוסף תת-משימה, לחץ Enter' });
    subAdd.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter' && subAdd.value.trim()) {
        try {
          const ni = await api('boards/' + S.currentBoardId + '/items', { method: 'POST', body: { name: subAdd.value.trim(), group_id: it.group_id, parent_id: it.id, position: subs.length } });
          S.board.items.push(ni); subAdd.value = ''; paintDrawer(); renderWorkspace();
        } catch (err) { toast(err.message); }
      }
    });
    sw.appendChild(subAdd);
    subRow.appendChild(sw);
    body.appendChild(subRow);
  }

  async function paintCommentsTab(body, it) {
    body.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text-3)', marginBottom: '10px' } }, 'עדכונים ושיחות על המשימה'));
    let comments = [];
    try { comments = await api('items/' + it.id + '/comments'); } catch (e) { toast(e.message); }
    const list = el('div');
    for (const c of comments) {
      const row = el('div', { class: 'comment' });
      const av = el('div', { class: 'c-av' });
      if (c.avatar_url) av.appendChild(el('img', { src: c.avatar_url }));
      else av.textContent = initials(c.username || '?');
      row.appendChild(av);
      const bd = el('div', { class: 'c-body' });
      const hd = el('div', { class: 'c-head' });
      hd.appendChild(el('span', { class: 'c-name' }, c.username || ''));
      hd.appendChild(el('span', { class: 'c-time' }, fmtRel(c.created_at)));
      bd.appendChild(hd);
      bd.appendChild(el('div', { class: 'c-text' }, c.text));
      row.appendChild(bd);
      list.appendChild(row);
    }
    body.appendChild(list);
    const composer = el('div', { class: 'comment-composer', style: { marginTop: '14px' } });
    const ta = el('textarea', { placeholder: 'כתוב עדכון...' });
    composer.appendChild(ta);
    const sendBtn = el('button', {}, 'שלח');
    sendBtn.addEventListener('click', async () => {
      if (!ta.value.trim()) return;
      try {
        await api('items/' + it.id + '/comments', { method: 'POST', body: { text: ta.value.trim() } });
        ta.value = ''; paintDrawer();
      } catch (e) { toast(e.message); }
    });
    composer.appendChild(sendBtn);
    body.appendChild(composer);
  }

  function paintFilesTab(body, it) {
    body.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text-3)', marginBottom: '10px' } }, 'קבצים מצורפים'));
    const list = el('div');
    for (const f of (it.attachments || [])) {
      const r = el('div', { style: { padding: '8px 0', borderBottom: '1px solid rgba(10,10,10,.04)', display: 'flex', gap: '10px' } });
      r.appendChild(el('a', { href: f.url, target: '_blank', rel: 'noopener' }, f.name || 'קובץ'));
      const x = el('button', { style: { border: 0, background: 'transparent', color: 'var(--danger)', cursor: 'pointer' } }, 'הסר');
      x.addEventListener('click', async () => {
        const na = (it.attachments || []).filter(a => a !== f);
        try { const u = await api('items/' + it.id, { method: 'PATCH', body: { attachments: na } }); Object.assign(it, u); paintDrawer(); } catch (e) { toast(e.message); }
      });
      r.appendChild(x);
      list.appendChild(r);
    }
    body.appendChild(list);
    const urlInp = el('input', { placeholder: 'URL של קובץ (למשל Vercel Blob)' });
    const nameInp = el('input', { placeholder: 'שם להצגה' });
    urlInp.style.cssText = nameInp.style.cssText = 'width:100%; border:1px solid rgba(10,10,10,.1); border-radius:8px; padding:8px; margin:6px 0; font-family: inherit;';
    body.appendChild(urlInp); body.appendChild(nameInp);
    const btn = el('button', { style: { background: 'var(--c-violet)', color: 'white', border: 0, borderRadius: '8px', padding: '8px 14px', cursor: 'pointer', fontFamily: 'inherit' } }, 'הוסף');
    btn.addEventListener('click', async () => {
      if (!urlInp.value.trim()) return;
      const na = [...(it.attachments || []), { url: urlInp.value.trim(), name: nameInp.value.trim() || urlInp.value.trim() }];
      try { const u = await api('items/' + it.id, { method: 'PATCH', body: { attachments: na } }); Object.assign(it, u); paintDrawer(); } catch (e) { toast(e.message); }
    });
    body.appendChild(btn);
    body.appendChild(el('div', { style: { fontSize: '11px', color: 'var(--text-4)', marginTop: '10px' } }, 'העלאה ל-Vercel Blob מתבצעת מבחוץ ומודבקים ה-URLs כאן.'));
  }

  async function paintActivityTab(body, it) {
    body.appendChild(el('div', { style: { fontSize: '12px', color: 'var(--text-3)', marginBottom: '10px' } }, 'היסטוריית שינויים'));
    try {
      const acts = await api('boards/' + S.currentBoardId + '/activity');
      const filtered = acts.filter(a => a.item_id === it.id);
      for (const a of filtered) {
        const r = el('div', { class: 'activity-item' });
        r.appendChild(el('span', { class: 'a-time' }, fmtRel(a.created_at)));
        r.appendChild(el('span', { class: 'a-user' }, a.username || ''));
        const summary = a.action + (a.payload && a.payload.column ? ` — ${a.payload.column}: ${a.payload.from || '—'} → ${a.payload.to || '—'}` : '');
        r.appendChild(el('span', {}, summary));
        body.appendChild(r);
      }
      if (!filtered.length) body.appendChild(emptyState('אין פעילות עדיין', '', null));
    } catch (e) { toast(e.message); }
  }

  // ── Notifications popover ──────────────────────────────────────────────
  function showNotifications(anchor) {
    popover(anchor, async (pop, close) => {
      pop.style.width = '340px';
      pop.appendChild(el('div', { style: { padding: '8px 10px', fontWeight: 700, fontSize: '13px', color: 'var(--text-1)' } }, 'התראות'));
      if (!(S.notifications || []).length) {
        pop.appendChild(el('div', { class: 'opt clear' }, 'אין התראות'));
      } else {
        for (const n of S.notifications.slice(0, 20)) {
          const o = el('div', { class: 'opt' + (n.read ? '' : ''), style: { borderBottom: '1px solid rgba(10,10,10,.04)', flexDirection: 'column', alignItems: 'flex-start' } });
          o.appendChild(el('div', { style: { fontSize: '13px', fontWeight: n.read ? 400 : 600 } }, n.text));
          o.appendChild(el('div', { style: { fontSize: '11px', color: 'var(--text-4)' } }, fmtRel(n.created_at)));
          if (n.link_item_id) o.addEventListener('click', () => { close(); openDrawer(n.link_item_id); });
          pop.appendChild(o);
        }
        const clr = el('div', { class: 'opt clear' }, 'סמן הכל כנקרא');
        clr.addEventListener('click', async () => {
          close();
          try { await api('notifications/read', { method: 'POST', body: {} }); S.notifications = S.notifications.map(n => ({ ...n, read: true })); updateBellBadge(); } catch (e) { toast(e.message); }
        });
        pop.appendChild(clr);
      }
    });
  }

  // ── Kanban view ────────────────────────────────────────────────────────
  function renderKanbanView() {
    const wrap = el('div', { class: 'kanban' });
    const stCol = statusCol();
    if (!stCol) { wrap.appendChild(emptyState('אין עמודת סטטוס', 'הוסף עמודת סטטוס כדי לראות תצוגת קנבן', null)); return wrap; }
    const labels = stCol.config?.labels || [];
    const items = filteredItems();
    for (const lbl of labels) {
      const col = el('div', { class: 'kanban-col' });
      const head = el('div', { class: 'kc-head' });
      head.appendChild(el('div', { style: { width: '6px', height: '18px', background: lbl.color, borderRadius: '3px' } }));
      head.appendChild(el('div', { class: 'kc-title' }, lbl.name));
      const cnt = items.filter(it => (it.values||{})[stCol.id] === lbl.name);
      head.appendChild(el('div', { class: 'kc-count' }, String(cnt.length)));
      col.appendChild(head);
      const body = el('div', { class: 'kc-body' });
      for (const it of cnt) body.appendChild(renderKanbanCard(it));
      body.addEventListener('dragover', (e) => e.preventDefault());
      body.addEventListener('drop', async (e) => {
        e.preventDefault();
        const d = e.dataTransfer.getData('text/plain');
        if (!d.startsWith('item:')) return;
        const it = S.board.items.find(x => x.id === d.slice(5));
        if (!it) return;
        try { const u = await api('items/' + it.id, { method: 'PATCH', body: { values: { [stCol.id]: lbl.name } } }); Object.assign(it, u); renderWorkspace(); } catch (err) { toast(err.message); }
      });
      col.appendChild(body);
      wrap.appendChild(col);
    }
    return wrap;
  }
  function renderKanbanCard(it) {
    const card = el('div', { class: 'kanban-card', draggable: 'true' });
    card.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', 'item:' + it.id));
    card.addEventListener('click', () => openDrawer(it.id));
    card.appendChild(el('div', { class: 'kc-name' }, it.name));
    const meta = el('div', { class: 'kc-meta' });
    for (const c of personCols()) {
      const val = String((it.values||{})[c.id] || '');
      if (!val) continue;
      for (const n of val.split(',').map(s => s.trim()).filter(Boolean)) {
        const av = el('div', { class: 'p-av', title: n });
        const u = S.users.find(x => x.username === n);
        if (u?.avatar_url) av.appendChild(el('img', { src: u.avatar_url }));
        else av.textContent = initials(n);
        meta.appendChild(av);
      }
    }
    const dc = dateCol();
    if (dc) {
      const v = (it.values||{})[dc.id];
      if (v) meta.appendChild(el('span', { class: 'date-cell' + (v < today() ? ' overdue' : '') }, fmtDate(v)));
    }
    card.appendChild(meta);
    return card;
  }

  // ── Calendar view ──────────────────────────────────────────────────────
  let _calCursor = new Date();
  function renderCalendarView() {
    const dc = dateCol();
    const wrap = el('div', { class: 'cal-wrap' });
    if (!dc) { wrap.appendChild(emptyState('אין עמודת תאריך', 'הוסף עמודת תאריך כדי לראות לוח שנה', null)); return wrap; }
    const head = el('div', { class: 'cal-head' });
    const prev = el('button', {}, '›');
    prev.addEventListener('click', () => { _calCursor = new Date(_calCursor.getFullYear(), _calCursor.getMonth() - 1, 1); renderWorkspace(); });
    const next = el('button', {}, '‹');
    next.addEventListener('click', () => { _calCursor = new Date(_calCursor.getFullYear(), _calCursor.getMonth() + 1, 1); renderWorkspace(); });
    const title = el('h3', {}, _calCursor.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' }));
    head.appendChild(prev); head.appendChild(title); head.appendChild(next);
    wrap.appendChild(head);
    const grid = el('div', { class: 'cal-grid' });
    for (const l of ['א','ב','ג','ד','ה','ו','ש']) grid.appendChild(el('div', { class: 'cal-day-label' }, l));
    const first = new Date(_calCursor.getFullYear(), _calCursor.getMonth(), 1);
    const startDow = first.getDay();
    const items = filteredItems().filter(it => (it.values||{})[dc.id]);
    const byDate = new Map();
    for (const it of items) {
      const d = (it.values||{})[dc.id];
      if (!byDate.has(d)) byDate.set(d, []); byDate.get(d).push(it);
    }
    const daysInMonth = new Date(_calCursor.getFullYear(), _calCursor.getMonth() + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < startDow; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);
    const todayStr = today();
    for (const cell of cells) {
      if (cell == null) { grid.appendChild(el('div', { class: 'cal-day other-month' })); continue; }
      const dateStr = `${_calCursor.getFullYear()}-${String(_calCursor.getMonth()+1).padStart(2,'0')}-${String(cell).padStart(2,'0')}`;
      const day = el('div', { class: 'cal-day' + (dateStr === todayStr ? ' today' : '') });
      day.appendChild(el('div', { class: 'cal-num' }, String(cell)));
      for (const it of (byDate.get(dateStr) || [])) {
        const t = el('div', { class: 'cal-task', title: it.name }, it.name);
        t.addEventListener('click', () => openDrawer(it.id));
        day.appendChild(t);
      }
      day.addEventListener('dragover', (e) => e.preventDefault());
      day.addEventListener('drop', async (e) => {
        const d = e.dataTransfer.getData('text/plain');
        if (!d.startsWith('item:')) return;
        const it = S.board.items.find(x => x.id === d.slice(5)); if (!it) return;
        try { const u = await api('items/' + it.id, { method: 'PATCH', body: { values: { [dc.id]: dateStr } } }); Object.assign(it, u); renderWorkspace(); } catch (err) { toast(err.message); }
      });
      grid.appendChild(day);
    }
    wrap.appendChild(grid);
    return wrap;
  }

  // ── Gantt view ─────────────────────────────────────────────────────────
  function renderGanttView() {
    const dc = dateCol();
    const wrap = el('div', { class: 'gantt-wrap' });
    if (!dc) { wrap.appendChild(emptyState('אין עמודת תאריך', 'הוסף עמודת תאריך כדי לראות ציר זמן', null)); return wrap; }
    const items = filteredItems().filter(it => (it.values||{})[dc.id]);
    if (!items.length) { wrap.appendChild(emptyState('אין משימות עם תאריך', '', null)); return wrap; }
    const dates = items.map(it => new Date((it.values||{})[dc.id]));
    const min = new Date(Math.min.apply(null, dates)); min.setDate(1);
    const max = new Date(Math.max.apply(null, dates)); max.setDate(max.getDate() + 14);
    const total = Math.ceil((+max - +min) / (1000*60*60*24));
    const scale = el('div', { class: 'gantt-timeline', style: { gridAutoColumns: '40px', width: 200 + total * 40 + 'px' } });
    scale.appendChild(el('div', { style: { width: '200px' } }, ''));
    for (let d = 0; d < total; d++) {
      const date = new Date(min); date.setDate(min.getDate() + d);
      scale.appendChild(el('div', {}, date.getDate() + '/' + (date.getMonth()+1)));
    }
    wrap.appendChild(scale);
    for (const it of items) {
      const iso = (it.values||{})[dc.id];
      const start = new Date(iso);
      const dayIdx = Math.floor((+start - +min) / (1000*60*60*24));
      const row = el('div', { class: 'gantt-row', style: { width: 200 + total * 40 + 'px' } });
      row.appendChild(el('div', { class: 'g-label' }, it.name));
      const track = el('div', { class: 'g-track', style: { position: 'relative', width: (total * 40) + 'px' } });
      const bar = el('div', { class: 'g-bar', style: { right: (dayIdx * 40) + 'px', width: '80px' }, title: it.name });
      bar.addEventListener('click', () => openDrawer(it.id));
      track.appendChild(bar);
      row.appendChild(track);
      wrap.appendChild(row);
    }
    return wrap;
  }

  // ── My Work ────────────────────────────────────────────────────────────
  async function renderMyWorkView() {
    const wrap = el('div');
    wrap.appendChild(el('div', { style: { fontSize: '18px', fontWeight: 700, marginBottom: '12px' } }, 'העבודה שלי'));
    let mine = [];
    try { mine = await api('my-tasks'); } catch (e) { toast(e.message); }
    if (!mine.length) { wrap.appendChild(emptyState('אין לך משימות פתוחות', 'משימות שיוקצו לך יופיעו כאן', null)); return wrap; }
    for (const it of mine) {
      const r = el('div', { class: 'kanban-card', style: { marginTop: '6px' } }, it.name);
      r.addEventListener('click', async () => {
        await loadBoard(it.board_id); S.view = 'table'; renderWorkspace(); refreshSidebar();
        setTimeout(() => openDrawer(it.id), 200);
      });
      wrap.appendChild(r);
    }
    return wrap;
  }

  // ── Dashboard view ─────────────────────────────────────────────────────
  function renderDashboardView() {
    const wrap = el('div');
    const items = S.board?.items || [];
    const stCol = statusCol();
    const dc = dateCol();
    const openCnt = stCol ? items.filter(it => (it.values||{})[stCol.id] !== 'בוצע').length : items.length;
    const doneCnt = stCol ? items.filter(it => (it.values||{})[stCol.id] === 'בוצע').length : 0;
    const overdue = dc ? items.filter(it => {
      const d = (it.values||{})[dc.id];
      return d && d < today() && (stCol ? (it.values||{})[stCol.id] !== 'בוצע' : true);
    }).length : 0;
    const total = items.length;
    const grid = el('div', { class: 'metric-grid' });
    for (const [label, num] of [
      ['פתוחות', openCnt], ['הושלמו', doneCnt], ['באיחור', overdue], ['סה"כ', total],
    ]) grid.appendChild(el('div', { class: 'metric-card' },
      el('div', { class: 'mc-label' }, label),
      el('div', { class: 'mc-num' }, String(num))));
    wrap.appendChild(grid);
    const chartGrid = el('div', { class: 'chart-grid' });
    const c1 = el('div', { class: 'chart-card' }); c1.appendChild(el('h4', {}, 'לפי סטטוס')); const cv1 = el('canvas', { id: 'tc-status' }); c1.appendChild(cv1); chartGrid.appendChild(c1);
    const c2 = el('div', { class: 'chart-card' }); c2.appendChild(el('h4', {}, 'לפי אחראי')); const cv2 = el('canvas', { id: 'tc-person' }); c2.appendChild(cv2); chartGrid.appendChild(c2);
    const c3 = el('div', { class: 'chart-card' }); c3.appendChild(el('h4', {}, 'לפי עדיפות')); const cv3 = el('canvas', { id: 'tc-priority' }); c3.appendChild(cv3); chartGrid.appendChild(c3);
    const c4 = el('div', { class: 'chart-card' }); c4.appendChild(el('h4', {}, 'עומס עבודה')); const cv4 = el('canvas', { id: 'tc-workload' }); c4.appendChild(cv4); chartGrid.appendChild(c4);
    wrap.appendChild(chartGrid);
    setTimeout(() => drawDashboardCharts(items), 0);
    return wrap;
  }
  function destroyCharts() {
    for (const k of Object.keys(S.charts || {})) { try { S.charts[k].destroy(); } catch {} delete S.charts[k]; }
  }
  function drawDashboardCharts(items) {
    if (!window.Chart) return;
    destroyCharts();
    const stCol = statusCol();
    const prCol = (S.board?.columns || []).find(c => c.column_type === 'priority');
    if (stCol) {
      const labels = (stCol.config?.labels || []).map(l => l.name);
      const colors = (stCol.config?.labels || []).map(l => l.color);
      const data = labels.map(n => items.filter(it => (it.values||{})[stCol.id] === n).length);
      S.charts.status = new Chart($('#tc-status'), { type: 'doughnut',
        data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 0 }] },
        options: { plugins: { legend: { position: 'bottom' } }, maintainAspectRatio: false } });
    }
    const personCounts = new Map();
    for (const c of personCols()) for (const it of items) {
      const v = (it.values||{})[c.id]; if (!v) continue;
      for (const n of String(v).split(',').map(s => s.trim()).filter(Boolean)) personCounts.set(n, (personCounts.get(n)||0)+1);
    }
    const pl = Array.from(personCounts.keys()), pd = pl.map(k => personCounts.get(k));
    S.charts.person = new Chart($('#tc-person'), { type: 'bar',
      data: { labels: pl, datasets: [{ data: pd, backgroundColor: '#8c7ab8' }] },
      options: { plugins: { legend: { display: false } }, maintainAspectRatio: false } });
    if (prCol) {
      const labels = (prCol.config?.labels || []).map(l => l.name);
      const colors = (prCol.config?.labels || []).map(l => l.color);
      const data = labels.map(n => items.filter(it => (it.values||{})[prCol.id] === n).length);
      S.charts.priority = new Chart($('#tc-priority'), { type: 'bar',
        data: { labels, datasets: [{ data, backgroundColor: colors }] },
        options: { plugins: { legend: { display: false } }, maintainAspectRatio: false } });
    }
    S.charts.workload = new Chart($('#tc-workload'), { type: 'bar',
      data: { labels: pl, datasets: [{ data: pd, backgroundColor: '#4ea29c' }] },
      options: { indexAxis: 'y', plugins: { legend: { display: false } }, maintainAspectRatio: false } });
  }

  // ── Automations panel ─────────────────────────────────────────────────
  async function openAutomationsPanel() {
    const stCol = statusCol();
    if (!stCol) { toast('נדרשת עמודת סטטוס להגדרת אוטומציה'); return; }
    let rules = []; try { rules = await api('boards/' + S.currentBoardId + '/automations'); } catch (e) { toast(e.message); return; }
    const wrap = el('div');
    for (const r of rules) {
      const row = el('div', { style: { padding: '8px 0', borderBottom: '1px solid rgba(10,10,10,.05)' } });
      row.appendChild(el('div', { style: { fontSize: '13px' } }, `כאשר סטטוס משתנה ל-"${r.trigger.to_label}" → ${r.action.type}`));
      wrap.appendChild(row);
    }
    wrap.appendChild(el('div', { style: { fontWeight: 700, marginTop: '14px' } }, 'הוסף אוטומציה'));
    const labelSel = el('select', {});
    for (const l of (stCol.config?.labels || [])) labelSel.appendChild(el('option', { value: l.name }, l.name));
    const actionSel = el('select', {});
    for (const [k, v] of [['notify_person', 'שלח התראה לאחראי'], ['move_to_group', 'העבר לקבוצה'], ['set_value', 'קבע ערך']]) actionSel.appendChild(el('option', { value: k }, v));
    const grpSel = el('select', {});
    for (const g of (S.board.groups || [])) grpSel.appendChild(el('option', { value: g.id }, g.title));
    const form = el('div');
    form.appendChild(el('label', {}, 'כאשר סטטוס =')); form.appendChild(labelSel);
    form.appendChild(el('label', {}, 'עשה')); form.appendChild(actionSel);
    form.appendChild(el('label', {}, 'קבוצה (אם רלוונטי)')); form.appendChild(grpSel);
    wrap.appendChild(form);
    const r = await modal({ title: 'אוטומציות', body: wrap, actions: [{ label: 'סגור', value: false }, { label: 'הוסף', primary: true, value: true }] });
    if (!r) return;
    try {
      await api('boards/' + S.currentBoardId + '/automations', { method: 'POST', body: {
        trigger: { type: 'status_change', column_id: stCol.id, to_label: labelSel.value },
        action: { type: actionSel.value, group_id: grpSel.value },
        enabled: true,
      }});
      toast('אוטומציה נוספה');
    } catch (e) { toast(e.message); }
  }

  async function openActivityPanel() {
    try {
      const acts = await api('boards/' + S.currentBoardId + '/activity');
      const wrap = el('div');
      for (const a of acts.slice(0, 100)) {
        const r = el('div', { class: 'activity-item' });
        r.appendChild(el('span', { class: 'a-time' }, fmtRel(a.created_at)));
        r.appendChild(el('span', { class: 'a-user' }, a.username || ''));
        const payload = a.payload || {};
        const summary = a.action + (payload.column ? ` — ${payload.column}: ${payload.from || '—'} → ${payload.to || '—'}` : (payload.name ? ` — ${payload.name}` : ''));
        r.appendChild(el('span', {}, summary));
        wrap.appendChild(r);
      }
      if (!acts.length) wrap.appendChild(el('p', {}, 'אין פעילות עדיין'));
      await modal({ title: 'יומן פעילות', body: wrap, actions: [{ label: 'סגור', primary: true, value: true }] });
    } catch (e) { toast(e.message); }
  }

  // ── Empty state helper ─────────────────────────────────────────────────
  function emptyState(title, sub, actionLabel, actionFn) {
    const w = el('div', { class: 'empty-state' });
    w.appendChild(el('h3', {}, title));
    if (sub) w.appendChild(el('p', {}, sub));
    if (actionLabel && actionFn) {
      const b = el('button', {}, actionLabel);
      b.addEventListener('click', actionFn);
      w.appendChild(b);
    }
    return w;
  }

  // ── Local CSV export (used when running in local mode) ────────────────
  function localCsvExport() {
    const b = S.board; if (!b) return;
    const cols = (b.columns || []).slice().sort((a,b)=>a.position-b.position);
    const groupsById = Object.fromEntries((b.groups || []).map(g => [g.id, g]));
    const header = ['קבוצה', 'משימה', ...cols.map(c => c.title)];
    const rows = [header];
    for (const it of (b.items || []).slice().sort((a,b)=>a.position-b.position)) {
      const gr = groupsById[it.group_id]?.title || '';
      const line = [gr, it.name];
      for (const c of cols) {
        const v = (it.values || {})[c.id];
        line.push(v && typeof v === 'object' ? JSON.stringify(v) : (v == null ? '' : String(v)));
      }
      rows.push(line);
    }
    const csv = '﻿' + rows.map(r => r.map(cell => {
      const s = String(cell);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `board-${b.name || 'export'}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── Polling ────────────────────────────────────────────────────────────
  function startPolling() {
    if (S.local) return;
    if (S.poll) clearInterval(S.poll);
    api('presence', { method: 'POST', body: { board_id: S.currentBoardId || null } }).catch(()=>{});
    S.poll = setInterval(async () => {
      if (S.local) return;
      try {
        await api('presence', { method: 'POST', body: { board_id: S.currentBoardId || null } });
        S.presence = await api('presence');
        S.notifications = await api('notifications');
        updateBellBadge(); refreshPresence();
        if (S.currentBoardId) {
          const fresh = await api('boards/' + S.currentBoardId);
          const oldStr = JSON.stringify((S.board?.items || []).map(x => [x.id, x.updated_at, x.position, x.group_id]));
          const newStr = JSON.stringify((fresh.items || []).map(x => [x.id, x.updated_at, x.position, x.group_id]));
          if (oldStr !== newStr) { S.board = fresh; renderWorkspace(); }
        }
      } catch { /* silent */ }
    }, 15000);
  }

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (!S.root || !document.querySelector('#page-tasks.active')) return;
    if (e.key === 'Escape') closeDrawer();
    if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
      e.preventDefault();
      const inp = $('.tasks-search input'); if (inp) inp.focus();
    }
  });

})();
