// Family Spending: a phone app over the Family Transactions Google Sheet.
// Talks to the sheet's Apps Script web app (Api.gs). No bank keys live here.
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const fmt = n => '$' + Math.abs(n).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const money = n => (n > 0 ? '+' : '') + fmt(n);
const mLabel = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString('en-US', {month: 'long', year: 'numeric'}); };
const mShort = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString('en-US', {month: 'short'}); };
const shift = (m, d) => { let [y, mo] = m.split('-').map(Number); mo += d; while (mo < 1) { mo += 12; y--; } while (mo > 12) { mo -= 12; y++; } return y + '-' + pad(mo); };
const dShort = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', {weekday: 'short', month: 'short', day: 'numeric'}); };

const store = {
  get(k, def) { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch (e) { return def; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

let conn = store.get('fs-conn', null);
let me = store.get('fs-me', '');
let month = today().slice(0, 7);
let data = null;            // {txns, settings, lastSync, untaggedOther}
let view = 'inbox';
let loading = false;
let editing = null;         // txn being tagged
let pick = {cat: '', who: ''};
let addPick = {cat: '', who: ''};
let draft = null;

/* ---------- setup link (#connect=...) ---------- */
(function readSetupLink() {
  const m = /^#connect=(.+)$/.exec(location.hash);
  if (!m) return;
  try {
    const c = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(m[1])))));
    if (c.url && c.key) { conn = {url: c.url, key: c.key}; store.set('fs-conn', conn); }
  } catch (e) {}
  history.replaceState(null, '', location.pathname);
})();

/* ---------- API ---------- */
async function api(action, payload = {}) {
  if (!conn) throw new Error('Not connected');
  const res = await fetch(conn.url, {
    method: 'POST', redirect: 'follow',
    headers: {'Content-Type': 'text/plain;charset=utf-8'},
    body: JSON.stringify(Object.assign({action, key: conn.key}, payload))
  });
  let out;
  try { out = await res.json(); } catch (e) { throw new Error('The sheet did not answer. Check the web app URL and that it is deployed for "Anyone".'); }
  if (!out.ok) throw new Error(out.error || 'Something went wrong');
  return out;
}

function toast(msg) {
  $('tmsg').textContent = msg; $('toast').style.display = 'block';
  clearTimeout(toast.t); toast.t = setTimeout(() => $('toast').style.display = 'none', 3200);
}

async function load(quiet) {
  if (!conn) { show('connect'); return; }
  const m = month;
  const cached = store.get('fs-cache-' + m, null);
  if (cached && (!data || data.month !== m)) { data = cached; render(); }
  if (!cached && (!data || data.month !== m)) { data = null; render(); }
  loading = true; syncLine();
  try {
    const out = await api('month', {month: m});
    if (m !== month) return;
    data = out; store.set('fs-cache-' + m, out);
    if (!me && out.settings.members.length) $('me').value = '';
    render();
  } catch (e) {
    if (!quiet) toast(e.message);
    if (/passcode|APP_KEY/.test(e.message)) show('connect');
  } finally { loading = false; syncLine(); }
}

/* ---------- helpers ---------- */
const cats = () => data?.settings?.categories || [];
const members = () => data?.settings?.members || [];
const isSpendCat = name => { const c = cats().find(c => c.name === name); return c ? c.spending : true; };
const untagged = () => (data?.txns || []).filter(t => !t.category);

function syncLine() {
  let s = '';
  if (loading) s = '<span class="spin">↻</span> Updating…';
  else if (data?.lastSync) {
    const mins = Math.round((Date.now() - new Date(data.lastSync)) / 60000);
    s = 'Bank sync ' + (mins < 2 ? 'just now' : mins < 90 ? mins + ' min ago' : Math.round(mins / 60) + ' hr ago') + ' · tap to refresh';
  } else if (data) s = 'Tap to refresh';
  $('sync').innerHTML = s;
}

function badge() {
  const n = untagged().length + Object.values(data?.untaggedOther || {}).reduce((a, b) => a + b, 0);
  $('badge').hidden = !n; $('badge').textContent = n > 99 ? '99+' : n;
}

