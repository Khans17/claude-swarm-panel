'use strict';
// Claude Code oturum kayıtlarını (~/.claude/projects/*/*.jsonl) canlı okuyup
// sağ kenar paneline ve orta alandaki "Claude Merkez" ekranına gönderir.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(os.homedir(), '.claude', 'projects');
const TAIL_BYTES = 6 * 1024 * 1024;   // ilk açılışta dosyanın sonundan okunan kısım
const RECENT_MS = 12 * 3600 * 1000;   // oturum listesinde gösterilecek en eski etkinlik
const STALE_MS = 5 * 60 * 1000;       // bu kadar sessiz kalan "çalışıyor" oturum boşta sayılır

const CATS = {
  Read: 'Oku', NotebookRead: 'Oku',
  Grep: 'Ara', Glob: 'Ara', ToolSearch: 'Ara', LSP: 'Ara',
  Edit: 'Düzenle', Write: 'Düzenle', MultiEdit: 'Düzenle', NotebookEdit: 'Düzenle',
  Bash: 'Komut', PowerShell: 'Komut', Monitor: 'Komut',
  WebFetch: 'Web', WebSearch: 'Web',
  Agent: 'Ajan', Task: 'Ajan', SendMessage: 'Ajan', TaskStop: 'Ajan',
};

function category(name) {
  if (CATS[name]) return CATS[name];
  if (name.startsWith('mcp__claude-in-chrome')) return 'Web';
  return 'Diğer';
}

function cut(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

const base = p => path.basename(String(p || ''));

// Araç çağrısını kod bilmeyen birinin okuyacağı simge + fiil + konuya çevirir.
function human(name, i) {
  i = i || {};
  const file = base(i.file_path || i.notebook_path);
  switch (name) {
    case 'Read': case 'NotebookRead': return { icon: '📖', verb: 'Okudu', d: file };
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return { icon: '✏️', verb: 'Düzenledi', d: file };
    case 'Write': return { icon: '📝', verb: 'Yazdı', d: file };
    case 'Grep': case 'Glob': return { icon: '🔎', verb: 'Aradı', d: i.pattern || '' };
    case 'ToolSearch': return { icon: '🧰', verb: 'Araç hazırladı', d: '' };
    case 'Bash': case 'PowerShell': return { icon: '⚙️', verb: i.description ? '' : 'Komut çalıştırdı', d: i.description || '' };
    case 'Monitor': return { icon: '👀', verb: 'İzliyor', d: i.description || '' };
    case 'WebSearch': return { icon: '🌐', verb: "Web'de aradı", d: i.query || '' };
    case 'WebFetch': { let h = i.url || ''; try { h = new URL(h).hostname; } catch {} return { icon: '🌐', verb: 'Sayfa okudu', d: h }; }
    case 'Agent': case 'Task': return { icon: '🤖', verb: 'Yardımcı ajan', d: i.description || '' };
    case 'SendMessage': return { icon: '🤖', verb: 'Ajana yazdı', d: '' };
    case 'AskUserQuestion': return { icon: '❓', verb: 'Sana soru sordu', d: '' };
    case 'Skill': return { icon: '🧩', verb: 'Beceri kullandı', d: i.skill || '' };
    case 'Artifact': return { icon: '🖼️', verb: 'Sayfa yayımladı', d: '' };
  }
  if (name.startsWith('mcp__claude-in-chrome')) return { icon: '🌐', verb: 'Tarayıcıda çalıştı', d: '' };
  if (name.startsWith('mcp__')) return { icon: '🔌', verb: 'Eklenti aracı', d: name.split('__').pop() };
  return { icon: '•', verb: name, d: '' };
}

// Kullanıcının yazdığı istem mi (sistem eki, görev bildirimi vb. değil)?
function humanText(o, text) {
  if (o.origin && o.origin.kind && o.origin.kind !== 'human') return false;
  return !!text && !/^\s*</.test(text);
}

// İlk mesaj satırını sade bir adım cümlesine çevirir.
function stepText(text) {
  const line = text.split('\n').map(l => l.trim()).find(l => l && !/^(```|---|\|)/.test(l)) || '';
  return cut(line.replace(/^#+\s*/, '').replace(/\*\*|`/g, ''), 160);
}

// Büyüyen bir JSONL dosyasının yeni satırlarını okur; UTF-8 karakteri bölünmesin diye
// yarım kalan satırı Buffer olarak saklar.
class Tail {
  constructor(file, onRecord) {
    this.file = file; this.onRecord = onRecord;
    this.pos = -1; this.rest = null; this.skipFirst = false;
  }
  poll() {
    let st;
    try { st = fs.statSync(this.file); } catch { return false; }
    if (this.pos < 0) { this.pos = Math.max(0, st.size - TAIL_BYTES); this.skipFirst = this.pos > 0; }
    if (st.size < this.pos) { this.pos = 0; this.rest = null; }
    if (st.size === this.pos) return false;
    const buf = Buffer.alloc(st.size - this.pos);
    const fd = fs.openSync(this.file, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, this.pos); } finally { fs.closeSync(fd); }
    this.pos = st.size;
    const data = this.rest ? Buffer.concat([this.rest, buf]) : buf;
    const last = data.lastIndexOf(10);
    if (last < 0) { this.rest = data; return false; }
    this.rest = data.subarray(last + 1);
    const lines = data.subarray(0, last).toString('utf8').split('\n');
    if (this.skipFirst) { lines.shift(); this.skipFirst = false; }
    for (const l of lines) {
      if (!l.trim()) continue;
      let o;
      try { o = JSON.parse(l); } catch { continue; }
      this.onRecord(o);
    }
    return true;
  }
}

