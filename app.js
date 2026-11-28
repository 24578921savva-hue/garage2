import { auth, db, signInWithEmailAndPassword, onAuthStateChanged, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, onSnapshot, query, where, writeBatch } from './db.js';

// ============ ГЛОБАЛЬНЫЕ ДАННЫЕ ============
let DB = { garages: [], boxes: [], items: [], history: [] };
let uiState = { search:'', sort:'num', filterGarage:'', filterZone:'', listMode:'items', listGroup:'flat' };
const app = document.getElementById('app');
let unsubscribe = [];

// Локальные настройки
const LOCAL_SETTINGS_KEY = 'garage_local_settings_v1';
let localSettings = loadLocalSettings();
function loadLocalSettings(){ try{ const s = localStorage.getItem(LOCAL_SETTINGS_KEY); if(s) return JSON.parse(s); }catch(e){} return {theme:'system', bg:null}; }
function saveLocalSettings(){ localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(localSettings)); }

// ============ УТИЛИТЫ ============
function uid(){ return Date.now().toString(36)+Math.random().toString(36).slice(2,7); }
function now(){ return Date.now(); }
function escapeHtml(s){ return (s||'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function fmtDate(ts){ const d = new Date(ts); return d.toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'}); }
function toast(msg){ const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(()=>t.classList.remove('show'), 2500); }

function T(key) {
  const isPirate = localSettings.theme === 'pirate';
  const dict = {
    garage: isPirate ? 'Трюм' : 'Гараж', box: isPirate ? 'Сундук' : 'Коробка',
    item: isPirate ? 'Сокровище' : 'Вещь', zone: isPirate ? 'Остров' : 'Зона',
    boxes: isPirate ? 'Сундуки' : 'Коробки', items: isPirate ? 'Сокровища' : 'Вещи',
    search: isPirate ? 'Искать сокровища…' : 'Поиск…',
    history: isPirate ? 'Хроника' : 'История', gallery: isPirate ? 'Сокровищница' : 'Галерея',
    list: isPirate ? 'Свиток' : 'Общий список', settings: isPirate ? 'Устав' : 'Настройки',
    import: isPirate ? 'Погрузка' : 'Массовый импорт'
  };
  return dict[key] || key;
}

function garageLabel(g){ return g ? (g.num+' '+T('garage').toLowerCase()) : ''; }

function applyTheme(){ 
  let t = localSettings.theme; 
  if(t==='system') t = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark':'light'; 
  document.documentElement.setAttribute('data-theme', t); 
  const isPirate = localSettings.theme === 'pirate';
  const lt = document.getElementById('loginTitle');
  const lb = document.getElementById('loginBtn');
  if(lt) lt.innerText = isPirate ? 'Вход на Корабль' : 'Вход в Гараж';
  if(lb) lb.innerText = isPirate ? 'Поднять якорь' : 'Войти';
  if(localSettings.bg){ document.body.classList.add('has-bg'); document.body.style.backgroundImage = `url(${localSettings.bg})`; } 
  else{ document.body.classList.remove('has-bg'); document.body.style.backgroundImage = ''; } 
}
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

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
    document.activeElement.blur();
  } catch(e) {
    errDiv.textContent = 'Ошибка: ' + (e.code === 'auth/invalid-credential' ? 'Неверный email или пароль' : e.message);
  }
};

onAuthStateChanged(auth, user => {
  if(user) { document.getElementById('loginScreen').classList.add('hidden'); initRealtime(); }
  else { document.getElementById('loginScreen').classList.remove('hidden'); unsubscribe.forEach(fn => fn()); unsubscribe = []; }
});

function initRealtime() {
  unsubscribe.forEach(fn => fn());
  unsubscribe = [];
  const unG = onSnapshot(collection(db, 'garages'), snap => { DB.garages = snap.docs.map(d => ({id: d.id, ...d.data()})); render(); });
  const unB = onSnapshot(collection(db, 'boxes'), snap => { DB.boxes = snap.docs.map(d => ({id: d.id, ...d.data()})); render(); });
  const unI = onSnapshot(collection(db, 'items'), snap => { DB.items = snap.docs.map(d => ({id: d.id, ...d.data()})); render(); });
  const unH = onSnapshot(collection(db, 'history'), snap => { DB.history = snap.docs.map(d => ({id: d.id, ...d.data()})).sort((a,b)=>b.ts-a.ts); });
  unsubscribe.push(unG, unB, unI, unH);
}