function txCard(t, quick) {
  const tags = t.category ? `<span class="tag">${esc(t.category)}</span>` : (t.suggest ? `<span class="tag sug">${esc(t.suggest)}?</span>` : '<span class="tag none">Needs a category</span>');
  const who = t.who ? `<span class="tag">${esc(t.who)}</span>` : '';
  const pend = t.pending ? '<span class="tag">Pending</span>' : '';
  const q = quick && t.suggest ? `<div class="quick"><button type="button" data-ok="${esc(t.id)}">Use ${esc(t.suggest)}</button></div>` : '';
  return `<div class="tx" role="button" tabindex="0" data-id="${esc(t.id)}"><span class="d">${esc(t.desc)}</span><span class="a${t.amount > 0 ? ' in' : ''}">${money(t.amount)}</span><span class="m">${esc(dShort(t.date))} · ${esc(t.account)}${t.notes ? ' · ' + esc(t.notes) : ''}</span><div class="t">${tags}${who}${pend}</div>${q}</div>`;
}

/* ---------- render ---------- */
function render() {
  $('mlabel').textContent = mLabel(month);
  syncLine();
  if (!data) {
    $('inboxHero').innerHTML = '<div><strong>…</strong><span>Loading</span></div>';
    $('inboxList').innerHTML = ''; $('totals').innerHTML = ''; $('cats').innerHTML = ''; $('allList').innerHTML = '';
    return;
  }
  badge(); renderInbox(); renderMonth(); fillPickers();
  if (view === 'set' && !draft) renderSettings();
}

function renderInbox() {
  const list = untagged().sort((a, b) => b.date.localeCompare(a.date));
  const sugg = list.filter(t => t.suggest).length;
  $('inboxHero').innerHTML = `<div><strong>${list.length}</strong><span>to tag in ${esc(mLabel(month))}</span></div>` +
    (sugg > 1 ? `<button type="button" class="pri" id="okAll">Use ${sugg} suggestions</button>` : '');
  const other = Object.entries(data.untaggedOther || {}).sort((a, b) => b[0].localeCompare(a[0]));
  const jump = other.length ? `<p class="small">Also to tag: ${other.map(([m, n]) => `<button type="button" data-jump="${esc(m)}">${esc(mShort(m))} ${esc(m.slice(0, 4))} (${n})</button>`).join(' ')}</p>` : '';
  $('inboxList').innerHTML = (list.length ? list.map(t => txCard(t, true)).join('') : `<div class="empty">All caught up for ${esc(mLabel(month))}.</div>`) + jump;
}

function renderMonth() {
  const txns = data.txns;
  const spent = {}; let total = 0, untag = 0, income = 0;
  for (const t of txns) {
    if (!t.category) { if (t.amount < 0) untag += -t.amount; continue; }
    if (!isSpendCat(t.category)) { if (t.amount > 0) income += t.amount; continue; }
    spent[t.category] = (spent[t.category] || 0) - t.amount; total -= t.amount;
  }
  total += untag;
  const budget = cats().filter(c => c.spending).reduce((s, c) => s + c.budget, 0);
  const left = budget - total;
  $('totals').innerHTML = `<div>Spent<strong>${fmt(total)}</strong></div>` +
    (budget ? `<div>Budget<strong>${fmt(budget)}</strong></div><div class="${left < 0 ? 'over' : ''}">${left < 0 ? 'Over by' : 'Left'}<strong>${fmt(left)}</strong></div>` : '') +
    (income ? `<div>Came in<strong>${fmt(income)}</strong></div>` : '');
  const rows = cats().filter(c => c.spending).map(c => ({name: c.name, s: spent[c.name] || 0, b: c.budget}));
  Object.keys(spent).filter(n => !cats().some(c => c.name === n)).forEach(n => rows.push({name: n, s: spent[n], b: 0}));
  if (untag) rows.push({name: 'Not tagged yet', s: untag, b: 0, none: true});
  const max = Math.max(1, ...rows.map(r => Math.max(r.s, r.b)));
  $('cats').innerHTML = rows.filter(r => r.s || r.b).sort((a, b) => b.s - a.s).map(r => {
    const over = r.b > 0 && r.s > r.b;
    const w = r.b > 0 ? Math.min(100, r.s / r.b * 100) : r.s / max * 100;
    return `<button type="button" class="cat${over ? ' over' : ''}" data-cat="${esc(r.none ? '' : r.name)}"><span>${esc(r.name)}</span><span class="n">${fmt(r.s)}${r.b ? ' of ' + fmt(r.b).replace('.00', '') : ''}</span><span class="bar"><i style="width:${Math.max(0, w).toFixed(1)}%"></i></span></button>`;
  }).join('') || '<div class="empty">No spending yet this month.</div>';
  renderAll();
}