class Session {
  constructor(file) {
    this.file = file;
    this.id = path.basename(file, '.jsonl');
    this.dir = path.join(path.dirname(file), this.id, 'subagents');
    this.title = ''; this.cwd = '';
    this.idle = true; this.lastAt = 0;
    this.pending = new Map();
    this.prompt = null; this.steps = []; this.feed = []; this.events = [];
    this.counts = {}; this.total = 0; this.files = new Map();
    this.agents = new Map(); this.agentTails = new Map();
    this.tail = new Tail(file, o => this.onMain(o));
  }

  poll() {
    let changed = this.tail.poll();
    if (this.pollAgents()) changed = true;
    return changed;
  }

  onMain(o) {
    if (o.type === 'ai-title') { this.title = o.aiTitle || this.title; return; }
    if (o.cwd) this.cwd = o.cwd;
    if (o.isSidechain) return;
    const at = o.timestamp ? Date.parse(o.timestamp) : Date.now();
    if (o.type === 'system' && o.subtype === 'stop_hook_summary') { this.idle = true; this.lastAt = at; return; }
    if (o.type === 'user' && !o.isMeta) {
      const c = o.message && o.message.content;
      if (typeof c === 'string') { if (humanText(o, c)) this.newPrompt(c, at); return; }
      if (!Array.isArray(c)) return;
      for (const b of c) {
        if (b.type === 'tool_result') { this.pending.delete(b.tool_use_id); this.idle = false; this.lastAt = at; }
        else if (b.type === 'text' && humanText(o, b.text)) this.newPrompt(b.text, at);
      }
      return;
    }
    if (o.type === 'assistant') {
      const m = o.message || {};
      for (const b of m.content || []) {
        if (b.type === 'text' && b.text && b.text.trim()) this.addStep(b.text, at);
        if (b.type === 'tool_use') this.toolUse('lead', b, at);
      }
      this.idle = m.stop_reason === 'end_turn' && this.pending.size === 0;
      this.lastAt = at;
    }
  }

  newPrompt(text, at) {
    // İş sürerken araya yazılan mesaj görevi sıfırlamaz, adım olarak eklenir.
    if (this.prompt && !this.idle && at - this.lastAt < 5 * 60 * 1000) {
      this.pushStep('💬 ' + cut(text, 140), at);
      this.lastAt = at;
      return;
    }
    this.prompt = { text: cut(text, 220), at };
    this.steps = []; this.pending.clear(); this.files.clear();
    this.idle = false; this.lastAt = at;
  }