// ============ CRUD ============
async function logHistory(action, text) { await addDoc(collection(db, 'history'), {action, text, ts: now()}); }
async function addGarageDB(num, note) { const id = uid(); await setDoc(doc(db, 'garages', id), {num, note, name: num+' '+T('garage').toLowerCase()}); logHistory('Создан', `${T('garage')} ${num}`); return id; }
async function delGarageDB(id) {
  const g = DB.garages.find(x=>x.id===id); const boxes = DB.boxes.filter(b=>b.garageId===id);
  for(const b of boxes) { const items = DB.items.filter(i=>i.boxId===b.id); for(const it of items) await deleteDoc(doc(db, 'items', it.id)); await deleteDoc(doc(db, 'boxes', b.id)); }
  await deleteDoc(doc(db, 'garages', id)); logHistory('Удалён', `${T('garage')} ${g.num}`);
}
async function saveBoxDB(id, data) {
  if(id) { await updateDoc(doc(db, 'boxes', id), {...data, updatedAt: now()}); logHistory('Изменен', `${T('box')} ${data.num}`); }
  else { const newId = uid(); await setDoc(doc(db, 'boxes', newId), {...data, id: newId, photos: data.photos||[], favorite: false, createdAt: now(), updatedAt: now()}); logHistory('Создан', `${T('box')} ${data.num}`); return newId; }
}
async function delBoxDB(id) {
  const b = DB.boxes.find(x=>x.id===id); const items = DB.items.filter(i=>i.boxId===id);
  for(const it of items) await deleteDoc(doc(db, 'items', it.id));
  await deleteDoc(doc(db, 'boxes', id)); logHistory('Удален', `${T('box')} ${b.num}`);
}
async function addItemDB(boxId, text) { const id = uid(); await setDoc(doc(db, 'items', id), {boxId, text, createdAt: now()}); logHistory('Добавлено', text.slice(0,60)); }
async function delItemDB(id) { const it = DB.items.find(x=>x.id===id); await deleteDoc(doc(db, 'items', id)); logHistory('Удалено', it.text.slice(0,60)); }

async function uploadPhoto(boxId, file) { return new Promise((resolve) => { compressImage(file, 1000, 0.7, (dataUrl) => resolve({url: dataUrl})); }); }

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
  return `<div class="drawer" id="drawer"><h2>${localSettings.theme==='pirate'?'Пиратский Трюм':'Гараж'}</h2>
    <button class="drawer-item" onclick="navigate('/list');closeDrawer()"><span class="ico">📋</span> ${T('list')}</button>
    <button class="drawer-item" onclick="navigate('/gallery');closeDrawer()"><span class="ico">🖼</span> ${T('gallery')}</button>
    <button class="drawer-item" onclick="navigate('/qr');closeDrawer()"><span class="ico">${localSettings.theme==='pirate'?'🗺️':'▦'}</span> QR-коды</button>
    <button class="drawer-item" onclick="navigate('/history');closeDrawer()"><span class="ico">🕓</span> ${T('history')}</button>
    <div class="drawer-divider"></div>
    <button class="drawer-item" onclick="navigate('/favorites');closeDrawer()"><span class="ico">★</span> Избранное</button>
    <button class="drawer-item" onclick="navigate('/settings');closeDrawer()"><span class="ico">⚙</span> ${T('settings')}</button>
    <button class="drawer-item" onclick="navigate('/import');closeDrawer()"><span class="ico">⬆</span> ${T('import')}</button></div>`;
}
window.openDrawer = function(){ if(!document.getElementById('drawer')){ const d = document.createElement('div'); d.innerHTML = drawerHtml(); document.body.appendChild(d.firstElementChild); } document.getElementById('drawer').classList.add('show'); document.getElementById('drawerOverlay').classList.add('show'); }
window.closeDrawer = function(){ const d = document.getElementById('drawer'); if(d) d.classList.remove('show'); document.getElementById('drawerOverlay').classList.remove('show'); }

function renderHome(){
  let html = header(localSettings.theme==='pirate'?'Корабль':'Гараж');
  html += `<main>
    <div class="search" onclick="uiState.search='';navigate('/list')" style="color:var(--muted); cursor:text;">${escapeHtml(T('search'))}</div>
    <div class="row"><button class="btn ghost" onclick="navigate('/favorites')">★ Избранное</button><button class="btn ghost" onclick="openScanner()">▣ Сканер</button></div>
    <div class="section-title">${localSettings.theme==='pirate'?'Трюмы':'Гаражи'}</div>`;
  
  DB.garages.sort((a,b)=>a.num-b.num).forEach(g=>{
    const cnt = DB.boxes.filter(b=>b.garageId===g.id).length;
    html += `<div class="card" onclick="navigate('/garage/${g.id}')"><div class="main"><div class="title">${localSettings.theme==='pirate'?'⚓ ':''}${garageLabel(g)}${g.note?' — '+escapeHtml(g.note):''}</div><div class="sub">${cnt} ${T('boxes').toLowerCase()}</div></div><div class="arrow">›</div></div>`;
  });
  html += `<button class="btn ghost" style="width:100%;margin-top:8px" onclick="openGarageModal(null)">+ Новый</button></main><button class="fab" onclick="openBoxModal(null)">+</button>`;
  app.innerHTML = html;
}

