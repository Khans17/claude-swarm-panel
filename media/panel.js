// Orta alandaki "Claude Merkez": seçili oturumun "şu an" bandı, dairesel ağ şeması, aşamaları ve olayları.
(() => {
  const vscode = acquireVsCodeApi();
  document.body.dataset.mode = 'wide';
  // Anahtarlar eklentiden gelen kategori adları; ekranda NAMES ile gösterilir.
  const COLORS = { 'Oku': '#5cc8ff', 'Ara': '#b392f0', 'Düzenle': '#f778ba', 'Komut': '#a5d65a', 'Web': '#39c5bb', 'Ajan': '#ff9f43', 'Diğer': '#9aa4b2' };
  const NAMES = { 'Oku': 'Okuma', 'Ara': 'Arama', 'Düzenle': 'Düzenleme', 'Komut': 'Komut', 'Web': 'Web', 'Ajan': 'Ajan', 'Diğer': 'Diğer' };
  const CATS = Object.keys(COLORS);
  const GOLD = '#f5c518', EMERALD = '#2fd39a', ASH = '#8b93a3';
  const SHORT = { 'general-purpose': 'genel', 'Explore': 'keşif', 'Plan': 'plan', 'claude-code-guide': 'rehber', 'fork': 'kopya' };
  const STEPS_SHOWN = 10, FEED_SHOWN = 16;
  const STATUS = { busy: 'Çalışıyor', ask: 'Cevabını bekliyor', idle: 'Bitirdi, sıra sende', none: 'Oturum yok' };

  const $ = id => document.getElementById(id);
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  $('app').innerHTML = `
    <header class="top">
      <span id="status" class="status">…</span>
      <h1 id="title" class="title gold-text"></h1>
      <span id="elapsed" class="elapsed"></span>
      <button id="goLive" class="live-btn" title="Seçili oturum sabit; en son çalışan oturumu otomatik göster" hidden>Canlıya dön</button>
      <select id="sel" title="Hangi oturum gösterilsin"></select>
    </header>
    <section id="hero" class="hero">
      <div><h2 id="nowLabel">Şu an</h2><div id="nowStep" class="nowStep"></div><div id="nowAct" class="nowAct"></div></div>
      <div class="ask-box"><h4>İsteğin</h4><div id="task" class="task"></div></div>
    </section>
    <div class="grid">
      <section class="panel graph frame">
        <h3>Ekip şeması <small>Claude ortada, yaptığı iş türleri ve yardımcı ajanları çevresinde</small></h3>
        <div class="canvasBox"><canvas id="cv"></canvas></div>
        <div class="legend">
          <span><i style="background:${GOLD}"></i>şu an yapıyor</span>
          <span><i style="background:${EMERALD}"></i>ajan çalışıyor</span>
          <span><i class="ring"></i>ajan bitirdi</span>
          <span>daire içindeki sayı = kaç kez</span>
        </div>
      </section>
      <section class="panel steps-panel frame">
        <h3>Aşamalar <small id="stepCount"></small></h3>
        <div class="scroll"><div id="older" class="older"></div><ol id="steps" class="steps"></ol></div>
      </section>
      <section class="panel feed-panel frame">
        <h3>Son olaylar <small>en yenisi üstte</small></h3>
        <div class="scroll"><ul id="feed" class="feed"></ul></div>
      </section>
    </div>
    <div class="stats">
      <div class="stat c-time"><b id="cTime">–</b><span>geçen süre</span></div>
      <div class="stat c-ops"><b id="cOps">0</b><span>yapılan iş</span></div>
      <div class="stat c-files"><b id="cFiles">0</b><span>değişen dosya</span></div>
      <div class="stat c-agents"><b id="cAgents">0</b><span>yardımcı ajan</span></div>
      <div class="stat files"><span>Değişen dosyalar</span><div id="fileChips" class="chips"></div></div>
    </div>`;

  const cv = $('cv'), g = cv.getContext('2d');
  let W = 300, H = 300, M = 300, state = null, nodes = {}, packets = [], FONT_FAMILY = 'sans-serif';

  const agentList = () => (state && state.s ? state.s.agents : []);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // Claude ortada; iş türleri iç halkada, yardımcı ajanlar dış halkada.
  function layout() {
    const dpr = window.devicePixelRatio || 1;
    W = cv.clientWidth || 300; H = cv.clientHeight || 300; M = Math.min(W, H * 1.15);
    cv.width = W * dpr; cv.height = H * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    FONT_FAMILY = getComputedStyle(document.body).fontFamily || 'sans-serif';
    const cx = W / 2, cy = H / 2;
    // Dış halkanın iki yanında ajan yazıları için yer kalsın.
    const R2 = Math.max(60, Math.min(M * 0.44, H * 0.42, W / 2 - 85, H / 2 - 42)), R1 = Math.min(M * 0.25, H * 0.27, R2 * 0.62);
    // Geniş ve kısa alanda halkalar yatay elips olur, boş yer kalmaz.
    const sx = clamp((W / 2 - 125) / R2, 1, 2.6);
    nodes.cx = cx; nodes.cy = cy; nodes.R1 = R1; nodes.R2 = R2; nodes.sx = sx;
    const keep = (k, props) => { nodes[k] = Object.assign(nodes[k] || { flash: 0, lit: 0 }, props); };
    keep('lead', { x: cx, y: cy, r: clamp(M * 0.075, 17, 42) });
    CATS.forEach((c, i) => {
      const ang = -Math.PI / 2 + i * 2 * Math.PI / CATS.length;
      keep('t:' + c, { x: cx + R1 * sx * Math.cos(ang), y: cy + R1 * Math.sin(ang), r: clamp(M * 0.038, 10, 22), cat: c, ang });
    });
    const ag = agentList();
    for (const k of Object.keys(nodes)) if (k.startsWith('a:') && !ag.some(a => 'a:' + a.id === k)) delete nodes[k];
    // Az ajan varsa iki iş türünün arasındaki boşluğa oturur, etiketler çakışmaz.
    const step = 2 * Math.PI / CATS.length;
    ag.forEach((a, i) => {
      const ang = ag.length <= CATS.length
        ? -Math.PI / 2 + (Math.floor(i * CATS.length / ag.length) + 0.5) * step
        : -Math.PI / 2 + (i + 0.5) * 2 * Math.PI / ag.length;
      keep('a:' + a.id, { x: cx + R2 * sx * Math.cos(ang), y: cy + R2 * Math.sin(ang), r: clamp(M * 0.03, 9, 18), a, ang });
    });
  }

  function line(a, b, color, width, dash) {
    g.save(); g.strokeStyle = color; g.lineWidth = width;
    if (dash) g.setLineDash([4, 5]);
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); g.restore();
  }

  function dotAt(a, b, f, color, size) {
    g.fillStyle = color;
    g.beginPath(); g.arc(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, size, 0, Math.PI * 2); g.fill();
  }

  function label(text, x, y, color, size, weight, align) {
    g.fillStyle = color; g.font = `${weight || 400} ${size}px ${FONT_FAMILY}`;
    g.textAlign = align || 'center'; g.textBaseline = 'middle'; g.fillText(text, x, y);
  }

  function circle(n, fill, stroke, width) {
    g.beginPath(); g.arc(n.x, n.y, n.r, 0, Math.PI * 2);
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = width || 1.5; g.stroke(); }
  }

  function ring(r, color) {
    g.save(); g.strokeStyle = color; g.lineWidth = 1; g.setLineDash([2, 6]);
    g.beginPath(); g.ellipse(nodes.cx, nodes.cy, r * nodes.sx, r, 0, 0, Math.PI * 2); g.stroke(); g.restore();
  }

  function flashRing(n, color) {
    if (n.flash <= 0) return;
    g.save(); g.globalAlpha = n.flash; g.strokeStyle = color || '#ffffff'; g.lineWidth = 2;
    g.beginPath(); g.arc(n.x, n.y, n.r + 3 + (1 - n.flash) * 16, 0, Math.PI * 2); g.stroke(); g.restore();
    n.flash = Math.max(0, n.flash - 0.022);
  }

  // Etiket düğümün halkadan dışarı bakan tarafına yazılır, çizgilerle çakışmaz.
  function outward(n, gap) {
    const c = Math.cos(n.ang), s = Math.sin(n.ang);
    return { x: n.x + c * (n.r + gap), y: n.y + s * (n.r + gap), align: Math.abs(c) < 0.3 ? 'center' : c > 0 ? 'left' : 'right', s };
  }

  // Parlama: içindeki çizimler renkli bir hale ile çizilir.
  function glow(color, blur, draw) {
    g.save(); g.shadowColor = color; g.shadowBlur = blur; draw(); g.restore();
  }

  const FG = '#e9e6dc', MUTED = '#9a9caa';

  function frame(t) {
    g.clearRect(0, 0, W, H);
    const s = state && state.s, L = nodes.lead;
    if (!L) { requestAnimationFrame(frame); return; }
    const busy = s && s.status === 'busy';
    const fg = FG, muted = MUTED;
    const faint = 'rgba(140,140,140,.16)';

    // Merkezden yayılan hafif altın ışık + halkalar
    const halo = g.createRadialGradient(nodes.cx, nodes.cy, 0, nodes.cx, nodes.cy, nodes.R2 + 40);
    halo.addColorStop(0, 'rgba(245,197,24,.10)'); halo.addColorStop(0.6, 'rgba(47,211,154,.035)'); halo.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = halo; g.fillRect(0, 0, W, H);
    ring(nodes.R1, 'rgba(245,197,24,.22)'); ring(nodes.R2, 'rgba(47,211,154,.18)');
    for (const c of CATS) {
      const n = nodes['t:' + c], active = s && s.leadTools[c];
      if (active) glow(COLORS[c], 10, () => line(L, n, COLORS[c], 2.4));
      else line(L, n, COLORS[c] + '30', 1);
      if (active) for (let k = 0; k < 2; k++) dotAt(L, n, ((t / 900) + k / 2) % 1, COLORS[c], 3.4);
    }
    for (const k of Object.keys(nodes)) {
      if (!k.startsWith('a:')) continue;
      const n = nodes[k], a = n.a;
      line(L, n, a.busy ? EMERALD : a.finished ? faint : 'rgba(140,140,140,.4)', a.busy ? 2 : 1, a.finished);
      if (a.busy) dotAt(L, n, ((t / 1100) + (n.ang / 6.28)) % 1, EMERALD, 3.4);
    }
    packets = packets.filter(p => {
      const f = (t - p.t0) / 600;
      if (f >= 1) return false;
      dotAt(p.from, p.to, f, p.color, 4); return true;
    });

    // Claude: altın küre; çalışırken nefes alan hale
    const ask = s && s.status === 'ask';
    if (busy) {
      const k = Math.sin(t / 300);
      g.save(); g.globalAlpha = 0.22 + 0.16 * k; g.fillStyle = GOLD;
      g.beginPath(); g.arc(L.x, L.y, L.r + 9 + 4 * k, 0, Math.PI * 2); g.fill(); g.restore();
    }
    const orb = g.createRadialGradient(L.x - L.r * 0.35, L.y - L.r * 0.4, L.r * 0.1, L.x, L.y, L.r);
    if (ask) { orb.addColorStop(0, '#ffb3b3'); orb.addColorStop(1, '#d94848'); }
    else { orb.addColorStop(0, '#fff3b0'); orb.addColorStop(0.45, GOLD); orb.addColorStop(1, '#b77900'); }
    g.save(); g.globalAlpha = busy || ask ? 1 : 0.6;
    glow(ask ? '#ff6b6b' : GOLD, busy ? 26 : 12, () => circle(L, orb, '#ffe27a', 1.5));
    g.restore();
    flashRing(L, GOLD);
    label('Claude', L.x, L.y, '#241900', clamp(L.r * 0.42, 9, 16), 800);

    // İş türleri
    for (const c of CATS) {
      const n = nodes['t:' + c], active = s && s.leadTools[c];
      n.lit = active ? 1 : Math.max(0, n.lit - 0.01);
      g.save(); g.globalAlpha = 0.2 + 0.8 * n.lit;
      if (n.lit > 0.05) { g.shadowColor = COLORS[c]; g.shadowBlur = 20 * n.lit; }
      circle(n, COLORS[c]); g.restore();
      circle(n, null, COLORS[c], 1.8);
      flashRing(n, COLORS[c]);
      const cnt = s && s.counts[c];
      label(cnt ? String(cnt) : '–', n.x, n.y + 0.5, n.lit > 0.5 ? '#151515' : COLORS[c], clamp(n.r * 0.72, 10, 14), 700);
      const o = outward(n, 9);
      label(NAMES[c], o.x, o.y, n.lit > 0.3 ? fg : muted, 12.5, n.lit > 0.3 ? 600 : 400, o.align);
    }

    // Yardımcı ajanlar
    if (s && !s.agents.length) label('Bu oturumda yardımcı ajan yok', nodes.cx, nodes.cy + nodes.R2, muted, 12);
    for (const k of Object.keys(nodes)) {
      if (!k.startsWith('a:')) continue;
      const n = nodes[k], a = n.a;
      if (a.finished) circle(n, null, ASH, 1.6);
      else if (a.busy) glow(EMERALD, 18, () => circle(n, EMERALD, '#9ff5d2', 1.6));
      else circle(n, 'rgba(139,147,163,.55)', ASH, 1.6);
      flashRing(n, EMERALD);
      if (a.n) label(String(a.n), n.x, n.y + 0.5, a.busy ? '#10261d' : muted, clamp(n.r * 0.7, 9, 12), 700);
      // Yukarı bakan ajanlarda iki satır yukarı doğru dizilir, daireye binmez.
      const o = outward(n, 8), two = a.busy && a.last, y0 = two && o.s < -0.3 ? o.y - 15 : o.y;
      label(SHORT[a.type] || a.type.slice(0, 12), o.x, y0, a.finished ? muted : fg, 12, 600, o.align);
      if (two) label(a.last.slice(0, 22), o.x, y0 + 15, muted, 11, 400, o.align);
    }
    requestAnimationFrame(frame);
  }

  function fmtDur(ms) {
    if (!(ms > 0)) return '–';
    const s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
    return h ? `${h} sa ${m % 60} dk` : `${m}:${String(s % 60).padStart(2, '0')}`;
  }

  function fmtTime(ms) { return new Date(ms).toLocaleTimeString('tr-TR', { hour12: false, hour: '2-digit', minute: '2-digit' }); }

  function render() {
    const s = state.s;
    const sel = $('sel');
    sel.replaceChildren();
    const auto = el('option', null, 'Otomatik: en son çalışan oturum'); auto.value = 'auto'; sel.append(auto);
    for (const x of state.sessions) { const o = el('option', null, (x.active ? '● ' : '○ ') + x.label); o.value = x.id; sel.append(o); }
    sel.value = state.sessions.some(x => x.id === state.choice) ? state.choice : 'auto';
    $('goLive').hidden = sel.value === 'auto';

    const st = s ? s.status : 'none';
    $('status').className = 'status ' + st;
    $('status').textContent = STATUS[st];
    $('title').textContent = s ? (s.title || 'Başlıksız oturum') : 'Claude Merkez';
    $('hero').className = 'hero ' + st;

    const last = s && s.steps.length ? s.steps[s.steps.length - 1] : null;
    $('nowLabel').textContent = st === 'idle' ? 'Son yaptığı' : 'Şu an';
    $('nowStep').textContent = !s ? 'Henüz Claude oturumu yok'
      : st === 'ask' ? 'Sana bir soru sordu'
      : last ? last.text : 'Düşünüyor…';
    $('nowAct').textContent = !s ? 'Terminalde claude yazınca burada canlı görünür.'
      : st === 'ask' ? 'Cevabı terminalden ver, iş kaldığı yerden devam eder.'
      : st === 'idle' ? 'İş bitti. Terminale yeni bir istek yazabilirsin.'
      : s.action ? `${s.action.icon} ${s.action.text}` : '💭 Düşünüyor…';
    $('task').textContent = s && s.prompt ? s.prompt.text : '–';

    // Aşamalar: son birkaç tanesi açık, öncekiler tek satırda.
    const ol = $('steps'); ol.replaceChildren();
    const all = s ? s.steps : [];
    const shown = all.slice(-STEPS_SHOWN);
    $('stepCount').textContent = all.length ? `${all.length} aşama` : '';
    $('older').textContent = all.length > shown.length ? `✓ Önceki ${all.length - shown.length} aşama tamamlandı` : '';
    shown.forEach((x, i) => {
      const isLast = i === shown.length - 1;
      const cls = isLast ? (st === 'idle' ? 'final' : 'current') : 'done';
      const li = el('li', cls);
      const body = el('div', 'body');
      body.append(el('div', 'txt', x.text));
      const subs = x.subs || [];
      const jobs = subs.reduce((a, b) => a + b.n, 0);
      body.append(el('div', 'meta', fmtTime(x.at) + (jobs ? `  ·  ${jobs} iş` : '')));
      if (cls === 'current' && subs.length) {
        const ul = el('ul', 'subs');
        subs.slice(-4).forEach((y, k, arr) => {
          const sub = el('li', k === arr.length - 1 && st === 'busy' ? 'live' : null, y.t);
          if (y.n > 1) sub.append(el('b', null, '×' + y.n));
          ul.append(sub);
        });
        body.append(ul);
      }
      li.append(el('span', 'dot', cls === 'current' ? '' : '✓'), body);
      ol.append(li);
    });
    if (!all.length) ol.append(el('li', 'empty', s ? 'Claude ilk adımını atınca burada listelenir.' : 'Oturum başlayınca aşamalar burada sıralanır.'));
    // En yeni aşama hep görünsün; kullanıcı yukarı kaydırmışsa yerinde bırak.
    if (stepsStick) ol.parentElement.scrollTop = ol.parentElement.scrollHeight;

    // Olaylar: insan diliyle, tekrarlar birleşik.
    const ul = $('feed'); ul.replaceChildren();
    if (s) {
      const types = Object.fromEntries(s.agents.map(a => [a.id, SHORT[a.type] || a.type]));
      for (const e of s.feed.slice(0, FEED_SHOWN)) {
        const li = el('li');
        li.append(el('span', 'time', fmtTime(e.at)), el('span', 'ico', e.icon));
        const txt = el('span', 'ev');
        if (e.who !== 'lead') txt.append(el('span', 'who', (types[e.who] || 'ajan') + ': '));
        if (e.verb) txt.append(el('b', null, e.verb + (e.d ? ' ' : '')));
        if (e.d) txt.append(document.createTextNode(e.d));
        if (e.n > 1) txt.append(el('span', 'times', '×' + e.n));
        txt.title = txt.textContent;
        li.append(txt);
        li.style.setProperty('--c', COLORS[e.cat] || ASH);
        ul.append(li);
      }
    }
    if (!s || !s.feed.length) ul.append(el('li', 'empty', 'Henüz bir iş yapılmadı.'));

    $('cOps').textContent = s ? s.total : 0;
    $('cFiles').textContent = s ? s.fileCount : 0;
    $('cAgents').textContent = s ? s.agentCount : 0;
    const chips = $('fileChips'); chips.replaceChildren();
    for (const f of (s ? s.files : [])) chips.append(el('span', 'chip', f.n > 1 ? `${f.name} ×${f.n}` : f.name));
    if (!s || !s.files.length) chips.append(el('span', 'muted', 'Bu istekte dosya değişmedi.'));
    tickElapsed();
  }

  function tickElapsed() {
    const s = state && state.s;
    const live = s && s.prompt && s.status !== 'idle';
    $('elapsed').textContent = live ? '⏱ ' + fmtDur(Date.now() - s.prompt.at) : '';
    $('cTime').textContent = s && s.prompt ? fmtDur((live ? Date.now() : (s.steps.length ? s.steps[s.steps.length - 1].at : s.prompt.at)) - s.prompt.at) : '–';
  }

  function onEvents(events) {
    const L = nodes.lead;
    for (const e of events) {
      const n = nodes[e.who === 'lead' ? 't:' + e.cat : 'a:' + e.who];
      if (!n) continue;
      n.flash = 1; n.lit = 1;
      if (e.who === 'lead') { L.flash = Math.max(L.flash, 0.6); packets.push({ from: L, to: n, t0: performance.now(), color: COLORS[e.cat] }); }
    }
  }

  $('sel').addEventListener('change', e => vscode.postMessage({ type: 'select', id: e.target.value }));
  $('goLive').addEventListener('click', () => vscode.postMessage({ type: 'select', id: 'auto' }));
  let stepsStick = true;
  const stepsBox = $('steps').parentElement;
  stepsBox.addEventListener('scroll', () => { stepsStick = stepsBox.scrollHeight - stepsBox.scrollTop - stepsBox.clientHeight < 40; });
  window.addEventListener('message', ev => {
    const m = ev.data;
    if (m.type !== 'state') return;
    const idsBefore = agentList().map(a => a.id).join();
    const sessionBefore = state && state.s && state.s.id;
    state = m;
    if (idsBefore !== agentList().map(a => a.id).join() || !nodes.lead) layout();
    else for (const a of agentList()) if (nodes['a:' + a.id]) nodes['a:' + a.id].a = a;
    render();
    if (sessionBefore === (m.s && m.s.id)) onEvents(m.events || []);
  });
  new ResizeObserver(() => layout()).observe(cv.parentElement);
  setInterval(tickElapsed, 1000);
  layout();
  requestAnimationFrame(frame);
  vscode.postMessage({ type: 'ready' });
})();