  addStep(text, at) {
    const t = stepText(text);
    if (t) this.pushStep(t, at);
  }

  pushStep(text, at) {
    this.steps.push({ text, at, subs: [] });
    if (this.steps.length > 60) this.steps.shift();
  }

  // Açıklama metni her zaman kayda düşmüyor; yapılan işler adımın alt satırları olur,
  // liste böylece takılmadan ilerler.
  addSub(h, at) {
    const sub = [h.icon, h.verb, h.d].filter(Boolean).join(' ');
    if (!h.d && !h.verb) return;
    if (!this.steps.length) this.pushStep('Çalışıyor…', at);
    const subs = this.steps[this.steps.length - 1].subs;
    if (subs.length && subs[subs.length - 1].t === sub) { subs[subs.length - 1].n++; return; }
    subs.push({ t: cut(sub, 90), n: 1 });
    if (subs.length > 12) subs.shift();
  }

  toolUse(who, b, at) {
    const cat = category(b.name);
    const i = b.input || {};
    const h = human(b.name, i);
    h.d = cut(h.d, 90);
    if (who === 'lead') {
      this.pending.set(b.id, { name: b.name, cat, at, h });
      this.idle = false; this.lastAt = at;
      this.addSub(h, at);
    }
    this.counts[cat] = (this.counts[cat] || 0) + 1;
    this.total++;
    if (cat === 'Düzenle' && (i.file_path || i.notebook_path)) {
      const f = i.file_path || i.notebook_path;
      this.files.set(f, (this.files.get(f) || 0) + 1);
    }
    const ev = { who, cat, name: b.name, icon: h.icon, verb: h.verb, d: h.d, at };
    this.feed.push(ev);
    if (this.feed.length > 80) this.feed.shift();
    this.events.push(ev);
  }

  pollAgents() {
    let names;
    try { names = fs.readdirSync(this.dir); } catch { return false; }
    let changed = false;
    for (const n of names) {
      if (!n.startsWith('agent-') || !n.endsWith('.meta.json')) continue;
      const id = n.slice(6, -10);
      let a = this.agents.get(id);
      if (a && a.finished) continue;
      let meta;
      try { meta = JSON.parse(fs.readFileSync(path.join(this.dir, n), 'utf8')); } catch { continue; }
      if (!a) {
        a = { id, type: meta.agentType || 'ajan', desc: cut(meta.description, 60), finished: false, last: '', lastAt: 0, n: 0 };
        this.agents.set(id, a);
        this.agentTails.set(id, new Tail(path.join(this.dir, `agent-${id}.jsonl`), o => this.onAgent(a, o)));
        changed = true;
      }
      if (!!meta.finished !== a.finished) { a.finished = !!meta.finished; changed = true; }
    }
    for (const t of this.agentTails.values()) if (t.poll()) changed = true;
    return changed;
  }

  onAgent(a, o) {
    if (o.type !== 'assistant') return;
    const at = o.timestamp ? Date.parse(o.timestamp) : Date.now();
    for (const b of (o.message && o.message.content) || []) {
      if (b.type !== 'tool_use') continue;
      const h = human(b.name, b.input);
      a.n++; a.lastAt = at;
      a.last = cut([h.verb, h.d].filter(Boolean).join(' '), 40);
      this.toolUse(a.id, b, at);
    }
  }

  status(now) {
    for (const p of this.pending.values()) if (p.name === 'AskUserQuestion') return 'ask';
    if (this.idle) return 'idle';
    if (now - this.lastAt > STALE_MS && this.pending.size === 0) return 'idle';
    return 'busy';
  }

  // Art arda aynı işler tek satır olur ("×3"); en yenisi başta.
  groupedFeed(limit) {
    const out = [];
    for (let k = this.feed.length - 1; k >= 0 && out.length < limit; k--) {
      const e = this.feed[k], prev = out[out.length - 1];
      if (prev && prev.who === e.who && prev.icon === e.icon && prev.verb === e.verb && prev.d === e.d) { prev.n++; continue; }
      out.push({ ...e, n: 1 });
    }
    return out;
  }