function renderGarage(garageId){
  const g = DB.garages.find(x=>x.id==garageId); if(!g){ navigate('/'); return; }
  let html = header(garageLabel(g), '/', `<button class="icon-btn" onclick="openGarageModal('${g.id}')">✎</button>`);
  const boxes = DB.boxes.filter(b=>b.garageId==g.id);
  html += `<main><div class="toolbar"><div class="chip ${uiState.sort==='num'?'active':''}" onclick="uiState.sort='num';render()">По номерам</div><div class="chip ${uiState.sort==='zone'?'active':''}" onclick="uiState.sort='zone';render()">По ${T('zone').toLowerCase()}ам</div></div>`;
  if(!boxes.length) html += `<div class="empty">Пока нет ${T('boxes').toLowerCase()}</div>`;
  
  if(uiState.sort==='zone'){
    const ZONES = [0,1,2,3,4,5,6];
    ZONES.forEach(zid=>{ 
      const zb = boxes.filter(b=>b.zoneId===zid).sort((a,b)=>a.num-b.num); 
      if(!zb.length) return; 
      html += `<div class="section-title">${T('zone')} ${zid}</div>`; 
      zb.forEach(b=> html += boxCard(b)); 
    });
  }else{ 
    boxes.sort((a,b)=>a.num-b.num).forEach(b=> html += boxCard(b)); 
  }
  html += `</main><button class="fab" onclick="openBoxModal(null, '${g.id}')">+</button>`;
  app.innerHTML = html;
}

function boxCard(b){
  const g = DB.garages.find(x=>x.id===b.garageId); const itemCnt = DB.items.filter(i=>i.boxId===b.id).length;
  const icon = localSettings.theme==='pirate' ? '📦' : '🗃';
  return `<div class="card" onclick="navigate('/box/${b.id}')"><div class="main"><div class="title">${icon} ${b.num}${b.name?'. '+escapeHtml(b.name):''} ${b.favorite?'<span class="fav-star">★</span>':''}</div><div class="sub">${garageLabel(g)} • ${itemCnt} ${T('items').toLowerCase()}</div></div><div class="arrow">›</div></div>`;
}

function renderBox(boxId){
  const b = DB.boxes.find(x=>x.id===boxId); if(!b){ navigate('/'); return; }
  const g = DB.garages.find(x=>x.id===b.garageId); const items = DB.items.filter(i=>i.boxId===b.id);
  let html = header(`${b.num}${b.name?'. '+b.name:''}`, b.garageId? `/garage/${b.garageId}` : '/', `<button class="icon-btn" onclick="toggleFav('${b.id}')">${b.favorite?'★':'☆'}</button>`);
  
  html += `<main>
  <div class="card" style="cursor:default; display:block; text-align:center; padding:20px;">
    <div class="title" style="font-size:20px; color:var(--accent);">${garageLabel(g)} / ${T('zone')} ${b.zoneId}</div>
    <div class="sub" style="font-size:16px; margin-top:6px;">${T('box')} ${b.num}</div>
  </div>
  <div class="section-title">Фото</div>`;
  
  if(b.photos && b.photos.length){ html += `<div class="photo-grid">`; b.photos.forEach((p,i)=> html += `<img src="${p.url}" onclick="openViewer('${b.id}',${i})">`); html += `</div>`; }
  else{ html += `<div class="empty" style="padding:16px">Нет фото</div>`; }
  
  html += `<div class="photo-actions"><button class="btn ghost" onclick="addPhoto('${b.id}')">📷 Добавить фото (${b.photos?b.photos.length:0}/3)</button></div>
  <div class="section-title">Информация</div><div class="card" style="cursor:default; display:block">
    <div class="info-row"><span class="k">Заметка</span><span>${b.note?escapeHtml(b.note):'—'}</span></div>
    <div class="info-row"><span class="k">Изменена</span><span>${fmtDate(b.updatedAt||now())}</span></div></div>
  <div class="section-title">${T('items')} (${items.length})</div>`;
  
  if(!items.length) html += `<div class="empty">Пусто</div>`;
  items.forEach(it=>{ html += `<div class="list-item"><div class="main">${localSettings.theme==='pirate'?'💎 ':''}${escapeHtml(it.text)}</div><button class="del" onclick="delItem('${it.id}')">✕</button></div>`; });
  
  html += `<button class="btn ghost" style="width:100%;margin-top:8px" onclick="addItem('${b.id}')">+ Добавить ${T('item').toLowerCase()}</button>
  <div class="row" style="margin-top:18px"><button class="btn" onclick="openBoxModal('${b.id}')">✎ Ред.</button><button class="btn ghost" onclick="showQRModal('${b.id}')">${localSettings.theme==='pirate'?'🗺️ Карта':'▦ QR'}</button><button class="btn danger" onclick="delBox('${b.id}')">Удалить</button></div></main>`;
  app.innerHTML = html;
}

window.toggleFav = function(id){ const b = DB.boxes.find(x=>x.id===id); if(!b) return; updateDoc(doc(db, 'boxes', id), {favorite: !b.favorite, updatedAt: now()}); render(); };