function renderAll() {
  if (!data) return;
  const q = $('q').value.trim().toLowerCase(), fc = $('fcat').value, fw = $('fwho').value;
  const list = data.txns.filter(t => (!fc || (fc === '-' ? !t.category : t.category === fc)) && (!fw || t.who === fw) &&
    (!q || (t.desc + ' ' + t.notes + ' ' + t.account).toLowerCase().includes(q))).sort((a, b) => b.date.localeCompare(a.date));
  $('allList').innerHTML = list.length ? list.map(t => txCard(t, false)).join('') : '<div class="empty">Nothing matches.</div>';
}

function fillPickers() {
  const keep = {fcat: $('fcat').value, fwho: $('fwho').value, me: $('me').value || me};
  $('fcat').innerHTML = '<option value="">All categories</option><option value="-">Not tagged yet</option>' + cats().map(c => `<option>${esc(c.name)}</option>`).join('');
  $('fwho').innerHTML = '<option value="">Everyone</option>' + members().map(m => `<option>${esc(m)}</option>`).join('');
  $('me').innerHTML = '<option value="">Choose…</option>' + members().map(m => `<option>${esc(m)}</option>`).join('');
  for (const k in keep) if ([...$(k).options].some(o => o.value === keep[k])) $(k).value = keep[k];
  if (view === 'add') renderAddChips();
}

function chips(el, items, sel, sug) {
  el.innerHTML = items.map(n => `<button type="button" aria-pressed="${n === sel}" class="${n === sug && n !== sel ? 'sug' : ''}" data-v="${esc(n)}">${esc(n)}</button>`).join('');
}

/* ---------- tag sheet ---------- */
function openSheet(id) {
  const t = data?.txns.find(x => x.id === id); if (!t) return;
  editing = t;
  pick = {cat: t.category || t.suggest || '', who: t.who || t.suggestWho || me || ''};
  $('sTitle').textContent = t.desc;
  $('sSub').textContent = dShort(t.date) + ' · ' + t.account + (t.plaidCat ? ' · bank says ' + t.plaidCat : '') + (t.pending ? ' · pending' : '');
  $('sAmt').textContent = money(t.amount);
  const manual = t.id.startsWith('manual-');
  $('sEditable').hidden = !manual; $('sDel').hidden = !manual;
  if (manual) { $('sDesc').value = t.desc; $('sAmount').value = t.amount.toFixed(2); $('sDate').value = t.date; }
  $('sNotes').value = t.notes || '';
  chips($('sCats'), cats().map(c => c.name), pick.cat, t.suggest);
  chips($('sWho'), [...members(), 'Shared'], pick.who);
  $('scrim').hidden = false; $('sheet').hidden = false;
  $('sSave').focus({preventScroll: true});
}
function closeSheet() { $('scrim').hidden = true; $('sheet').hidden = true; editing = null; }

async function saveTag(t, fields) {
  const before = {category: t.category, who: t.who, notes: t.notes, desc: t.desc, amount: t.amount, date: t.date, suggest: t.suggest};
  Object.assign(t, fields); render();
  try {
    await api('save', Object.assign({id: t.id, category: t.category, who: t.who, notes: t.notes},
      t.id.startsWith('manual-') ? {desc: t.desc, amount: t.amount, date: t.date} : {}));
    store.set('fs-cache-' + month, data);
    if (fields.date && fields.date.slice(0, 7) !== month) load(true);
    return true;
  } catch (e) { Object.assign(t, before); render(); toast('Not saved: ' + e.message); return false; }
}

$('sSave').addEventListener('click', async () => {
  const t = editing; if (!t) return;
  if (!pick.cat) { toast('Pick a category'); return; }
  const f = {category: pick.cat, who: pick.who === '' ? '' : pick.who, notes: $('sNotes').value.trim()};
  if (t.id.startsWith('manual-')) {
    const a = Number(String($('sAmount').value).replace(/[$,\s]/g, ''));
    if (!isFinite(a) || !a) { toast('Enter an amount'); return; }
    Object.assign(f, {desc: $('sDesc').value.trim() || t.desc, amount: Math.round(a * 100) / 100, date: $('sDate').value || t.date});
  }
  closeSheet();
  if (await saveTag(t, f)) toast('Saved');
});
$('sDel').addEventListener('click', async () => {
  const t = editing; if (!t) return;
  if ($('sDel').dataset.armed !== '1') { $('sDel').dataset.armed = '1'; $('sDel').textContent = 'Tap again to delete'; return; }
  closeSheet();
  const i = data.txns.indexOf(t); data.txns.splice(i, 1); render();
  try { await api('remove', {id: t.id}); store.set('fs-cache-' + month, data); toast('Deleted'); }
  catch (e) { data.txns.splice(i, 0, t); render(); toast('Not deleted: ' + e.message); }
});
$('sClose').addEventListener('click', closeSheet);
$('scrim').addEventListener('click', closeSheet);
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('sheet').hidden) closeSheet(); });
$('sCats').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; pick.cat = b.dataset.v; chips($('sCats'), cats().map(c => c.name), pick.cat, editing?.suggest); });
$('sWho').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; pick.who = pick.who === b.dataset.v ? '' : b.dataset.v; chips($('sWho'), [...members(), 'Shared'], pick.who); });
for (const id of ['sheet']) $(id).addEventListener('click', e => { if (!e.target.closest('#sDel')) { $('sDel').dataset.armed = ''; $('sDel').textContent = 'Delete'; } });