  snapshot(now) {
    const leadTools = {};
    let action = null;
    for (const p of this.pending.values()) {
      leadTools[p.cat] = p.name;
      if (!action || p.at >= action.at) action = { at: p.at, icon: p.h.icon, text: [p.h.verb, p.h.d].filter(Boolean).join(' ') };
    }
    const agents = [...this.agents.values()]
      .sort((x, y) => (x.finished - y.finished) || (y.lastAt - x.lastAt))
      .slice(0, 12)
      .map(a => ({ id: a.id, type: a.type, desc: a.desc, finished: a.finished, last: a.last, n: a.n,
        busy: !a.finished && now - a.lastAt < 90 * 1000 }));
    const files = [...this.files.entries()].map(([f, n]) => ({ name: base(f), n })).slice(-12);
    return {
      id: this.id, title: this.title, cwd: this.cwd, status: this.status(now),
      prompt: this.prompt, steps: this.steps.slice(-30), feed: this.groupedFeed(14), action,
      counts: this.counts, total: this.total, files, fileCount: this.files.size,
      agentCount: this.agents.size, agents, leadTools,
    };
  }
}

// Oturum listesi etiketleri için dosyanın sonundan başlık ve klasörü okur.
function peekLabel(file) {
  try {
    const st = fs.statSync(file);
    const len = Math.min(st.size, 512 * 1024);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, len, st.size - len); } finally { fs.closeSync(fd); }
    const text = buf.toString('utf8');
    const titles = [...text.matchAll(/"aiTitle":"((?:[^"\\]|\\.)*)"/g)];
    const cwds = [...text.matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)];
    const un = s => { try { return JSON.parse(`"${s}"`); } catch { return s; } };
    const title = titles.length ? un(titles[titles.length - 1][1]) : '';
    const cwd = cwds.length ? un(cwds[cwds.length - 1][1]) : '';
    // Programların arka planda başlattığı oturumlar (eklenti taramaları vb.) "sdk" girişlidir.
    const sdk = /"entrypoint":"sdk/.test(text);
    return { title, folder: cwd ? path.basename(cwd) : '', sdk };
  } catch { return { title: '', folder: '', sdk: false }; }
}

const WATCHED = 6;   // sağ paneldeki oturum kartı sayısı (hepsi canlı okunur)

// Oturumları bulur, okur; orta ekrana seçili oturumun ayrıntısını,
// sağ panele tüm oturumların özetini ve proje listesini yollar.
class Hub {
  constructor(ctx) {
    this.ctx = ctx;
    this.targets = new Set();
    this.sessions = new Map(); this.list = []; this.labels = new Map(); this.projects = [];
    this.choice = ctx.globalState.get('swarm.choice', 'auto');
    this.current = null; this.lastScan = 0; this.lastPush = 0;
  }

  html(webview, script) {
    const media = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    webview.options = { enableScripts: true, localResourceRoots: [media] };
    const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const js = webview.asWebviewUri(vscode.Uri.joinPath(media, script));
    const css = webview.asWebviewUri(vscode.Uri.joinPath(media, 'panel.css'));
    return `<!doctype html><html lang="tr"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${css}"></head>
<body><div id="app"></div><script nonce="${nonce}" src="${js}"></script></body></html>`;
  }

  attach(webview, script, isVisible, onDispose, actions) {
    webview.html = this.html(webview, script);
    const target = { webview, isVisible };
    this.targets.add(target);
    webview.onDidReceiveMessage(m => {
      if (m.type === 'select') { this.choice = m.id; this.ctx.globalState.update('swarm.choice', m.id); this.pick(Date.now()); this.push(true); }
      if (m.type === 'ready') this.push(true);
      if (actions && actions[m.type]) actions[m.type](m);
    });
    onDispose(() => this.targets.delete(target));
  }