function renderList(){
  let html = header(T('list'), '/');
  html += `<main>
    <input class="search" id="globalSearch" placeholder="${escapeHtml(T('search'))}" value="${escapeHtml(uiState.search)}" oninput="uiState.search=this.value; renderListResults()">
    <div class="toolbar">
      <select onchange="uiState.filterGarage=this.value;renderListResults()"><option value="">Все ${T('garage').toLowerCase()}и</option>${DB.garages.map(g=>`<option value="${g.id}" ${uiState.filterGarage==g.id?'selected':''}>${garageLabel(g)}</option>`).join('')}</select>
    </div>
    <div class="row" style="margin-bottom:8px">
      <div class="chip ${uiState.listMode==='items'?'active':''}" onclick="uiState.listMode='items';renderListChips();renderListResults()">📦 ${T('items')}</div>
      <div class="chip ${uiState.listMode==='boxes'?'active':''}" onclick="uiState.listMode='boxes';renderListChips();renderListResults()">🗃 ${T('boxes')}</div>
    </div>
    <div id="results"></div></main>`;
  app.innerHTML = html; 
  renderListResults();
  if(!uiState.search) document.getElementById('globalSearch').focus();
}

window.renderListChips = function() {
  const chips = document.querySelectorAll('.chip');
  chips.forEach(c => {
    if (c.textContent.includes(T('items'))) c.classList.toggle('active', uiState.listMode === 'items');
    if (c.textContent.includes(T('boxes'))) c.classList.toggle('active', uiState.listMode === 'boxes');
  });
};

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
function resultBox(b){ const g = DB.garages.find(x=>x.id===b.garageId); const cnt = DB.items.filter(i=>i.boxId===b.id).length; return `<div class="card" onclick="navigate('/box/${b.id}')"><div class="main"><div class="title">${b.num}${b.name?'. '+escapeHtml(b.name):''} ${b.favorite?'★':''}</div><div class="sub">${garageLabel(g)} • ${cnt} ${T('items').toLowerCase()}</div></div><div class="arrow">›</div></div>`; }

function fuzzyMatch(haystack, needle){
  haystack = (haystack||'').toLowerCase(); needle = (needle||'').toLowerCase().trim();
  if(!needle) return true; if(haystack.includes(needle)) return true;
  const words = needle.split(/\s+/);
  return words.every(w=> haystack.includes(w));
}

function renderFavorites(){ let html = header('Избранное', '/'); const fav = DB.boxes.filter(b=>b.favorite).sort((a,b)=>a.num-b.num); html += `<main>`; if(!fav.length) html += `<div class="empty">Пусто</div>`; fav.forEach(b=> html += boxCard(b)); html += `</main>`; app.innerHTML = html; }
function renderHistory(){ let html = header(T('history'), '/'); html += `<main>`; if(!DB.history.length) html += `<div class="empty">Пусто</div>`; DB.history.forEach(h=>{ html += `<div class="card" style="cursor:default; display:block"><div class="title" style="font-size:14px">${escapeHtml(h.text)}</div><div class="sub">${escapeHtml(h.action)} • ${fmtDate(h.ts)}</div></div>`; }); html += `</main>`; app.innerHTML = html; }

function renderSettings(){
  let html = header(T('settings'), '/');
  html += `<main>
    <div class="section-title">Тема</div><div class="card" style="cursor:default; display:block">
      <div class="row">
        <div class="chip ${localSettings.theme==='system'?'active':''}" onclick="setTheme('system')">Система</div>
        <div class="chip ${localSettings.theme==='light'?'active':''}" onclick="setTheme('light')">Светлая</div>
        <div class="chip ${localSettings.theme==='dark'?'active':''}" onclick="setTheme('dark')">Тёмная</div>
      </div>
      <div class="row">
        <div class="chip ${localSettings.theme==='neon-red'?'active':''}" onclick="setTheme('neon-red')">Неон</div>
        <div class="chip ${localSettings.theme==='acid-pink'?'active':''}" onclick="setTheme('acid-pink')">Кислота</div>
        <div class="chip ${localSettings.theme==='pirate'?'active':''}" onclick="setTheme('pirate')">🏴‍☠️ Пиратская</div>
      </div>
    </div>
    <div class="section-title">Фон</div><div class="card" style="cursor:default; display:block"><button class="btn ghost" onclick="pickBg()">🖼 Загрузить фон</button>${localSettings.bg?'<button class="btn danger" style="margin-left:8px" onclick="clearBg()">Убрать</button>':''}</div>
    <div class="section-title">Данные</div><div class="card" style="cursor:default; display:block">
      <div class="info-row"><span class="k">${T('garage')}ей</span><span>${DB.garages.length}</span></div>
      <div class="info-row"><span class="k">${T('boxes')}</span><span>${DB.boxes.length}</span></div>
      <div class="info-row"><span class="k">${T('items')}</span><span>${DB.items.length}</span></div>
    </div></main>`;
  app.innerHTML = html;
}
window.setTheme = function(t){ localSettings.theme=t; saveLocalSettings(); applyTheme(); render(); };
window.pickBg = function(){ const inp = document.createElement('input'); inp.type='file'; inp.accept='image/*'; inp.onchange = e=>{ const f = e.target.files[0]; if(!f) return; const r = new FileReader(); r.onload = ()=>{ localSettings.bg = r.result; saveLocalSettings(); applyTheme(); render(); toast('Фон установлен'); }; r.readAsDataURL(f); }; inp.click(); };
window.clearBg = function(){ localSettings.bg=null; saveLocalSettings(); applyTheme(); render(); };

