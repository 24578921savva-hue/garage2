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

// Динамические переводы
function T(key) {
  const isPirate = localSettings.theme === 'pirate';
  const dict = {
    garage: isPirate ? 'Трюм' : 'Гараж',
    box: isPirate ? 'Сундук' : 'Коробка',
    item: isPirate ? 'Сокровище' : 'Вещь',
    zone: isPirate ? 'Остров' : 'Зона',
    boxes: isPirate ? 'Сундуки' : 'Коробки',
    items: isPirate ? 'Сокровища' : 'Вещи',
    search: isPirate ? 'Искать сокровища и сундуки…' : 'Поиск вещей и коробок…',
    newGarage: isPirate ? '+ Новый трюм' : '+ Новый гараж',
    newBox: isPirate ? 'Новый сундук' : 'Новая коробка',
    history: isPirate ? 'Хроника' : 'История',
    gallery: isPirate ? 'Сокровищница' : 'Галерея фото',
    list: isPirate ? 'Свиток' : 'Общий список',
    settings: isPirate ? 'Корабельный устав' : 'Настройки',
    import: isPirate ? 'Погрузка товара' : 'Массовый импорт',
    scan: isPirate ? 'Карта сокровищ' : 'QR-код'
  };
  return dict[key] || key;
}

function garageLabel(g){ return g ? (g.num+' '+T('garage').toLowerCase()) : ''; }

function applyTheme(){ 
  let t = localSettings.theme; 
  if(t==='system') t = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark':'light'; 
  document.documentElement.setAttribute('data-theme', t); 
  
  const isPirate = localSettings.theme === 'pirate';
  const loginTitle = document.getElementById('loginTitle');
  const loginBtn = document.getElementById('loginBtn');
  if(loginTitle) loginTitle.innerText = isPirate ? 'Вход на Корабль' : 'Вход в Гараж';
  if(loginBtn) loginBtn.innerText = isPirate ? 'Поднять якорь' : 'Войти';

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

// ============ ФОТО (В BASE64) ============
async function uploadPhoto(boxId, file) {
  return new Promise((resolve) => { compressImage(file, 1000, 0.7, (dataUrl) => resolve({url: dataUrl})); });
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
function openDrawer(){ if(!document.getElementById('drawer')){ const d = document.createElement('div'); d.innerHTML = drawerHtml(); document.body.appendChild(d.firstElementChild); } document.getElementById('drawer').classList.add('show'); document.getElementById('drawerOverlay').classList.add('show'); }
function closeDrawer(){ const d = document.getElementById('drawer'); if(d) d.classList.remove('show'); document.getElementById('drawerOverlay').classList.remove('show'); }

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
  html += `<button class="btn ghost" style="width:100%;margin-top:8px" onclick="openGarageModal(null)">${T('newGarage')}</button></main><button class="fab" onclick="openBoxModal(null)">+</button>`;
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
  <div class="row" style="margin-top:18px"><button class="btn" onclick="openBoxModal('${b.id}')">✎ Редактировать</button><button class="btn ghost" onclick="showQRModal('${b.id}')">${localSettings.theme==='pirate'?'🗺️ Карта':'▦ QR-код'}</button><button class="btn danger" onclick="delBox('${b.id}')">Удалить</button></div></main>`;
  app.innerHTML = html;
}

function toggleFav(id){ const b = DB.boxes.find(x=>x.id===id); if(!b) return; updateDoc(doc(db, 'boxes', id), {favorite: !b.favorite, updatedAt: now()}); render(); }

// ============ СПИСОК И ПОИСК ============
function renderList(){
  let html = header(T('list'), '/');
  html += `<main>
    <input class="search" id="globalSearch" placeholder="${escapeHtml(T('search'))}" value="${escapeHtml(uiState.search)}" oninput="uiState.search=this.value; renderListResults()">
    <div class="toolbar">
      <select onchange="uiState.filterGarage=this.value;renderListResults()"><option value="">Все ${T('garage').toLowerCase()}и</option>${DB.garages.map(g=>`<option value="${g.id}" ${uiState.filterGarage==g.id?'selected':''}>${garageLabel(g)}</option>`).join('')}</select>
    </div>
    <div class="row" style="margin-bottom:8px">
      <div class="chip ${uiState.listMode==='items'?'active':''}" onclick="uiState.listMode='items';renderList()">📦 ${T('items')}</div>
      <div class="chip ${uiState.listMode==='boxes'?'active':''}" onclick="uiState.listMode='boxes';renderList()">🗃 ${T('boxes')}</div>
    </div>
    <div id="results"></div></main>`;
  app.innerHTML = html; 
  renderListResults();
  if(!uiState.search) document.getElementById('globalSearch').focus();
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
function resultBox(b){ const g = DB.garages.find(x=>x.id===b.garageId); const cnt = DB.items.filter(i=>i.boxId===b.id).length; return `<div class="card" onclick="navigate('/box/${b.id}')"><div class="main"><div class="title">${b.num}${b.name?'. '+escapeHtml(b.name):''} ${b.favorite?'★':''}</div><div class="sub">${garageLabel(g)} • ${cnt} ${T('items').toLowerCase()}</div></div><div class="arrow">›</div></div>`; }

function fuzzyMatch(haystack, needle){
  haystack = (haystack||'').toLowerCase(); needle = (needle||'').toLowerCase().trim();
  if(!needle) return true; if(haystack.includes(needle)) return true;
  const words = needle.split(/\s+/);
  return words.every(w=> haystack.includes(w));
}

// ============ ОСТАЛЬНЫЕ СТРАНИЦЫ ============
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
  const html = `<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal"><h2>${isNew?T('newGarage'):'Редактировать'}</h2><label>Номер ${T('garage').toLowerCase()}а</label><input type="number" id="gNum" value="${g?g.num:''}" placeholder="например: 344"><label>Заметка</label><textarea id="gNote" rows="2" placeholder="например: у дороги">${g?escapeHtml(g.note||''):''}</textarea><div class="row" style="margin-top:10px"><button class="btn" id="saveGarageBtn" onclick="saveGarage('${garageId||''}')">Сохранить</button>${g?`<button class="btn danger" onclick="delGarage('${g.id}')">Удалить</button>`:''}<button class="btn ghost" onclick="closeModal()">Отмена</button></div></div></div>`;
  const div = document.createElement('div'); div.id='modalRoot'; div.innerHTML = html; document.body.appendChild(div);
}
window.saveGarage = async function(garageId){
  const num = +document.getElementById('gNum').value; const note = document.getElementById('gNote').value.trim();
  if(!num){ toast('Введите номер'); return; }
  const dup = DB.garages.find(g=>g.num===num && g.id!=garageId); if(dup){ toast('Такой номер уже есть'); return; }
  
  const btn = document.getElementById('saveGarageBtn');
  if(btn) { btn.disabled = true; btn.textContent = 'Сохранение...'; }

  if(garageId){ await updateDoc(doc(db, 'garages', garageId), {num, note, name