  scan(now) {
    const found = [];
    let dirs = [];
    try { dirs = fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()); } catch { return; }
    for (const d of dirs) {
      const dir = path.join(ROOT, d.name);
      let files;
      try { files = fs.readdirSync(dir); } catch { continue; }
      for (const f of files) {
        if (!f.endsWith('.jsonl')) continue;
        const file = path.join(dir, f);
        try { const st = fs.statSync(file); if (now - st.mtimeMs < RECENT_MS) found.push({ file, id: f.slice(0, -6), mtime: st.mtimeMs }); } catch {}
      }
    }
    found.sort((a, b) => b.mtime - a.mtime);
    for (const s of found.slice(0, 24)) {
      const old = this.labels.get(s.id);
      if (!old || (s.mtime - old.mtime > 30000)) this.labels.set(s.id, { ...peekLabel(s.file), mtime: s.mtime });
    }
    this.list = found.slice(0, 24).filter(s => !this.labels.get(s.id).sdk).slice(0, 12);
    // İzlenmeyen eski oturumları bellekten at.
    const keep = new Set(this.list.slice(0, WATCHED).map(x => x.id));
    if (this.current) keep.add(this.current.id);
    for (const id of this.sessions.keys()) if (!keep.has(id)) this.sessions.delete(id);
    this.projects = listProjects();
  }

  session(entry) {
    let s = this.sessions.get(entry.id);
    if (!s) {
      s = new Session(entry.file);
      s.poll(); s.events = [];   // ilk okumada geçmiş olaylar parlama yapmasın
      this.sessions.set(entry.id, s);
    }
    return s;
  }

  pick(now) {
    let target = null;
    if (this.choice !== 'auto') target = this.list.find(s => s.id === this.choice) || null;
    if (!target && this.list.length) {
      const top = this.list[0];
      const cur = this.current && this.list.find(s => s.id === this.current.id);
      // Otomatik modda iki oturum aynı anda çalışırken sürekli zıplamasın.
      target = cur && now - cur.mtime < 20000 ? cur : top;
    }
    this.current = target ? this.session(target) : null;
  }

  tick() {
    if (![...this.targets].some(t => t.isVisible())) return;
    const now = Date.now();
    let changed = false;
    if (now - this.lastScan > 3000) {
      this.lastScan = now; this.scan(now);
      const before = this.current;
      this.pick(now);
      changed = before !== this.current;
    }
    for (const entry of this.list.slice(0, WATCHED)) {
      const s = this.session(entry);
      if (s.poll()) changed = true;
      if (s !== this.current) s.events.length = 0;   // parlama yalnız orta ekrandaki oturum için
    }
    if (this.current && this.current.poll()) changed = true;
    this.push(changed);
  }

  overview(now) {
    return this.list.slice(0, WATCHED).map(entry => {
      const s = this.sessions.get(entry.id);
      // Kullanıcının hiç yazmadığı oturumlar (eklentilerin arka plan taramaları vb.) listelenmez.
      if (!s || !s.prompt) return null;
      const l = this.labels.get(entry.id) || {};
      const action = s.snapshot(now).action;
      return {
        id: s.id, folder: s.cwd ? path.basename(s.cwd) : (l.folder || '?'), title: s.title || l.title || 'Başlıksız oturum',
        status: s.status(now), last: s.steps.length ? s.steps[s.steps.length - 1].text : '',
        action: action ? `${action.icon} ${action.text}` : '',
        lastAt: entry.mtime, total: s.total, agents: s.agents.size, shown: this.current === s,
      };
    }).filter(Boolean);
  }

  push(force) {
    const now = Date.now();
    const s = this.current;
    const events = s ? s.events.splice(0) : [];
    if (!force && !events.length && now - this.lastPush < 2000) return;
    this.lastPush = now;
    const msg = {
      type: 'state', now, choice: this.choice,
      sessions: this.list.map(x => {
        const l = this.labels.get(x.id) || {};
        return { id: x.id, label: `${l.folder || '?'} · ${l.title || x.id.slice(0, 8)}`, active: now - x.mtime < 120000 };
      }),
      overview: this.overview(now), projects: this.projects,
      s: s ? s.snapshot(now) : null, events,
    };
    for (const t of this.targets) t.webview.postMessage(msg);
  }
}