function renderGallery(){
  const photos = []; DB.boxes.forEach(b=>{ (b.photos||[]).forEach((p,i)=> photos.push({boxId:b.id, idx:i, src:p.url, num:b.num, name:b.name})); });
  let html = header(T('gallery'), '/'); html += `<main>`;
  if(!photos.length){ html += `<div class="empty">Нет фото</div>`; } else { html += `<div class="gallery-grid">`; photos.forEach((p,i)=>{ html += `<div class="item" onclick="openGalleryViewer(${i})"><img src="${p.src}"><div class="lab">${p.num}</div></div>`; }); html += `</div>`; }
  html += `</main>`; app.innerHTML = html; window._galleryPhotos = photos;
}

window.openGalleryViewer = function(startIdx){
  const photos = window._galleryPhotos || []; let cur = startIdx; let scale = 1, lastDist = 0;
  function show(){
    const v = document.getElementById('galleryViewer'); const p = photos[cur];
    v.innerHTML = `<div class="viewer"><button class="close" onclick="document.getElementById('galleryViewer').remove()">×</button>${photos.length>1?'<button class="nav prev" onclick="galleryNav(-1)">‹</button>':''}<img id="gvImg" src="${p.src}" style="transform:scale(${scale})">${photos.length>1?'<button class="nav next" onclick="galleryNav(1)">›</button>':''}<div class="bottom"><button class="btn" onclick="navigate('/box/${p.boxId}');document.getElementById('galleryViewer').remove()">→ К ${T('box').toLowerCase()}у ${p.num}</button><button class="btn ghost" onclick="replacePhoto('${p.boxId}',${p.idx})">↻ Заменить</button></div></div>`;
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
      toast('Фото заменено'); document.getElementById('galleryViewer')?.remove(); render();
    } catch(err) { toast('Ошибка'); }
  };
  inp.click();
};

function openGarageModal(garageId){
  const g = garageId ? DB.garages.find(x=>x.id==garageId) : null; const isNew = !g;
  const html = `<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal"><h2>${isNew?'Новый':'Редактировать'}</h2><label>Номер ${T('garage').toLowerCase()}а</label><input type="number" id="gNum" value="${g?g.num:''}" placeholder="например: 344"><label>Заметка</label><textarea id="gNote" rows="2" placeholder="например: у дороги">${g?escapeHtml(g.note||''):''}</textarea><div class="row" style="margin-top:10px"><button class="btn" id="saveGarageBtn" onclick="saveGarage('${garageId||''}')">Сохранить</button>${g?`<button class="btn danger" onclick="delGarage('${g.id}')">Удалить</button>`:''}<button class="btn ghost" onclick="closeModal()">Отмена</button></div></div></div>`;
  const div = document.createElement('div'); div.id='modalRoot'; div.innerHTML = html; document.body.appendChild(div);
}
window.saveGarage = async function(garageId){
  const num = +document.getElementById('gNum').value; const note = document.getElementById('gNote').value.trim();
  if(!num){ toast('Введите номер'); return; }
  const dup = DB.garages.find(g=>g.num===num && g.id!=garageId); if(dup){ toast('Такой номер уже есть'); return; }
  
  const btn = document.getElementById('saveGarageBtn');
  if(btn) { btn.disabled = true; btn.textContent = 'Сохранение...'; }

  if(garageId){ await updateDoc(doc(db, 'garages', garageId), {num, note, name: num+' '+T('garage').toLowerCase()}); closeModal(); toast('Сохранено'); }
  else{ await addGarageDB(num, note); closeModal(); toast('Создано'); }
  document.activeElement.blur();
  render();
};
window.delGarage = async function(id){
  const g = DB.garages.find(x=>x.id==id); if(!g) return;
  const cnt = DB.boxes.filter(b=>b.garageId==id).length; if(cnt && !confirm(`Удалить всё внутри?`)) return;
  await delGarageDB(id); closeModal(); navigate('/'); toast('Удалено');
};