/* ---------- lists ---------- */
function listClick(e) {
  const ok = e.target.closest('[data-ok]');
  if (ok) { const t = data.txns.find(x => x.id === ok.dataset.ok); if (t) saveTag(t, {category: t.suggest, who: t.who || t.suggestWho || me || ''}).then(r => r && toast('Tagged ' + t.category)); return; }
  const j = e.target.closest('[data-jump]'); if (j) { month = j.dataset.jump; load(); return; }
  const c = e.target.closest('.tx'); if (c) openSheet(c.dataset.id);
}
$('inboxList').addEventListener('click', listClick);
$('allList').addEventListener('click', listClick);
for (const id of ['inboxList', 'allList']) $(id).addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('tx')) openSheet(e.target.dataset.id); });
$('inboxHero').addEventListener('click', async e => {
  if (!e.target.closest('#okAll')) return;
  const list = untagged().filter(t => t.suggest);
  let n = 0;
  for (const t of list) if (await saveTag(t, {category: t.suggest, who: t.who || t.suggestWho || me || ''})) n++;
  toast('Tagged ' + n + ' transactions');
});
$('cats').addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (!b) return; $('fcat').value = b.dataset.cat || '-'; renderAll(); $('q').scrollIntoView({behavior: 'smooth', block: 'center'}); });
for (const id of ['q', 'fcat', 'fwho']) $(id).addEventListener('input', renderAll);

/* ---------- add ---------- */
function renderAddChips() {
  if (!addPick.who) addPick.who = me || '';
  chips($('aCats'), cats().map(c => c.name), addPick.cat);
  chips($('aWho'), [...members(), 'Shared'], addPick.who);
}
$('aCats').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { addPick.cat = b.dataset.v; renderAddChips(); } });
$('aWho').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { addPick.who = b.dataset.v; renderAddChips(); } });
$('addForm').addEventListener('submit', async e => {
  e.preventDefault();
  const a = Number(String($('aAmt').value).replace(/[$,\s]/g, ''));
  if (!isFinite(a) || a <= 0) { toast('Enter an amount like 12.50'); $('aAmt').focus(); return; }
  if (!addPick.cat) { toast('Pick a category'); return; }
  const rec = {amount: $('aRefund').checked ? a : -a, desc: $('aDesc').value.trim(), date: $('aDate').value || today(),
    category: addPick.cat, who: addPick.who, notes: $('aNotes').value.trim()};
  $('aSave').disabled = true;
  try {
    await api('add', rec);
    toast('Added ' + fmt(a) + ' to ' + rec.category);
    $('addForm').reset(); $('aDate').value = today(); addPick = {cat: '', who: me || ''}; renderAddChips();
    month = rec.date.slice(0, 7); load(true);
  } catch (err) { toast('Not added: ' + err.message); }
  $('aSave').disabled = false;
});