// Çalışma alanındaki (Claude Code klasörü) proje klasörleri.
function listProjects() {
  const ws = vscode.workspace.workspaceFolders;
  if (!ws || !ws.length) return [];
  try {
    return fs.readdirSync(ws[0].uri.fsPath, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('.'))
      .map(d => d.name)
      .sort((a, b) => a.localeCompare(b, 'tr'));
  } catch { return []; }
}

const PANEL_TYPE = 'claudeSwarm.dashboard';

function activate(ctx) {
  const hub = new Hub(ctx);
  let dashboard = null;

  function adoptDashboard(panel) {
    // Eklenti katmanı yeniden başlarken ikinci bir kopya oluşmasın.
    if (dashboard && dashboard !== panel) { panel.dispose(); return; }
    dashboard = panel;
    panel.iconPath = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'icon.svg');
    hub.attach(panel.webview, 'panel.js', () => panel.visible, fn => panel.onDidDispose(() => { fn(); if (dashboard === panel) dashboard = null; }));
  }

  function openDashboard() {
    if (dashboard) { dashboard.reveal(vscode.ViewColumn.One, true); return; }
    adoptDashboard(vscode.window.createWebviewPanel(PANEL_TYPE, 'Claude Merkez', { viewColumn: vscode.ViewColumn.One, preserveFocus: true },
      { enableScripts: true, retainContextWhenHidden: true }));
  }

  // Projeye tıklanınca o klasörde yeni terminal açıp Claude'u başlatır.
  function startClaude(name) {
    const ws = vscode.workspace.workspaceFolders;
    if (!ws || !ws.length || !listProjects().includes(name)) return;
    const term = vscode.window.createTerminal({ name: `Claude · ${name}`, cwd: path.join(ws[0].uri.fsPath, name) });
    term.show();
    term.sendText('claude');
  }

  ctx.subscriptions.push(
    vscode.window.registerWebviewViewProvider('claudeSwarm.view', {
      resolveWebviewView(view) {
        hub.attach(view.webview, 'side.js', () => view.visible, fn => view.onDidDispose(fn), {
          startClaude: m => startClaude(m.name),
          openDashboard: () => openDashboard(),
        });
        view.onDidChangeVisibility(() => { if (view.visible) hub.push(true); });
      },
    }, { webviewOptions: { retainContextWhenHidden: true } }),
    // VS Code yeniden açılınca sekmeyi geri yükler.
    vscode.window.registerWebviewPanelSerializer(PANEL_TYPE, {
      async deserializeWebviewPanel(panel) { adoptDashboard(panel); },
    }),
    vscode.commands.registerCommand('claudeSwarm.openDashboard', openDashboard),
  );

  const timer = setInterval(() => { try { hub.tick(); } catch (e) { console.error('[claude-swarm]', e); } }, 500);
  ctx.subscriptions.push({ dispose: () => clearInterval(timer) });

  // Orta alan boş kalmasın: hiç Claude Merkez sekmesi yoksa aç. Arka plandaki sekme
  // tıklanana kadar geri yüklenmediği için önce sekme listesine bakılır, kopya açılmaz.
  const hasTab = () => vscode.window.tabGroups.all.some(gr => gr.tabs.some(t =>
    t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith(PANEL_TYPE)));
  setTimeout(() => { if (!dashboard && !hasTab()) openDashboard(); }, 3000);
  // Kullanıcı son sekmeyi de kapatıp orta alanı boşaltırsa Merkez geri gelir.
  ctx.subscriptions.push(vscode.window.tabGroups.onDidChangeTabs(() => setTimeout(() => {
    const empty = vscode.window.tabGroups.all.every(gr => gr.tabs.length === 0);
    if (empty && !dashboard) openDashboard();
  }, 800)));

  // İlk kurulumda sağ paneli bir kez kendiliğinden aç.
  if (!ctx.globalState.get('swarm.revealed')) {
    ctx.globalState.update('swarm.revealed', true);
    vscode.commands.executeCommand('workbench.view.extension.claudeSwarm');
  }
}

function deactivate() {}

module.exports = { activate, deactivate, Session, Hub };