function openBoxModal(boxId, garageId){
  const b = boxId ? DB.boxes.find(x=>x.id===boxId) : null;
  const ZONES = [
    {id:0, name:'0 — Прочее'},{id:1, name:'1 — Левая стена, ближе к входу'},{id:2, name:'2 — Левая стена, дальше от входа'},{id:3, name:'3 — Левая часть задней стены'},{id:4, name:'4 — Правая часть задней стены'},{id:5, name:'5 — Правая стена, дальше от входа'},{id:6, name:'6 — Правая стена, ближе к входу'}
  ];
  const zonesOptions = ZONES.map(z=>`<option value="${z.id}" ${b&&b.zoneId===z.id?'selected':''}>${escapeHtml(z.name)}</option>`).join('');
  const garagesOptions = DB.garages.sort((a,b)=>a.num-b.num).map(g=>`<option value="${g.id}" ${((b&&b.garageId===g.id)||(!b&&garageId===g.id))?'selected':''}>${garageLabel(g)}</option>`).join('');
  const html = `<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal"><h2>${!b?'Новый':'Редактировать'}</h2><label>${T('garage')}</label><select id="mGarage">${garagesOptions}</select><label>${T('zone')}</label><select id="mZone">${zonesOptions}</select><label>Номер (уникальный)</label><input type="number" id="mNum" value="${b?b.num:''}" placeholder="например 277"><label>Название (необязательно)</label><input type="text" id="mName" value="${b?escapeHtml(b.name||''):''}" placeholder="например Электрика"><label>Краткая заметка</label><textarea id="mNote" rows="2" placeholder="хрупкое">${b?escapeHtml(b.note||''):''}</textarea><div class="row" style="margin-top:10px"><button class="btn" id="saveBoxBtn" onclick="saveBox('${boxId||''}')">Сохранить</button><button class="btn ghost" onclick="closeModal()">Отмена</button></div></div></div>`;
  const div = document.createElement('div'); div.id='modalRoot'; div.innerHTML = html; document.body.appendChild(div);
}
window.closeModal = function(){ const m=document.getElementById('modalRoot'); if(m) m.remove(); };
window.saveBox = async function(boxId){
  const garageId = document.getElementById('mGarage').value; const zoneId = +document.getElementById('mZone').value; const num = +document.getElementById('mNum').value; const name = document.getElementById('mName').value.trim(); const note = document.getElementById('mNote').value.trim();
  if(!num){ toast('Введите номер'); return; }
  const dup = DB.boxes.find(b=>b.num===num && b.id!==boxId); if(dup){ toast('Номер '+num+' уже есть.'); return; }

  const btn = document.getElementById('saveBoxBtn');
  if(btn) { btn.disabled = true; btn.textContent = 'Сохранение...'; }

  if(boxId){ await saveBoxDB(boxId, {garageId, zoneId, num, name, note}); closeModal(); toast('Сохранено'); }
  else{ const newId = await saveBoxDB(null, {garageId, zoneId, num, name, note}); closeModal(); toast('Создано'); navigate(`/box/${newId}`); }
  document.activeElement.blur();
  render();
};
window.delBox = async function(id){
  const b = DB.boxes.find(x=>x.id===id); if(!b) return; if(!confirm('Удалить?')) return;
  await delBoxDB(id); navigate('/'); toast('Удалено');
};
window.addItem = async function(boxId){
  const text = prompt('Описание:'); if(!text || !text.trim()) return;
  await addItemDB(boxId, text.trim()); render(); toast('Добавлено');
};
window.delItem = async function(id){
  const it = DB.items.find(x=>x.id===id); if(!it) return; if(!confirm('Удалить?')) return;
  await delItemDB(id); render();
};
window.addPhoto = function(boxId){
  const b = DB.boxes.find(x=>x.id===boxId); if(!b) return; if((b.photos||[]).length >= 3){ toast('Максимум 3 фото'); return; }
  const inp = document.createElement('input'); inp.type='file'; inp.accept='image/*';
  inp.onchange = async e=>{ 
    const f = e.target.files[0]; if(!f) return; 
    toast('Сжатие...');
    try {
      const newPhoto = await uploadPhoto(boxId, f);
      b.photos = b.photos||[]; b.photos.push(newPhoto);
      await updateDoc(doc(db, 'boxes', boxId), {photos: b.photos, updatedAt: now()});
      render(); toast('Фото добавлено');
    } catch(err) { toast('Ошибка'); }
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

// ============ QR ============
function renderQR(){
  let html = header(localSettings.theme==='pirate'?'Карты сокровищ':'QR-коды', '/');
  html += `<main>
    <div class="section-title">Считывание</div><div class="card" style="cursor:default; display:block"><button class="btn" onclick="openScanner()">▣ Сканировать</button><button class="btn ghost" style="margin-left:8px" onclick="manualScan()"># Ввести номер</button></div>
    <div class="section-title">Сгенерировать</div><div class="card" style="cursor:default; display:block"><p style="color:var(--muted);font-size:14px;margin-top:0">Для ${T('box').toLowerCase()}а.</p><button class="btn" onclick="askBoxAndGenerate()">${localSettings.theme==='pirate'?'🗺️ Создать':'▦ Сгенерировать'}</button></div>
    <div class="section-title">Все наклейки</div><div class="card" style="cursor:default; display:block"><p style="color:var(--muted);font-size:14px;margin-top:0">PDF-сетка.</p><button class="btn ghost" id="pdfAllBtn" onclick="generateAllStickersPDF()">📄 Скачать PDF</button></div></main>`;
  app.innerHTML = html;
}
window.askBoxAndGenerate = function(){ const num = prompt('Номер:'); if(!num) return; const b = DB.boxes.find(x=>String(x.num)===String(num).trim()); if(!b){ toast('Не найдено'); return; } showQRModal(b.id); };
function qrUrlForBox(id){ return location.origin + location.pathname + '#/box/' + id; }

async function ensureQR() {
  if (window.QRCode) return true;
  toast('Загрузка QR...');
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';
    s.onload = () => resolve(true);
    s.onerror = () => { toast('Нет интернета для QR'); resolve(false); };
    document.head.appendChild(s);
  });
}

