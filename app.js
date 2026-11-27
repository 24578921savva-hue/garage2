import { auth, db, signInWithEmailAndPassword, onAuthStateChanged, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, onSnapshot, query, where, writeBatch } from './db.js';

// ============ ГЛОБАЛЬНЫЕ ДАННЫЕ ============
let DB = { garages: [], boxes: [], items: [], history: [] };
const ZONES = [
  {id:0, name:'0 — Прочее'},{id:1, name:'1 — Левая стена, ближе к входу'},
  {id:2, name:'2 — Левая стена, дальше от входа'},{id:3, name:'3 — Левая часть задней стены'},
  {id:4, name:'4 — Правая часть задней стены'},{id:5, name:'5 — Правая стена, дальше от входа'},
  {id:6, name:'6 — Правая стена, ближе к входу'}
];

let uiState = { search:'', sort:'num', filterGarage:'', filterZone:'', listMode:'items', listGroup:'flat' };
const app = document.getElementById('app');
let unsubscribe = [];

// Локальные настройки (тема, фон)
const LOCAL_SETTINGS_KEY = 'garage_local_settings_v1';
let localSettings = loadLocalSettings();
function loadLocalSettings(){ try{ const s = localStorage.getItem(LOCAL_SETTINGS_KEY); if(s) return JSON.parse(s); }catch(e){} return {theme:'system', bg:null}; }
function saveLocalSettings(){ localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(localSettings)); }

