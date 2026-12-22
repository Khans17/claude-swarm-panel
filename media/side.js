// Sağ kenardaki "Kumanda": tüm Claude oturumlarının kartları + projeler.
// Karta tıklamak orta ekrandaki Claude Merkez'in gösterdiği oturumu değiştirir;
// projeye tıklamak o klasörde yeni terminal açıp Claude'u başlatır.
(() => {
  const vscode = acquireVsCodeApi();
  document.body.dataset.mode = 'side';
  const STATUS = { busy: 'Çalışıyor', ask: 'Cevap bekliyor', idle: 'Bitirdi' };

  const $ = id => document.getElementById(id);
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  $('app').innerHTML = `
    <div class="khead"><h2 class="ktitle gold-text">Kumanda</h2><button id="openDash" class="kbtn" title="Ortadaki Claude Merkez ekranını aç">🖥 Merkezi aç</button></div>
    <div id="sum" class="ksum"></div>
    <div class="ksec"><h3>Oturumlar</h3><button id="auto" class="toggle" title="Açıkken Merkez her zaman en son çalışan oturumu gösterir">Otomatik takip</button></div>
    <div id="cards"></div>
    <div class="ksec projects"><h3>Projelerim</h3></div>
    <p class="khint">Bir projeye tıkla, orada yeni bir Claude açılır.</p>
    <ul id="projects" class="kprojects"></ul>`;

  function ago(ms) {
    const m = Math.floor((Date.now() - ms) / 60000);
    if (m < 1) return 'şimdi';
    if (m < 60) return `${m} dk önce`;
    return `${Math.floor(m / 60)} sa önce`;
  }

  let state = null;

  function summary(list) {
    const busy = list.filter(o => o.status === 'busy').length, ask = list.filter(o => o.status === 'ask').length;
    const box = $('sum'); box.replaceChildren();
    if (!busy && !ask) { box.textContent = 'Şu an çalışan Claude yok.'; return; }
    const parts = [];
    if (busy) parts.push([busy, ' oturum çalışıyor', null]);
    if (ask) parts.push([ask, ' oturum cevabını bekliyor', 'ask']);
    parts.forEach(([n, t, cls], i) => { if (i) box.append(', '); box.append(el('b', cls, String(n)), t); });
    box.append('.');
  }

  function render() {
    const auto = $('auto');
    auto.classList.toggle('on', state.choice === 'auto');
    auto.setAttribute('aria-pressed', String(state.choice === 'auto'));
    summary(state.overview);

    const cards = $('cards'); cards.replaceChildren();
    for (const o of state.overview) {
      const st = STATUS[o.status] ? o.status : 'idle';
      const card = el('div', `kcard ${st}${o.shown ? ' shown' : ''}`);
      card.title = 'Ortadaki Claude Merkez bu oturumu göstersin';
      card.tabIndex = 0;
      const top = el('div', 'krow');
      top.append(el('span', 'status ' + st, STATUS[st]), el('span', 'kago', ago(o.lastAt)));
      card.append(top, el('div', 'kname', o.title), el('div', 'kfolder', '📁 ' + o.folder));
      if (st === 'busy' && o.action) card.append(el('div', 'kact', o.action));
      else if (o.last) card.append(el('div', 'klast', o.last));
      const meta = el('div', 'kmeta', `${o.total} iş${o.agents ? `, ${o.agents} yardımcı ajan` : ''}`);
      if (o.shown) meta.append(el('span', 'kbadge', 'Merkezde'));
      card.append(meta);
      const pick = () => vscode.postMessage({ type: 'select', id: o.id });
      card.addEventListener('click', pick);
      card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      cards.append(card);
    }
    if (!state.overview.length) cards.append(el('p', 'khint', 'Son 12 saatte Claude oturumu yok. Aşağıdan bir proje seçerek başlayabilirsin.'));

    const busy = new Set(state.overview.filter(o => o.status !== 'idle').map(o => o.folder));
    const ul = $('projects'); ul.replaceChildren();
    for (const name of state.projects) {
      const li = el('li', busy.has(name) ? 'live' : null);
      li.title = `${name} klasöründe yeni Claude aç`;
      li.tabIndex = 0;
      // Her projenin adından türeyen kendi rengi, baş harf rozeti
      const av = el('span', 'kav', name.charAt(0).toLocaleUpperCase('tr'));
      av.style.setProperty('--h', [...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7));
      li.append(av, el('span', 'kpname', name));
      li.append(busy.has(name) ? el('span', 'kbadge', 'açık') : el('span', 'kgo', '▶ Claude aç'));
      const start = () => vscode.postMessage({ type: 'startClaude', name });
      li.addEventListener('click', start);
      li.addEventListener('keydown', e => { if (e.key === 'Enter') start(); });
      ul.append(li);
    }
  }

  $('auto').addEventListener('click', () => vscode.postMessage({ type: 'select', id: 'auto' }));
  $('openDash').addEventListener('click', () => vscode.postMessage({ type: 'openDashboard' }));
  window.addEventListener('message', ev => {
    if (ev.data.type !== 'state') return;
    state = ev.data;
    render();
  });
  setInterval(() => { if (state) render(); }, 30000);   // "x dk önce" yazıları güncel kalsın
  vscode.postMessage({ type: 'ready' });
})();