window.showQRModal = async function(boxId) {
  const b = DB.boxes.find(x=>x.id===boxId); if(!b) return;
  const ok = await ensureQR();
  if (!ok) return;

  const div = document.createElement('div'); 
  div.id = 'qrModalRoot'; 
  div.className = 'modal-bg';
  div.innerHTML = `<div class="modal" style="text-align:center;">
    <h2>${localSettings.theme==='pirate'?'🗺️ Карта Сокровищ':'QR-код'}</h2>
    <div class="qr-modal-content">
      <div id="qrContainer" style="display:flex; justify-content:center; margin-bottom:10px;"></div>
      <div style="font-size:24px; font-weight:bold; margin-top:10px;">${T('box')} ${b.num}</div>
      <div style="color:var(--muted); font-size:14px;">${garageLabel(DB.garages.find(g=>g.id===b.garageId))} / ${T('zone')} ${b.zoneId}</div>
    </div>
    <div class="row" style="justify-content:center;">
      <button class="btn" onclick="downloadQRPDF('${b.id}')">⬇ Скачать PDF</button>
      <button class="btn ghost" onclick="document.getElementById('qrModalRoot').remove()">Закрыть</button>
    </div>
  </div>`;
  document.body.appendChild(div);

  const qrContainer = document.getElementById('qrContainer');
  new window.QRCode(qrContainer, {
    text: qrUrlForBox(b.id),
    width: 200,
    height: 200,
    colorDark : "#000000",
    colorLight : "#ffffff",
    correctLevel : window.QRCode.CorrectLevel.H
  });
};