// ============ УТИЛИТЫ ============
function uid(){ return Date.now().toString(36)+Math.random().toString(36).slice(2,7); }
function now(){ return Date.now(); }
function escapeHtml(s){ return (s||'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function garageLabel(g){ return g ? (g.num+' гараж') : ''; }
function fmtDate(ts){ const d = new Date(ts); return d.toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'}); }
function toast(msg){ const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(()=>t.classList.remove('show'), 2500); }
function applyTheme(){ let t = localSettings.theme; if(t==='system') t = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark':'light'; document.documentElement.setAttribute('data-theme', t); if(localSettings.bg){ document.body.classList.add('has-bg'); document.body.style.backgroundImage = `url(${localSettings.bg})`; } else{ document.body.classList.remove('has-bg'); document.body.style.backgroundImage = ''; } }
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

function levenshtein(a,b){
  a=a.toLowerCase(); b=b.toLowerCase(); const m=a.length, n=b.length;
  if(!m) return n; if(!n) return m;
  const dp = Array.from({length:m+1}, (_,i)=>[i,...Array(n).fill(0)]);
  for(let j=0;j<=n;j++) dp[0][j]=j;
  for(let i=1;i<=m;i++) for(let j=1;j<=n;j++) dp[i][j] = Math.min(dp[i-1][j]+1, dp[i][j-1]+1, dp[i-1][j-1]+(a[i-1]===b[j-1]?0:1));
  return dp[m][n];
}
function fuzzyMatch(haystack, needle){
  haystack = (haystack||'').toLowerCase(); needle = (needle||'').toLowerCase().trim();
  if(!needle) return true; if(haystack.includes(needle)) return true;
  const words = needle.split(/\s+/);
  return words.every(w=>{ if(haystack.includes(w)) return true; const parts = haystack.split(/\s+/); return parts.some(p=> p.length>2 && levenshtein(p,w) <= Math.max(1, Math.floor(w.length/3))); });
}

// ============ АВТОРИЗАЦИЯ ============
document.getElementById('loginScreen').classList.remove('hidden');
window.doLogin = async function() {
  const email = document.getElementById('loginEmail').value.trim();
  const pass = document.getElementById('loginPassword').value;
  const errDiv = document.getElementById('loginError');
  errDiv.textContent = 'Вход...';
  try {
    await signInWithEmailAndPassword(auth, email, pass);
    errDiv.textContent = '';
  } catch(e) {
    errDiv.textContent = 'Ошибка: ' + (e.code === 'auth/invalid-credential' ? 'Неверный email или пароль' : e.message);
  }
};

onAuthStateChanged(auth, user => {
  if(user) {
    document.getElementById('loginScreen').classList.add('hidden');
    initRealtime();
  } else {
    document.getElementById('loginScreen').classList.remove('hidden');
    unsubscribe.forEach(fn => fn());
    unsubscribe = [];
  }
});

// ============ СИНХРОНИЗАЦИЯ ============
function initRealtime() {
  unsubscribe.forEach(fn => fn());
  unsubscribe = [];

  const unG = onSnapshot(collection(db, 'garages'), snap => {
    DB.garages = snap.docs.map(d => ({id: d.id, ...d.data()}));
    render();
  });
  const unB = onSnapshot(collection(db, 'boxes'), snap => {
    DB.boxes = snap.docs.map(d => ({id: d.id, ...d.data()}));
    render();
  });
  const unI = onSnapshot(collection(db, 'items'), snap => {
    DB.items = snap.docs.map(d => ({id: d.id, ...d.data()}));
    render();
  });
  const unH = onSnapshot(collection(db, 'history'), snap => {
    DB.history = snap.docs.map(d => ({id: d.id, ...d.data()})).sort((a,b)=>b.ts-a.ts);
  });
  unsubscribe.push(unG, unB, unI, unH);
}

// ============ CRUD ============
async function logHistory(action, text) {
  await addDoc(collection(db, 'history'), {action, text, ts: now()});
}
async function addGarageDB(num, note) {
  const id = uid();
  await setDoc(doc(db, 'garages', id), {num, note, name: num+' гараж'});
  logHistory('Создан', `Гараж ${num}`);
  return id;
}
async function delGarageDB(id) {
  const g = DB.garages.find(x=>x.id===id);
  const boxes = DB.boxes.filter(b=>b.garageId===id);
  for(const b of boxes) {
    const items = DB.items.filter(i=>i.boxId===b.id);
    for(const it of items) await deleteDoc(doc(db, 'items', it.id));
    await deleteDoc(doc(db, 'boxes', b.id));
  }
  await deleteDoc(doc(db, 'garages', id));
  logHistory('Удалён', `Гараж ${g.num}`);
}
async function saveBoxDB(id, data) {
  if(id) {
    await updateDoc(doc(db, 'boxes', id), {...data, updatedAt: now()});
    logHistory('Изменена', `Коробка ${data.num}`);
  } else {
    const newId = uid();
    await setDoc(doc(db, 'boxes', newId), {...data, id: newId, photos: data.photos||[], favorite: false, createdAt: now(), updatedAt: now()});
    logHistory('Создана', `Коробка ${data.num}`);
    return newId;
  }
}
async function delBoxDB(id) {
  const b = DB.boxes.find(x=>x.id===id);
  const items = DB.items.filter(i=>i.boxId===id);
  for(const it of items) await deleteDoc(doc(db, 'items', it.id));
  await deleteDoc(doc(db, 'boxes', id));
  logHistory('Удалена', `Коробка ${b.num}`);
}
async function addItemDB(boxId, text) {
  const id = uid();
  await setDoc(doc(db, 'items', id), {boxId, text, createdAt: now()});
  logHistory('Добавлено', text.slice(0,60));
}
async function delItemDB(id) {
  const it = DB.items.find(x=>x.id===id);
  await deleteDoc(doc(db, 'items', id));
  logHistory('Удалено', it.text.slice(0,60));
}

// ============ ФОТО (В BASE64) ============
async function uploadPhoto(boxId, file) {
  return new Promise((resolve, reject) => {
    compressImage(file, 1000, 0.7, (dataUrl) => {
      resolve({url: dataUrl});
    });
  });
}

// ============ UI РЕНДЕР ============
function render(){
  const h = location.hash.replace(/^#/, '') || '/'; const parts = h.split('/').filter(Boolean);
  if(parts[0]==='garage' && parts[1]) return renderGarage(parts[1]);
  if(parts[0]==='box' && parts[1]) return renderBox(parts[1]);
  if(parts[0]==='list') return renderList();
  if(parts[0]==='gallery') return renderGallery();
  if(parts[0]==='favorites') return renderFavorites();
  if(parts[0]==='settings') return renderSettings();
  if(parts[0]==='history') return renderHistory();
  if(parts[0]==='qr') return renderQR();
  if(parts[0]==='import') return renderImport();
  return renderHome();
}

function header(title, backHash, extra=''){
  return `<header>${backHash ? `<button class="icon-btn" onclick="navigate('${backHash}')">‹</button>` : `<button class="icon-btn" onclick="openDrawer()">☰</button>`}<h1>${escapeHtml(title)}</h1>${extra}<button class="icon-btn" onclick="navigate('/settings')">⚙</button></header>`;
}
function drawerHtml(){
  return `<div class="drawer" id="drawer"><h2>Гараж</h2>
    <button class="drawer-item" onclick="navigate('/list');closeDrawer()"><span class="ico">📋</span> Общий список</button>
    <button class="drawer-item" onclick="navigate('/gallery');closeDrawer()"><span class="ico">🖼</span> Галерея фото</button>
    <button class="drawer-item" onclick="navigate('/qr');closeDrawer()"><span class="ico">▦</span> QR-коды</button>
    <button class="drawer-item" onclick="navigate('/history');closeDrawer()"><span class="ico">🕓</span> История</button>
    <div class="drawer-divider"></div>
    <button class="drawer-item" onclick="navigate('/favorites');closeDrawer()"><span class="ico">★</span> Избранное</button>
    <button class="drawer-item" onclick="navigate('/settings');closeDrawer()"><span class="ico">⚙</span> Настройки</button>
    <button class="drawer-item" onclick="navigate('/import');closeDrawer()"><span class="ico">⬆</span> Массовый импорт</button></div>`;
}
function openDrawer(){ if(!document.getElementById('drawer')){ const d = document.createElement('div'); d.innerHTML = drawerHtml(); document.body.appendChild(d.firstElementChild); } document.getElementById('drawer').classList.add('show'); document.getElementById('drawerOverlay').classList.add('show'); }
function closeDrawer(){ const d = document.getElementById('drawer'); if(d) d.classList.remove('show'); document.getElementById('drawerOverlay').classList.remove('show'); }

function renderHome(){
  let html = header('Гараж');
  html += `<main><input class="search" placeholder="Поиск вещей и коробок…" value="${escapeHtml(uiState.search)}" oninput="uiState.search=this.value; if(this.value.length>0) navigate('/list'); else render()">
    <div class="row"><button class="btn ghost" onclick="navigate('/favorites')">★ Избранное</button><button class="btn ghost" onclick="openScanner()">▣ Сканер QR</button></div>
    <div class="section-title">Гаражи</div>`;
  DB.garages.sort((a,b)=>a.num-b.num).forEach(g=>{
    const cnt = DB.boxes.filter(b=>b.garageId===g.id).length;
    html += `<div class="card" onclick="navigate('/garage/${g.id}')"><div class="main"><div class="title">${garageLabel(g)}${g.note?' — '+escapeHtml(g.note):''}</div><div class="sub">${cnt} коробок</div></div><div class="arrow">›</div></div>`;
  });
  html += `<button class="btn ghost" style="width:100%;margin-top:8px" onclick="openGarageModal(null)">+ Новый гараж</button></main><button class="fab" onclick="openBoxModal(null)">+</button>`;
  app.innerHTML = html;
}

function renderGarage(garageId){
  const g = DB.garages.find(x=>x.id==garageId); if(!g){ navigate('/'); return; }
  let html = header(garageLabel(g), '/', `<button class="icon-btn" onclick="openGarageModal('${g.id}')">✎</button>`);
  const boxes = DB.boxes.filter(b=>b.garageId==g.id);
  html += `<main><div class="toolbar"><div class="chip ${uiState.sort==='num'?'active':''}" onclick="uiState.sort='num';render()">По номерам</div><div class="chip ${uiState.sort==='zone'?'active':''}" onclick="uiState.sort='zone';render()">По зонам</div></div>`;
  if(!boxes.length) html += `<div class="empty">Пока нет коробок в этом гараже</div>`;
  if(uiState.sort==='zone'){
    ZONES.forEach(z=>{ const zb = boxes.filter(b=>b.zoneId===z.id).sort((a,b)=>a.num-b.num); if(!zb.length) return; html += `<div class="section-title">${escapeHtml(z.name)}</div>`; zb.forEach(b=> html += boxCard(b)); });
  }else{ boxes.sort((a,b)=>a.num-b.num).forEach(b=> html += boxCard(b)); }
  html += `</main><button class="fab" onclick="openBoxModal(null, '${g.id}')">+</button>`;
  app.innerHTML = html;
}

function boxCard(b){
  const g = DB.garages.find(x=>x.id===b.garageId); const itemCnt = DB.items.filter(i=>i.boxId===b.id).length;
  return `<div class="card" onclick="navigate('/box/${b.id}')"><div class="main"><div class="title">${b.num}${b.name?'. '+escapeHtml(b.name):''} ${b.favorite?'<span class="fav-star">★</span>':''}</div><div class="sub">${garageLabel(g)} • ${itemCnt} вещей</div></div><div class="arrow">›</div></div>`;
}

function renderBox(boxId){
  const b = DB.boxes.find(x=>x.id===boxId); if(!b){ navigate('/'); return; }
  const g = DB.garages.find(x=>x.id===b.garageId); const items = DB.items.filter(i=>i.boxId===b.id);
  let html = header(`${b.num}${b.name?'. '+b.name:''}`, b.garageId? `/garage/${b.garageId}` : '/', `<button class="icon-btn" onclick="toggleFav('${b.id}')">${b.favorite?'★':'☆'}</button>`);
  html += `<main><div class="card" style="cursor:default"><div class="main"><div class="title" style="font-size:15px">Гараж</div><div class="sub" style="font-size:14px">${garageLabel(g)} • Зона ${b.zoneId}</div></div></div><div class="section-title">Фото содержимого</div>`;
  if(b.photos && b.photos.length){ html += `<div class="photo-grid">`; b.photos.forEach((p,i)=> html += `<img src="${p.url}" onclick="openViewer('${b.id}',${i})">`); html += `</div>`; }
  else{ html += `<div class="empty" style="padding:16px">Нет фото</div>`; }
  html += `<div class="photo-actions"><button class="btn ghost" onclick="addPhoto('${b.id}')">📷 Добавить фото (${b.photos?b.photos.length:0}/3)</button></div>
  <div class="section-title">Информация</div><div class="card" style="cursor:default; display:block">
    <div class="info-row"><span class="k">Заметка</span><span>${b.note?escapeHtml(b.note):'—'}</span></div>
    <div class="info-row"><span class="k">Изменена</span><span>${fmtDate(b.updatedAt||now())}</span></div></div>
  <div class="section-title">Вещи (${items.length})</div>`;
  if(!items.length) html += `<div class="empty">Список пуст</div>`;
  items.forEach(it=>{ html += `<div class="list-item"><div class="main">${escapeHtml(it.text)}</div><button class="del" onclick="delItem('${it.id}')">✕</button></div>`; });
  html += `<button class="btn ghost" style="width:100%;margin-top:8px" onclick="addItem('${b.id}')">+ Добавить вещь</button>
  <div class="row" style="margin-top:18px"><button class="btn" onclick="openBoxModal('${b.id}')">✎ Редактировать</button><button class="btn ghost" onclick="generateBoxStickerPDF('${b.id}')">▦ PDF-наклейка</button><button class="btn danger" onclick="delBox('${b.id}')">Удалить</button></div></main>`;
  app.innerHTML = html;
}
function toggleFav(id){ const b = DB.boxes.find(x=>x.id===id); if(!b) return; updateDoc(doc(db, 'boxes', id), {favorite: !b.favorite, updatedAt: now()}); render(); }

function renderList(){
  let html = header('Общий список', '/');
  html += `<main><input class="search" id="q" placeholder="Поиск…" value="${escapeHtml(uiState.search)}" oninput="uiState.search=this.value; renderListResults()">
    <div class="toolbar">
      <select onchange="uiState.filterGarage=this.value;renderListResults()"><option value="">Все гаражи</option>${DB.garages.map(g=>`<option value="${g.id}" ${uiState.filterGarage==g.id?'selected':''}>${garageLabel(g)}</option>`).join('')}</select>
    </div>
    <div class="row" style="margin-bottom:8px">
      <div class="chip ${uiState.listMode==='items'?'active':''}" onclick="uiState.listMode='items';renderList()">📦 Предметы</div>
      <div class="chip ${uiState.listMode==='boxes'?'active':''}" onclick="uiState.listMode='boxes';renderList()">🗃 Коробки</div>
    </div>
    <div id="results"></div></main>`;
  app.innerHTML = html; renderListResults();
}
function renderListResults(){
  const res = document.getElementById('results'); if(!res) return;
  const q = uiState.search, fG = uiState.filterGarage, mode = uiState.listMode;
  let boxes = DB.boxes.filter(b=> (!fG || String(b.garageId)===String(fG)) );
  let items = DB.items.filter(it=>{ const b = DB.boxes.find(x=>x.id===it.boxId); if(!b) return false; if(fG && String(b.garageId)!==String(fG)) return false; return true; });
  if(q){ boxes = boxes.filter(b=> fuzzyMatch(b.num+' '+b.name, q)); items = items.filter(it=> fuzzyMatch(it.text, q)); }
  let html = '';
  if(mode==='items'){
    if(!items.length) html = `<div class="empty">Ничего не найдено</div>`;
    else{ items.forEach(it=>{ const b=DB.boxes.find(x=>x.id===it.boxId); if(b) html += resultItem(it,b); }); }
  }else{
    if(!boxes.length) html = `<div class="empty">Ничего не найдено</div>`;
    else{ boxes.sort((a,b)=>a.num-b.num).forEach(b=> html += resultBox(b)); }
  }
  res.innerHTML = html;
}
function resultItem(it, b){ const g = DB.garages.find(x=>x.id===b.garageId); return `<div class="card" onclick="navigate('/box/${b.id}')"><div class="main"><div class="title">${escapeHtml(it.text)}</div><div class="sub">${garageLabel(g)}/${b.num}${b.name?'/'+escapeHtml(b.name):''}</div></div><div class="arrow">›</div></div>`; }
function resultBox(b){ const g = DB.garages.find(x=>x.id===b.garageId); const cnt = DB.items.filter(i=>i.boxId===b.id).length; return `<div class="card" onclick="navigate('/box/${b.id}')"><div class="main"><div class="title">${b.num}${b.name?'. '+escapeHtml(b.name):''} ${b.favorite?'★':''}</div><div class="sub">${garageLabel(g)} • ${cnt} вещей</div></div><div class="arrow">›</div></div>`; }

function renderFavorites(){ let html = header('Избранное', '/'); const fav = DB.boxes.filter(b=>b.favorite).sort((a,b)=>a.num-b.num); html += `<main>`; if(!fav.length) html += `<div class="empty">Нет избранных коробок</div>`; fav.forEach(b=> html += boxCard(b)); html += `</main>`; app.innerHTML = html; }
function renderHistory(){ let html = header('История', '/'); html += `<main>`; if(!DB.history.length) html += `<div class="empty">История пуста</div>`; DB.history.forEach(h=>{ html += `<div class="card" style="cursor:default; display:block"><div class="title" style="font-size:14px">${escapeHtml(h.text)}</div><div class="sub">${escapeHtml(h.action)} • ${fmtDate(h.ts)}</div></div>`; }); html += `</main>`; app.innerHTML = html; }

function renderSettings(){
  let html = header('Настройки', '/');
  html += `<main>
    <div class="section-title">Тема</div><div class="card" style="cursor:default; display:block">
      <div class="row"><div class="chip ${localSettings.theme==='system'?'active':''}" onclick="setTheme('system')">Система</div><div class="chip ${localSettings.theme==='light'?'active':''}" onclick="setTheme('light')">Светлая</div><div class="chip ${localSettings.theme==='dark'?'active':''}" onclick="setTheme('dark')">Тёмная</div></div>
      <div class="row"><div class="chip ${localSettings.theme==='neon-red'?'active':''}" onclick="setTheme('neon-red')">Неон-красная</div><div class="chip ${localSettings.theme==='acid-pink'?'active':''}" onclick="setTheme('acid-pink')">Кислотная</div></div>
    </div>
    <div class="section-title">Фон</div><div class="card" style="cursor:default; display:block"><button class="btn ghost" onclick="pickBg()">🖼 Загрузить фон</button>${localSettings.bg?'<button class="btn danger" style="margin-left:8px" onclick="clearBg()">Убрать</button>':''}</div>
    <div class="section-title">Данные</div><div class="card" style="cursor:default; display:block">
      <div class="info-row"><span class="k">Гаражей</span><span>${DB.garages.length}</span></div>
      <div class="info-row"><span class="k">Коробок</span><span>${DB.boxes.length}</span></div>
      <div class="info-row"><span class="k">Вещей</span><span>${DB.items.length}</span></div>
    </div></main>`;
  app.innerHTML = html;
}
window.setTheme = function(t){ localSettings.theme=t; saveLocalSettings(); applyTheme(); render(); };
window.pickBg = function(){ const inp = document.createElement('input'); inp.type='file'; inp.accept='image/*'; inp.onchange = e=>{ const f = e.target.files[0]; if(!f) return; const r = new FileReader(); r.onload = ()=>{ localSettings.bg = r.result; saveLocalSettings(); applyTheme(); render(); toast('Фон установлен'); }; r.readAsDataURL(f); }; inp.click(); };
window.clearBg = function(){ localSettings.bg=null; saveLocalSettings(); applyTheme(); render(); };

function renderGallery(){
  const photos = []; DB.boxes.forEach(b=>{ (b.photos||[]).forEach((p,i)=> photos.push({boxId:b.id, idx:i, src:p.url, num:b.num, name:b.name})); });
  let html = header('Галерея', '/'); html += `<main>`;
  if(!photos.length){ html += `<div class="empty">Пока нет фото</div>`; } else { html += `<div class="gallery-grid">`; photos.forEach((p,i)=>{ html += `<div class="item" onclick="openGalleryViewer(${i})"><img src="${p.src}"><div class="lab">${p.num}</div></div>`; }); html += `</div>`; }
  html += `</main>`; app.innerHTML = html; window._galleryPhotos = photos;
}

window.openGalleryViewer = function(startIdx){
  const photos = window._galleryPhotos || []; let cur = startIdx; let scale = 1, lastDist = 0;
  function show(){
    const v = document.getElementById('galleryViewer'); const p = photos[cur];
    v.innerHTML = `<div class="viewer"><button class="close" onclick="document.getElementById('galleryViewer').remove()">×</button>${photos.length>1?'<button class="nav prev" onclick="galleryNav(-1)">‹</button>':''}<img id="gvImg" src="${p.src}" style="transform:scale(${scale})">${photos.length>1?'<button class="nav next" onclick="galleryNav(1)">›</button>':''}<div class="bottom"><button class="btn" onclick="navigate('/box/${p.boxId}');document.getElementById('galleryViewer').remove()">→ К коробке ${p.num}</button><button class="btn ghost" onclick="replacePhoto('${p.boxId}',${p.idx})">↻ Заменить</button></div></div>`;
    const img = document.getElementById('gvImg');
    img.addEventListener('touchstart', e=>{ if(e.touches.length===2){ lastDist = Math.hypot(e.touches[0].clientX-e.touches[1].clientX, e.touches[0].clientY-e.touches[1].clientY); } }, {passive:true});
    img.addEventListener('touchmove', e=>{ if(e.touches.length===2){ const dist = Math.hypot(e.touches[0].clientX-e.touches[1].clientX, e.touches[0].clientY-e.touches[1].clientY); if(lastDist){ scale = Math.min(5, Math.max(1, scale * dist/lastDist)); img.style.transform=`scale(${scale})`; } lastDist = dist; } }, {passive:true});
  }
  window.galleryNav = d=>{ cur = (cur+d+photos.length)%photos.length; scale=1; show(); };
  const div = document.createElement('div'); div.id = 'galleryViewer'; document.body.appendChild(div); show();
};

window.replacePhoto = function(boxId, idx){
  const b = DB.boxes.find(x=>x.id===boxId); if(!b) return;
  const inp = document.createElement('input'); inp.type='file'; inp.accept='image/*';
  inp.onchange = async e=>{ 
    const f = e.target.files[0]; if(!f) return; 
    toast('Загрузка...');
    try {
      const newPhoto = await uploadPhoto(boxId, f);
      b.photos[idx] = newPhoto;
      await updateDoc(doc(db, 'boxes', boxId), {photos: b.photos, updatedAt: now()});
      logHistory('Фото', `Коробка ${b.num}: заменено фото`); toast('Фото заменено'); document.getElementById('galleryViewer')?.remove(); render();
    } catch(err) { toast('Ошибка загрузки'); }
  };
  inp.click();
};

function openGarageModal(garageId){
  const g = garageId ? DB.garages.find(x=>x.id==garageId) : null; const isNew = !g;
  const html = `<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal"><h2>${isNew?'Новый гараж':'Редактировать гараж'}</h2><label>Номер гаража</label><input type="number" id="gNum" value="${g?g.num:''}" placeholder="например: 344"><label>Заметка</label><textarea id="gNote" rows="2" placeholder="например: у дороги">${g?escapeHtml(g.note||''):''}</textarea><div class="row" style="margin-top:10px"><button class="btn" id="saveGarageBtn" onclick="saveGarage('${garageId||''}')">Сохранить</button>${g?`<button class="btn danger" onclick="delGarage('${g.id}')">Удалить</button>`:''}<button class="btn ghost" onclick="closeModal()">Отмена</button></div></div></div>`;
  const div = document.createElement('div'); div.id='modalRoot'; div.innerHTML = html; document.body.appendChild(div);
}
window.saveGarage = async function(garageId){
  const num = +document.getElementById('gNum').value; const note = document.getElementById('gNote').value.trim();
  if(!num){ toast('Введите номер'); return; }
  const dup = DB.garages.find(g=>g.num===num && g.id!=garageId); if(dup){ toast('Гараж с номером '+num+' уже есть'); return; }
  
  // Блокируем кнопку, чтобы не было дублей
  const btn = document.getElementById('saveGarageBtn');
  if(btn) { btn.disabled = true; btn.textContent = 'Сохранение...'; }

  if(garageId){ await updateDoc(doc(db, 'garages', garageId), {num, note, name: num+' гараж'}); logHistory('Изменён', `Гараж ${num}`); closeModal(); toast('Сохранено'); }
  else{ await addGarageDB(num, note); closeModal(); toast('Гараж создан'); }
  render(); // Принудительно обновляем экран
};
window.delGarage = async function(id){
  const g = DB.garages.find(x=>x.id==id); if(!g) return;
  const cnt = DB.boxes.filter(b=>b.garageId==id).length; if(cnt && !confirm(`В гараже ${g.num} есть ${cnt} коробок. Удалить всё?`)) return;
  await delGarageDB(id); closeModal(); navigate('/'); toast('Удалено');
};

function openBoxModal(boxId, garageId){
  const b = boxId ? DB.boxes.find(x=>x.id===boxId) : null;
  const zonesOptions = ZONES.map(z=>`<option value="${z.id}" ${b&&b.zoneId===z.id?'selected':''}>${escapeHtml(z.name)}</option>`).join('');
  const garagesOptions = DB.garages.sort((a,b)=>a.num-b.num).map(g=>`<option value="${g.id}" ${((b&&b.garageId===g.id)||(!b&&garageId===g.id))?'selected':''}>${garageLabel(g)}</option>`).join('');
  const html = `<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal"><h2>${!b?'Новая коробка':'Редактировать'}</h2><label>Гараж</label><select id="mGarage">${garagesOptions}</select><label>Зона</label><select id="mZone">${zonesOptions}</select><label>Номер (уникальный)</label><input type="number" id="mNum" value="${b?b.num:''}" placeholder="например 277"><label>Название (необязательно)</label><input type="text" id="mName" value="${b?escapeHtml(b.name||''):''}" placeholder="например Электрика"><label>Краткая заметка</label><textarea id="mNote" rows="2" placeholder="хрупкое">${b?escapeHtml(b.note||''):''}</textarea><div class="row" style="margin-top:10px"><button class="btn" id="saveBoxBtn" onclick="saveBox('${boxId||''}')">Сохранить</button><button class="btn ghost" onclick="closeModal()">Отмена</button></div></div></div>`;
  const div = document.createElement('div'); div.id='modalRoot'; div.innerHTML = html; document.body.appendChild(div);
}
window.closeModal = function(){ const m=document.getElementById('modalRoot'); if(m) m.remove(); };
window.saveBox = async function(boxId){
  const garageId = document.getElementById('mGarage').value; const zoneId = +document.getElementById('mZone').value; const num = +document.getElementById('mNum').value; const name = document.getElementById('mName').value.trim(); const note = document.getElementById('mNote').value.trim();
  if(!num){ toast('Введите номер'); return; }
  const dup = DB.boxes.find(b=>b.num===num && b.id!==boxId); if(dup){ toast('Номер '+num+' уже существует. Переименуйте другую коробку.'); return; }

  // Блокируем кнопку
  const btn = document.getElementById('saveBoxBtn');
  if(btn) { btn.disabled = true; btn.textContent = 'Сохранение...'; }

  if(boxId){ await saveBoxDB(boxId, {garageId, zoneId, num, name, note}); closeModal(); toast('Сохранено'); }
  else{ const newId = await saveBoxDB(null, {garageId, zoneId, num, name, note}); closeModal(); toast('Коробка создана'); navigate(`/box/${newId}`); }
  render(); // Принудительно обновляем
};
window.delBox = async function(id){
  const b = DB.boxes.find(x=>x.id===id); if(!b) return; if(!confirm('Удалить коробку '+b.num+'?')) return;
  await delBoxDB(id); navigate('/'); toast('Удалено');
};
window.addItem = async function(boxId){
  const text = prompt('Описание вещи:'); if(!text || !text.trim()) return;
  await addItemDB(boxId, text.trim()); render(); toast('Добавлено');
};
window.delItem = async function(id){
  const it = DB.items.find(x=>x.id===id); if(!it) return; if(!confirm('Удалить вещь?')) return;
  await delItemDB(id); render();
};
window.addPhoto = function(boxId){
  const b = DB.boxes.find(x=>x.id===boxId); if(!b) return; if((b.photos||[]).length >= 3){ toast('Максимум 3 фото'); return; }
  const inp = document.createElement('input'); inp.type='file'; inp.accept='image/*';
  inp.onchange = async e=>{ 
    const f = e.target.files[0]; if(!f) return; 
    toast('Сжатие и загрузка...');
    try {
      const newPhoto = await uploadPhoto(boxId, f);
      b.photos = b.photos||[]; b.photos.push(newPhoto);
      await updateDoc(doc(db, 'boxes', boxId), {photos: b.photos, updatedAt: now()});
      logHistory('Фото', `Коробка ${b.num}: добавлено`); render(); toast('Фото добавлено');
    } catch(err) { toast('Ошибка загрузки фото'); }
  };
  inp.click();
};
window.compressImage = function(file, maxSize, quality, cb){
  const reader = new FileReader(); reader.onload = ev=>{ const img = new Image(); img.onload = ()=>{ let {width, height} = img; if(width>height && width>maxSize){ height = height*maxSize/width; width = maxSize; } else if(height>maxSize){ width = width*maxSize/height; height = maxSize; } const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; canvas.getContext('2d').drawImage(img, 0, 0, width, height); cb(canvas.toDataURL('image/jpeg', quality)); }; img.src = ev.target.result; }; reader.readAsDataURL(file);
};
window.openViewer = function(boxId, idx){
  const b = DB.boxes.find(x=>x.id===boxId); if(!b) return; const photos = b.photos || []; let cur = idx;
  function show(){ const v = document.getElementById('viewerRoot'); v.innerHTML = `<div class="viewer"><button class="close" onclick="document.getElementById('viewerRoot').remove()">×</button>${photos.length>1?'<button class="nav prev" onclick="viewerNav(-1)">‹</button>':''}<img src="${photos[cur].url}">${photos.length>1?'<button class="nav next" onclick="viewerNav(1)">›</button>':''}</div>`; }
  window.viewerNav = d=>{ cur = (cur+d+photos.length)%photos.length; show(); };
  const div = document.createElement('div'); div.id = 'viewerRoot'; document.body.appendChild(div); show();
};

function renderQR(){
  let html = header('QR-коды', '/');
  html += `<main>
    <div class="section-title">Считывание</div><div class="card" style="cursor:default; display:block"><button class="btn" onclick="openScanner()">▣ Сканировать QR</button><button class="btn ghost" style="margin-left:8px" onclick="manualScan()"># Ввести номер</button></div>
    <div class="section-title">Генерация наклейки</div><div class="card" style="cursor:default; display:block"><p style="color:var(--muted);font-size:14px;margin-top:0">PDF-наклейка для конкретной коробки.</p><button class="btn" onclick="askBoxAndGenerate()">▦ Сгенерировать</button></div>
    <div class="section-title">Все наклейки</div><div class="card" style="cursor:default; display:block"><p style="color:var(--muted);font-size:14px;margin-top:0">PDF-сетка всех коробок.</p><button class="btn ghost" onclick="generateAllStickersPDF()">📄 PDF всех коробок</button></div></main>`;
  app.innerHTML = html;
}
window.askBoxAndGenerate = function(){ const num = prompt('Номер коробки для наклейки:'); if(!num) return; const b = DB.boxes.find(x=>String(x.num)===String(num).trim()); if(!b){ toast('Не найдена'); return; } generateBoxStickerPDF(b.id); };
function qrUrlForBox(id){ return location.origin + location.pathname + '#/box/' + id; }

window.generateBoxStickerPDF = async function(boxId){
  const b = DB.boxes.find(x=>x.id===boxId); if(!b) return; toast('Готовим PDF…');
  try{ const { jsPDF } = window.jspdf; const pdf = new jsPDF({unit:'mm', format:'a5'}); const qrCanvas = document.createElement('canvas'); await new Promise((res,rej)=>{ window.QRCode.toCanvas(qrCanvas, qrUrlForBox(b.id), {width: 512, margin: 1}, (err)=>{ if(err) rej(err); else res(); }); }); const imgData = qrCanvas.toDataURL('image/png'); pdf.addImage(imgData, 'PNG', 15, 15, 120, 120); pdf.setFontSize(48); pdf.setTextColor(0,0,0); pdf.text(String(b.num), 75, 155, {align:'center'}); if(b.name){ pdf.setFontSize(14); pdf.text(b.name, 75, 168, {align:'center'}); } pdf.setFontSize(10); pdf.setTextColor(100,100,100); const g = DB.garages.find(x=>x.id===b.garageId); pdf.text(`${garageLabel(g)} / зона ${b.zoneId}`, 75, 178, {align:'center'}); pdf.save(`box_${b.num}.pdf`); toast('PDF сохранён'); }catch(e){ toast('Ошибка: '+e.message); }
};
window.generateAllStickersPDF = async function(){
  toast('Готовим PDF…');
  try{ const { jsPDF } = window.jspdf; const pdf = new jsPDF({unit:'mm', format:'a4'}); const boxes = DB.boxes.slice().sort((a,b)=>a.num-b.num); if(!boxes.length){ toast('Нет коробок'); return; } const cols = 4, rows = 6, marginX = 10, marginY = 12; const cellW = (210 - marginX*2) / cols; const cellH = (297 - marginY*2) / rows; let idx = 0;
    for(const b of boxes){ if(idx>0 && idx % (cols*rows) === 0) pdf.addPage(); const pos = idx % (cols*rows); const cx = marginX + (pos % cols)*cellW; const cy = marginY + Math.floor(pos/cols)*cellH; const qrCanvas = document.createElement('canvas'); await new Promise((res,rej)=>{ window.QRCode.toCanvas(qrCanvas, qrUrlForBox(b.id), {width: 300, margin: 1}, (err)=>{ if(err) rej(err); else res(); }); }); const imgData = qrCanvas.toDataURL('image/png'); const qrSize = Math.min(cellW, cellH) * 0.62; pdf.addImage(imgData, 'PNG', cx + (cellW-qrSize)/2, cy + 4, qrSize, qrSize); pdf.setFontSize(20); pdf.setTextColor(0,0,0); pdf.text(String(b.num), cx + cellW/2, cy + qrSize + 14, {align:'center'}); idx++; }
    pdf.save('garage_qr_all.pdf'); toast('PDF сохранён'); }catch(e){ toast('Ошибка: '+e.message); }
};

window.manualScan = function(){ const num = prompt('Введите номер коробки:'); if(!num) return; const b = DB.boxes.find(x=>String(x.num)===String(num).trim()); if(b) navigate('/box/'+b.id); else toast('Не найдена'); };
window.openScanner = function(){ if('BarcodeDetector' in window){ startCameraScanner(); } else { manualScan(); } };
async function startCameraScanner(){
  try{ const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}}); const div = document.createElement('div'); div.id='scannerRoot'; div.innerHTML = `<div class="viewer" style="background:#000"><video autoplay playsinline style="width:100%;max-height:100%"></video><button class="close" onclick="stopScanner()">×</button><div style="position:absolute;bottom:40px;color:#fff;text-align:center;width:100%">Наведите на QR-код</div></div>`; document.body.appendChild(div); const video = div.querySelector('video'); video.srcObject = stream; const detector = new window.BarcodeDetector({formats:['qr_code']});
    const tick = async ()=>{ if(!document.getElementById('scannerRoot')) return; try{ const codes = await detector.detect(video); if(codes.length){ const url = codes[0].rawValue; const m = url.match(/#\/box\/([^\/]+)/); stopScanner(); if(m) navigate('/box/'+m[1]); else toast('QR не распознан'); return; } }catch(e){} requestAnimationFrame(tick); };
    requestAnimationFrame(tick); window._scannerStream = stream;
  }catch(e){ toast('Нет доступа к камере'); }
}
window.stopScanner = function(){ if(window._scannerStream) window._scannerStream.getTracks().forEach(t=>t.stop()); const s = document.getElementById('scannerRoot'); if(s) s.remove(); };

// ============ CSV ИМПОРТ ============
function renderImport() {
  let html = header('Массовый импорт', '/');
  html += `<main>
    <p style="color:var(--muted); font-size:14px;">Вставьте данные в формате: <b>Номер коробки, Список вещей</b> (каждая коробка с новой строки).<br>Пример:<br><code>57, ТКАНИ ШЕРСТЬ КЛУБКИ<br>58, ИГРУШКИ СОЛДАТИКИ</code></p>
    <textarea id="csvInput" class="csv-input" placeholder="Номер, Вещи..."></textarea>
    <button class="btn" id="importBtn" style="width:100%; margin-top:10px;" onclick="startImport()">Импортировать</button>
  </main>`;
  app.innerHTML = html;
}

window.startImport = async function() {
  const raw = document.getElementById('csvInput').value.trim();
  if (!raw) { toast('Вставьте данные'); return; }
  
  const gNum = prompt('В какой гараж импортировать? (Введите номер гаража, например 344)');
  if (!gNum) return;
  
  // Блокируем кнопку импорта
  const btn = document.getElementById('importBtn');
  if(btn) { btn.disabled = true; btn.textContent = 'Импорт...'; }

  let garage = DB.garages.find(g => String(g.num) === String(gNum).trim());
  let garageId;
  if (!garage) {
    if (confirm(`Гаража ${gNum} нет. Создать?`)) {
      garageId = await addGarageDB(+gNum, '');
    } else { return; }
  } else { garageId = garage.id; }

  const lines = raw.split('\n').filter(l => l.trim().length > 0);
  let success = 0, errors = 0;
  toast('Импорт начат...');

  for (const line of lines) {
    const commaIdx = line.indexOf(',');
    if (commaIdx === -1) { errors++; continue; }
    
    const boxNum = parseInt(line.substring(0, commaIdx).trim());
    const itemsText = line.substring(commaIdx + 1).trim();
    
    if (isNaN(boxNum) || !itemsText) { errors++; continue; }

    const existingBox = DB.boxes.find(b => b.num === boxNum);
    if (existingBox) { errors++; continue; }

    try {
      const boxId = uid();
      await setDoc(doc(db, 'boxes', boxId), {
        id: boxId, num: boxNum, name: '', note: '',
        garageId: garageId, zoneId: 0, photos: [], favorite: false,
        createdAt: now(), updatedAt: now()
      });
      await addItemDB(boxId, itemsText);
      success++;
    } catch (e) { console.error(e); errors++; }
  }
  alert(`Импорт завершен.\nУспешно: ${success}\nОшибок (дубли или неверный формат): ${errors}`);
  navigate('/');
};

// ============ ИНИЦИАЛИЗАЦИЯ ============
window.navigate = function(hash){ location.hash = hash; };
window.addEventListener('hashchange', render);
window.addEventListener('DOMContentLoaded', ()=>{ applyTheme(); render(); registerSW(); });
function registerSW(){ if('serviceWorker' in navigator){ navigator.serviceWorker.register('sw.js').catch(()=>{}); } }

Object.assign(window, {
  navigate, render, uiState, openBoxModal, openGarageModal, closeModal, openDrawer, closeDrawer, renderListResults, startImport
});