/* ---------- settings ---------- */
function renderSettings() {
  draft = {categories: cats().map(c => Object.assign({was: c.name}, c)), members: [...members()]};
  drawEditors();
  $('connInfo').textContent = conn ? 'Connected to ' + conn.url.replace(/^https:\/\//, '').slice(0, 48) + '…' : 'Not connected';
}
function drawEditors() {
  $('catEd').innerHTML = draft.categories.map((c, i) => `<div class="edrow"><input aria-label="Category name" data-ci="${i}" data-k="name" value="${esc(c.name)}"><input aria-label="Monthly budget for ${esc(c.name)}" inputmode="decimal" data-ci="${i}" data-k="budget" value="${c.budget || ''}" placeholder="$0"><label class="check"><input type="checkbox" data-ci="${i}" data-k="spending" ${c.spending ? 'checked' : ''}>Spending</label><button type="button" class="icon" data-rc="${i}" aria-label="Remove ${esc(c.name)}">✕</button></div>`).join('');
  $('memEd').innerHTML = draft.members.map((m, i) => `<div class="edrow m"><input aria-label="Name" data-mi="${i}" value="${esc(m)}"><button type="button" class="icon" data-rm="${i}" aria-label="Remove ${esc(m)}">✕</button></div>`).join('');
}
$('catEd').addEventListener('input', e => { const t = e.target, c = draft.categories[t.dataset.ci]; if (!c) return; c[t.dataset.k] = t.type === 'checkbox' ? t.checked : t.dataset.k === 'budget' ? Number(String(t.value).replace(/[$,]/g, '')) || 0 : t.value; });
$('memEd').addEventListener('input', e => { const i = e.target.dataset.mi; if (i != null) draft.members[i] = e.target.value; });
$('catEd').addEventListener('click', e => { const b = e.target.closest('[data-rc]'); if (b) { draft.categories.splice(+b.dataset.rc, 1); drawEditors(); } });
$('memEd').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { draft.members.splice(+b.dataset.rm, 1); drawEditors(); } });
$('addCat').addEventListener('click', () => { draft.categories.push({name: '', budget: 0, spending: true, was: ''}); drawEditors(); $('catEd').lastElementChild.querySelector('input').focus(); });
$('addMem').addEventListener('click', () => { draft.members.push(''); drawEditors(); $('memEd').lastElementChild.querySelector('input').focus(); });
$('saveSet').addEventListener('click', async () => {
  $('saveSet').disabled = true; $('setMsg').textContent = 'Saving…';
  try {
    const out = await api('settings', draft);
    if (data) data.settings = out.settings;
    $('setMsg').textContent = 'Saved for the whole family.'; draft = null; renderSettings(); load(true);
  } catch (e) { $('setMsg').textContent = 'Not saved: ' + e.message; }
  $('saveSet').disabled = false;
});
$('me').addEventListener('change', () => { me = $('me').value; store.set('fs-me', me); addPick.who = me; });
$('shareSetup').addEventListener('click', async () => {
  const link = location.origin + location.pathname + '#connect=' + encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify(conn)))));
  try {
    if (navigator.share) await navigator.share({title: 'Family Spending setup', text: 'Open this on your phone to connect the family spending app. It contains our passcode, so only send it to family.', url: link});
    else { await navigator.clipboard.writeText(link); toast('Setup link copied. It holds the passcode, so only send it to family.'); }
  } catch (e) { if (e.name !== 'AbortError') toast('Could not share: ' + e.message); }
});
$('disconnect').addEventListener('click', () => {
  if ($('disconnect').dataset.armed !== '1') { $('disconnect').dataset.armed = '1'; $('disconnect').textContent = 'Tap again to disconnect'; return; }
  store.del('fs-conn'); Object.keys(localStorage).filter(k => k.startsWith('fs-cache-')).forEach(k => store.del(k));
  conn = null; data = null; $('disconnect').dataset.armed = ''; $('disconnect').textContent = 'Disconnect this phone'; show('connect');
});

/* ---------- connect ---------- */
$('connForm').addEventListener('submit', async e => {
  e.preventDefault();
  const url = $('cUrl').value.trim(), key = $('cKey').value;
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) { $('cMsg').textContent = 'That doesn\'t look like a web app URL. It starts with https://script.google.com/macros/s/ and ends with /exec.'; return; }
  $('cGo').disabled = true; $('cMsg').textContent = 'Checking…';
  const old = conn; conn = {url, key};
  try { await api('ping'); store.set('fs-conn', conn); $('cMsg').textContent = ''; $('connForm').reset(); show('inbox'); load(); }
  catch (err) { conn = old; $('cMsg').textContent = err.message; }
  $('cGo').disabled = false;
});

/* ---------- navigation ---------- */
function show(v) {
  if (v !== 'connect' && !conn) v = 'connect';
  view = v;
  for (const s of document.querySelectorAll('.view')) s.hidden = s.id !== 'v-' + v;
  for (const b of document.querySelectorAll('#tabs button')) { if (b.dataset.v === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
  $('tabs').hidden = v === 'connect'; $('top').hidden = v === 'connect';
  if (v === 'set') renderSettings();
  if (v === 'add') { if (!$('aDate').value) $('aDate').value = today(); renderAddChips(); }
  scrollTo(0, 0);
}
$('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { draft = null; show(b.dataset.v); } });
$('prev').addEventListener('click', () => { month = shift(month, -1); load(); });
$('next').addEventListener('click', () => { month = shift(month, 1); load(); });
$('sync').addEventListener('click', () => load());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && conn && !loading) load(true); });

$('aDate').value = today();
show(conn ? 'inbox' : 'connect');
if (conn) load();
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