window.downloadQRPDF = async function(boxId) {
  const b = DB.boxes.find(x=>x.id===boxId);
  
  if (!window.jspdf) { 
    toast('Загрузка PDF...');
    await new Promise((res)=>{ const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'; s.onload=res; document.head.appendChild(s); });
  }
  if (!window.jspdf) { toast('Ошибка загрузки PDF'); return; }

  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({unit:'mm', format:'a5'});
  
  const canvas = document.querySelector('#qrContainer canvas');
  if(!canvas) { toast('QR не сгенерирован'); return; }
  const imgData = canvas.toDataURL('image/png');
  
  pdf.addImage(imgData, 'PNG', 15, 15, 120, 120);
  pdf.setFontSize(40);
  pdf.text(String(b.num), 75, 155, {align:'center'});
  pdf.save(`box_${b.num}.pdf`);
};

window.generateAllStickersPDF = async function(){
  if (!window.QRCode || !window.jspdf) { 
    toast('Загрузка библиотек...'); 
    await ensureQR();
    if(!window.jspdf) await new Promise((res)=>{ const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'; s.onload=res; document.head.appendChild(s); });
  }
  toast('Готовим PDF…');
  try{ const { jsPDF } = window.jspdf; const pdf = new jsPDF({unit:'mm', format:'a4'}); const boxes = DB.boxes.slice().sort((a,b)=>a.num-b.num); if(!boxes.length){ toast('Нет данных'); return; } const cols = 4, rows = 6, marginX = 10, marginY = 12; const cellW = (210 - marginX*2) / cols; const cellH = (297 - marginY*2) / rows; let idx = 0;
    for(const b of boxes){ if(idx>0 && idx % (cols*rows) === 0) pdf.addPage(); const pos = idx % (cols*rows); const cx = marginX + (pos % cols)*cellW; const cy = marginY + Math.floor(pos/cols)*cellH; 
      const qrContainer = document.createElement('div');
      new window.QRCode(qrContainer, { text: qrUrlForBox(b.id), width: 300, height: 300, correctLevel : window.QRCode.CorrectLevel.H });
      await new Promise(r => setTimeout(r, 50));
      const qrCanvas = qrContainer.querySelector('canvas');
      if(qrCanvas) {
        const imgData = qrCanvas.toDataURL('image/png'); 
        const qrSize = Math.min(cellW, cellH) * 0.62; 
        pdf.addImage(imgData, 'PNG', cx + (cellW-qrSize)/2, cy + 4, qrSize, qrSize); 
        pdf.setFontSize(20); pdf.text(String(b.num), cx + cellW/2, cy + qrSize + 14, {align:'center'}); 
      }
      idx++; 
    }
    pdf.save('garage_qr_all.pdf'); toast('PDF сохранён'); }catch(e){ toast('Ошибка: '+e.message); }
};

window.manualScan = function(){ const num = prompt('Введите номер:'); if(!num) return; const b = DB.boxes.find(x=>String(x.num)===String(num).trim()); if(b) navigate('/box/'+b.id); else toast('Не найдено'); };

// НОВЫЙ СКАНЕР С ПОДДЕРЖКОЙ iOS
async function ensureJsQR() {
  if (window.jsQR) return true;
  toast('Загрузка сканера...');
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
    s.onload = () => resolve(true);
    s.onerror = () => { toast('Ошибка загрузки сканера'); resolve(false); };
    document.head.appendChild(s);
  });
}

window.openScanner = async function(){ 
  if('BarcodeDetector' in window && /Android/i.test(navigator.userAgent)){ 
    startAndroidScanner(); 
  } else { 
    const ok = await ensureJsQR();
    if(ok) startIOSScanner();
  } 
};

async function startIOSScanner(){
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const div = document.createElement('div'); 
    div.id='scannerRoot'; 
    div.innerHTML = `<div class="viewer" style="background:#000; flex-direction:column;">
      <button class="close" onclick="stopScanner()">×</button>
      <video id="iosVideo" autoplay playsinline style="width:100%; max-height:80%; object-fit:cover;"></video>
      <div style="color:#fff; text-align:center; padding:10px;">Наведите на QR-код</div>
    </div>`;
    document.body.appendChild(div); 
    const video = document.getElementById('iosVideo'); 
    video.srcObject = stream; 
    
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    
    const tick = () => {
      if(!document.getElementById('scannerRoot')) return;
      if(video.readyState === video.HAVE_ENOUGH_DATA) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = window.jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: "dontInvert" });
        if (code) {
          const m = code.data.match(/#\/box\/([^\/]+)/);
          stopScanner();
          if(m) navigate('/box/'+m[1]); 
          else toast('QR не распознан'); 
          return;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    window._scannerStream = stream;
  } catch(e) { toast('Нет доступа к камере'); }
}

async function startAndroidScanner(){
  try{ const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}}); const div = document.createElement('div'); div.id='scannerRoot'; div.innerHTML = `<div class="viewer" style="background:#000"><video autoplay playsinline style="width:100%;max-height:100%"></video><button class="close" onclick="stopScanner()">×</button><div style="position:absolute;bottom:40px;color:#fff;text-align:center;width:100%">Наведите на QR</div></div>`; document.body.appendChild(div); const video = div.querySelector('video'); video.srcObject = stream; const detector = new window.BarcodeDetector({formats:['qr_code']});
    const tick = async ()=>{ if(!document.getElementById('scannerRoot')) return; try{ const codes = await detector.detect(video); if(codes.length){ const url = codes[0].rawValue; const m = url.match(/#\/box\/([^\/]+)/); stopScanner(); if(m) navigate('/box/'+m[1]); else toast('Не распознан'); return; } }catch(e){} requestAnimationFrame(tick); };
    requestAnimationFrame(tick); window._scannerStream = stream;
  }catch(e){ toast('Нет доступа к камере'); }
}

window.stopScanner = function(){ if(window._scannerStream) window._scannerStream.getTracks().forEach(t=>t.stop()); const s = document.getElementById('scannerRoot'); if(s) s.remove(); };

// ============ CSV ИМПОРТ ============
function renderImport() {
  let html = header(T('import'), '/');
  html += `<main>
    <p style="color:var(--muted); font-size:14px;">Формат: <b>Номер, Список</b><br>Пример:<br><code>57, ТКАНИ<br>58, ИГРУШКИ</code></p>
    <textarea id="csvInput" class="csv-input" placeholder="Номер, Вещи..."></textarea>
    <button class="btn" id="importBtn" style="width:100%; margin-top:10px;" onclick="startImport()">Импортировать</button>
  </main>`;
  app.innerHTML = html;
}

window.startImport = async function() {
  const raw = document.getElementById('csvInput').value.trim();
  if (!raw) { toast('Нет данных'); return; }
  
  const gNum = prompt('Номер гаража:');
  if (!gNum) return;
  
  const btn = document.getElementById('importBtn');
  if(btn) { btn.disabled = true; btn.textContent = 'Импорт...'; }

  let garage = DB.garages.find(g => String(g.num) === String(gNum).trim());
  let garageId;
  if (!garage) {
    if (confirm(`Гаража ${gNum} нет. Создать?`)) { garageId = await addGarageDB(+gNum, ''); } else { return; }
  } else { garageId = garage.id; }

  const lines = raw.split('\n').filter(l => l.trim().length > 0);
  let success = 0, errors = 0;
  toast('Импорт...');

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
      await setDoc(doc(db, 'boxes', boxId), { id: boxId, num: boxNum, name: '', note: '', garageId: garageId, zoneId: 0, photos: [], favorite: false, createdAt: now(), updatedAt: now() });
      await addItemDB(boxId, itemsText);
      success++;
    } catch (e) { errors++; }
  }
  alert(`Импорт: ${success} успешно, ${errors} ошибок.`);
  navigate('/');
};

// ============ ИНИЦИАЛИЗАЦИЯ ============
window.navigate = function(hash){ location.hash = hash; };
window.addEventListener('hashchange', render);
window.addEventListener('DOMContentLoaded', ()=>{ applyTheme(); render(); registerSW(); });
function registerSW(){ if('serviceWorker' in navigator){ navigator.serviceWorker.register('sw.js').catch(()=>{}); } }

Object.assign(window, { navigate, render, uiState, openBoxModal, openGarageModal, closeModal, openDrawer, closeDrawer, renderListResults, startImport });
