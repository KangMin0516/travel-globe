// 화면 동작을 담당한다.
//  - 사용자가 버튼을 누르면 api.js(fetch)로 서버에 요청하고
//  - 받은 JSON으로 오른쪽 패널, 지구본, 통계를 다시 그린다.
import { api } from './api.js';
import { createGlobe } from './globe.js';

const $ = (sel) => document.querySelector(sel);

// ───────── 화면 상태 ─────────
const state = {
  home: { name: '서울', lat: 37.5665, lng: 126.978 }, // 출발지 (GET /api/home)
  trips: [],                                   // GET /api/trips 결과
  filters: { q: '', year: '', sort: 'recent' },
  view: 'list',                                // list | trip | place
  trip: null,                                  // 보고 있는 여행 (장소 포함)
  place: null,                                 // 보고 있는 장소 (사진 포함)
};

// ───────── 작은 도우미 ─────────
// 사용자가 입력한 글자를 HTML에 넣기 전에 특수문자를 바꿔서 태그가 실행되지 않게 한다
function esc(text) {
  return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const fmt = (d) => (d ? d.replaceAll('-', '.') : '');
function days(a, b) { return Math.round((new Date(b) - new Date(a)) / 86400000) + 1; }

let toastTimer;
function toast(message, isError = false) {
  const t = $('#toast');
  t.textContent = message;
  t.classList.toggle('error', isError);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

function countUp(el, to) {
  const from = Number(el.textContent.replace(/,/g, '')) || 0;
  const t0 = performance.now();
  (function step(now) {
    const k = Math.min((now - t0) / 1000, 1);
    el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))).toLocaleString();
    if (k < 1) requestAnimationFrame(step);
  })(t0);
}

function confirmDelete(message) {
  return new Promise(resolve => {
    const dlg = $('#confirmDialog');
    $('#confirmText').textContent = message;
    dlg.returnValue = '';
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'yes'), { once: true });
    dlg.showModal();
  });
}

// ───────── 지구본 ─────────
const globe = createGlobe($('#globe'), {
  onPinClick: ({ placeId }) => openPlace(placeId),
  onGlobePick: (lat, lng) => {
    const form = $('#placeForm');
    form.elements.lat.value = lat;
    form.elements.lng.value = lng;
  },
});

// ───────── 서버에서 데이터 불러오기 ─────────
async function loadTrips() {
  state.trips = await api.getTrips(state.filters);
  redrawGlobe();
  if (state.view === 'list') renderList();
}

async function loadStats() {
  const s = await api.getStats();
  countUp($('#sTrips'), s.trip_count);
  countUp($('#sPlaces'), s.place_count);
  countUp($('#sCountries'), s.country_count);
  countUp($('#sPhotos'), s.photo_count);
  countUp($('#sKm'), s.total_km);
  // 연도 필터 목록은 통계의 연도별 데이터로 채운다
  const sel = $('#yearFilter');
  const current = sel.value;
  sel.innerHTML = '<option value="">전체 연도</option>' +
    s.by_year.slice().reverse().map(y => `<option value="${y.year}">${y.year}년</option>`).join('');
  sel.value = s.by_year.some(y => y.year === current) ? current : '';
  return s;
}

function redrawGlobe() {
  // 보고 있는 여행이 검색 결과에 없어도 지구본에는 보이게 한다
  const trips = state.trips.slice();
  if (state.trip && !trips.some(t => t.id === state.trip.id)) trips.push(state.trip);
  globe.setTrips(trips, state.view === 'list' ? null : state.trip?.id ?? null, state.place?.id ?? null);
}

// 데이터를 바꾼 뒤 화면 전체를 최신으로 맞춘다
async function refresh() {
  if (state.trip) state.trip = await api.getTrip(state.trip.id);
  if (state.place) state.place = await api.getPlace(state.place.id);
  await Promise.all([loadTrips(), loadStats()]);
  render();
}

// ───────── 오른쪽 패널 그리기 ─────────
function render() {
  if (state.view === 'list') renderList();
  else if (state.view === 'trip') renderTrip();
  else renderPlace();
}

function renderList() {
  const filtered = state.filters.q || state.filters.year;
  $('#panel').innerHTML = `
    <div class="fade-in" style="display:flex;flex-direction:column;height:100%">
      <h2>여행 목록 <span class="count">${state.trips.length}개</span></h2>
      <div class="meta">여행을 누르면 지구본이 그곳으로 날아갑니다</div>
      <div class="scroll">
        ${state.trips.length === 0
          ? `<div class="empty">${filtered ? '조건에 맞는 여행이 없습니다' : '아직 기록한 여행이 없습니다.<br>첫 여행을 등록해 보세요!'}</div>`
          : state.trips.map(t => `
            <div class="card" data-trip="${t.id}" style="border-color:${esc(t.color)}">
              <div class="title">${esc(t.title)}</div>
              <div class="sub">${fmt(t.start_date)} ~ ${fmt(t.end_date)} · ${days(t.start_date, t.end_date)}일</div>
              <div class="chips">
                <span class="chip">📍 ${t.places.length}곳</span>
                <span class="chip">📷 ${t.photo_count}장</span>
                ${t.places.length ? `<span class="chip">${esc([...new Set(t.places.map(p => p.country))].join(', '))}</span>` : ''}
              </div>
            </div>`).join('')}
      </div>
      <div class="panel-footer"><button class="primary" id="newTripBtn">+ 새 여행 등록</button></div>
    </div>`;
  $('#panel').querySelectorAll('[data-trip]').forEach(el => el.onclick = () => openTrip(+el.dataset.trip));
  $('#newTripBtn').onclick = () => openTripForm();
}

function renderTrip() {
  const t = state.trip;
  $('#panel').innerHTML = `
    <div class="fade-in" style="display:flex;flex-direction:column;height:100%">
      <button class="back" id="backBtn">← 여행 목록</button>
      <h2><span style="color:${esc(t.color)}">●</span> ${esc(t.title)}</h2>
      <div class="meta">${fmt(t.start_date)} ~ ${fmt(t.end_date)} · ${days(t.start_date, t.end_date)}일</div>
      ${t.memo ? `<div class="memo">${esc(t.memo)}</div>` : ''}
      <div class="btn-row">
        <button class="ghost small" id="editTripBtn">수정</button>
        <button class="ghost small" id="delTripBtn">삭제</button>
      </div>
      ${t.places.length ? `<button class="play-btn" id="playBtn">${playing ? '■ 재생 멈추기' : '▶ 여행 재생'}</button>` : ''}
      <div class="section-title"><span>방문한 장소 ${t.places.length}곳</span><span>방문일 순</span></div>
      <div class="scroll">
        ${t.places.length === 0
          ? '<div class="empty">아직 장소가 없습니다.<br>아래 버튼으로 들른 도시를 추가하세요.</div>'
          : t.places.map((p, i) => `
            <div class="card" data-place="${p.id}" style="border-color:${esc(t.color)}">
              <div class="title">${i + 1}. ${esc(p.name)} <span class="chip">${esc(p.country)}</span></div>
              <div class="sub">${p.visit_date ? fmt(p.visit_date) + ' · ' : ''}📷 ${p.photo_count}장${p.memo ? ' · ' + esc(p.memo) : ''}</div>
            </div>`).join('')}
      </div>
      <div class="panel-footer"><button class="primary" id="newPlaceBtn">+ 장소 추가</button></div>
    </div>`;
  $('#backBtn').onclick = backToList;
  $('#editTripBtn').onclick = () => openTripForm(t);
  $('#delTripBtn').onclick = deleteTrip;
  $('#newPlaceBtn').onclick = () => openPlaceForm();
  if ($('#playBtn')) $('#playBtn').onclick = () => (playing ? stopTrip() : playTrip());
  $('#panel').querySelectorAll('[data-place]').forEach(el => el.onclick = () => openPlace(+el.dataset.place));
}

function renderPlace() {
  const p = state.place, t = state.trip;
  $('#panel').innerHTML = `
    <div class="fade-in" style="display:flex;flex-direction:column;height:100%">
      <button class="back" id="backBtn">← ${esc(t.title)}</button>
      <h2><span style="color:${esc(t.color)}">📍</span> ${esc(p.name)}</h2>
      <div class="meta">${esc(p.country)}${p.visit_date ? ' · ' + fmt(p.visit_date) : ''} · 위도 ${p.lat}, 경도 ${p.lng}</div>
      ${p.memo ? `<div class="memo">${esc(p.memo)}</div>` : ''}
      <div class="btn-row">
        <button class="ghost small" id="editPlaceBtn">수정</button>
        <button class="ghost small" id="delPlaceBtn">삭제</button>
      </div>
      <div class="section-title"><span>사진첩 ${p.photos.length}장</span><span>눌러서 크게 보기</span></div>
      <div class="scroll">
        ${p.photos.length === 0
          ? '<div class="empty">아직 사진이 없습니다</div>'
          : `<div class="gallery">${p.photos.map(ph => `
              <div class="thumb" data-photo="${ph.id}">
                <img src="${esc(ph.url)}" alt="${esc(ph.caption)}" loading="lazy">
                ${ph.caption ? `<span>${esc(ph.caption)}</span>` : ''}
              </div>`).join('')}</div>`}
        <div class="upload-box" id="uploadBox">
          <input id="captionInput" maxlength="100" placeholder="사진 설명 (선택)">
          <label class="button primary">📷 사진 올리기 <input type="file" id="fileInput" accept="image/*" multiple></label>
          <div class="meta" style="margin:0;text-align:center">jpg · png · gif · webp, 10MB 이하 · 끌어다 놓아도 됩니다</div>
        </div>
      </div>
    </div>`;
  $('#backBtn').onclick = () => openTrip(t.id);
  $('#editPlaceBtn').onclick = () => openPlaceForm(p);
  $('#delPlaceBtn').onclick = deletePlace;
  $('#panel').querySelectorAll('[data-photo]').forEach(el => el.onclick = () => openPhoto(+el.dataset.photo));
  $('#fileInput').onchange = (e) => uploadPhotos([...e.target.files]);
  const box = $('#uploadBox');
  box.ondragover = (e) => { e.preventDefault(); box.classList.add('drag'); };
  box.ondragleave = () => box.classList.remove('drag');
  box.ondrop = (e) => { e.preventDefault(); box.classList.remove('drag'); uploadPhotos([...e.dataTransfer.files]); };
}

// ───────── 화면 이동 ─────────
function backToList() {
  stopTrip();
  exitGallery();
  state.view = 'list'; state.trip = null; state.place = null;
  redrawGlobe();
  renderList();
  globe.flyHome();
}

async function openTrip(id) {
  stopTrip();
  exitGallery();
  try {
    state.trip = await api.getTrip(id);
    state.view = 'trip'; state.place = null;
    redrawGlobe();
    renderTrip();
    const first = state.trip.places[0];
    if (first) globe.flyTo(first.lat, first.lng, 3);
  } catch (err) { toast(err.message, true); }
}

async function openPlace(id) {
  stopTrip();
  exitGallery();
  try {
    const place = await api.getPlace(id);
    if (!state.trip || state.trip.id !== place.trip_id) state.trip = await api.getTrip(place.trip_id);
    state.place = place;
    state.view = 'place';
    redrawGlobe();
    renderPlace();
    globe.flyTo(place.lat, place.lng, 2.5);
  } catch (err) { toast(err.message, true); }
}

// ───────── 여행 경로 재생 ─────────
// 서울 → 첫 장소 → 다음 장소 … 순서로 비행기를 날리고, 도착할 때마다 도시 카드를 보여 준다
let playing = false;
let playRun = 0; // 멈췄다가 바로 다시 재생해도 예전 재생이 이어지지 않게 하는 번호
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function playTrip() {
  const t = state.trip;
  if (!t || !t.places.length) return;
  playing = true;
  const run = ++playRun;
  renderTrip();
  let prev = state.home;
  for (let i = 0; i < t.places.length; i++) {
    const p = t.places[i];
    await globe.flyLeg(prev, p);          // 비행기가 도착할 때까지 기다린다
    if (!playing || run !== playRun) return;
    await showArrival(p, i + 1, t.places.length, t.color);
    if (!playing || run !== playRun) return;
    prev = p;
  }
  globe.endRoute([state.home, ...t.places]); // 마지막엔 전체 경로가 보이게 카메라를 뺀다
  hideArrival();
  playing = false;
  renderTrip();
  toast(`${t.title} 재생을 마쳤습니다`);
}

function stopTrip() {
  if (!playing) return;
  playing = false;
  globe.endRoute();
  hideArrival();
  if (state.view === 'trip') renderTrip();
}

async function showArrival(p, step, total, color) {
  const box = $('#arrival');
  let photos = [];
  try { photos = (await api.getPlace(p.id)).photos.slice(0, 4); } catch { /* 사진 없이 보여 준다 */ }
  box.style.setProperty('--trip-color', color);
  box.innerHTML = `
    <div class="step">${step} / ${total}</div>
    <h3>${esc(p.name)}</h3>
    <div class="sub">${esc(p.country)}${p.visit_date ? ' · ' + fmt(p.visit_date) : ''}</div>
    ${p.memo ? `<div class="memo">${esc(p.memo)}</div>` : ''}
    ${photos.length ? `<div class="photos">${photos.map(ph => `<img src="${esc(ph.url)}" alt="">`).join('')}</div>` : ''}`;
  box.classList.add('show');
  await sleep(photos.length ? 2600 : 1800);
  box.classList.remove('show');
  await sleep(300);
}
function hideArrival() { $('#arrival').classList.remove('show'); }

// ───────── 입력 검사 (서버도 똑같이 한 번 더 검사한다) ─────────
function showErrors(form, errors) {
  form.querySelectorAll('.err').forEach(el => { el.textContent = errors[el.dataset.for] || ''; });
  form.querySelectorAll('input, textarea').forEach(el => el.classList.toggle('invalid', !!errors[el.name]));
  const first = Object.keys(errors)[0];
  if (first && form.elements[first]) form.elements[first].focus();
  return Object.keys(errors).length === 0;
}

function checkTrip(d) {
  const e = {};
  if (!d.title.trim()) e.title = '여행 제목을 입력하세요';
  if (!d.start_date) e.start_date = '시작일을 입력하세요';
  if (!d.end_date) e.end_date = '종료일을 입력하세요';
  else if (d.start_date && d.end_date < d.start_date) e.end_date = '종료일은 시작일보다 빠를 수 없습니다';
  return e;
}

function checkPlace(d, trip) {
  const e = {};
  if (!d.name.trim()) e.name = '장소 이름을 입력하세요';
  if (!d.country.trim()) e.country = '나라를 입력하세요';
  const lat = parseFloat(d.lat), lng = parseFloat(d.lng);
  if (d.lat === '' || isNaN(lat)) e.lat = '위도를 입력하거나 지구본에서 위치를 선택하세요';
  else if (lat < -90 || lat > 90) e.lat = '위도는 -90 ~ 90 사이여야 합니다';
  if (d.lng === '' || isNaN(lng)) e.lng = '경도를 입력하거나 지구본에서 위치를 선택하세요';
  else if (lng < -180 || lng > 180) e.lng = '경도는 -180 ~ 180 사이여야 합니다';
  if (d.visit_date && (d.visit_date < trip.start_date || d.visit_date > trip.end_date))
    e.visit_date = `방문일은 여행 기간(${fmt(trip.start_date)} ~ ${fmt(trip.end_date)}) 안이어야 합니다`;
  return e;
}

// ───────── 여행 등록 · 수정 · 삭제 ─────────
let editingTripId = null;

function openTripForm(trip = null) {
  const form = $('#tripForm');
  editingTripId = trip ? trip.id : null;
  $('#tripDialogTitle').textContent = trip ? '여행 수정' : '새 여행';
  form.reset();
  if (trip) {
    form.elements.title.value = trip.title;
    form.elements.start_date.value = trip.start_date;
    form.elements.end_date.value = trip.end_date;
    form.elements.color.value = trip.color;
    form.elements.memo.value = trip.memo;
  } else {
    const colors = ['#ff6b9d', '#ffd166', '#4cc9f0', '#06d6a0', '#c77dff', '#ff9f43'];
    form.elements.color.value = colors[Math.floor(Math.random() * colors.length)];
  }
  showErrors(form, {});
  $('#tripDialog').showModal();
}

$('#tripForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  if (!showErrors(form, checkTrip(data))) return;
  try {
    if (editingTripId) {
      await api.updateTrip(editingTripId, data);          // PUT
      toast('여행을 수정했습니다');
    } else {
      const created = await api.createTrip(data);         // POST
      state.trip = created; state.view = 'trip';
      toast('새 여행을 등록했습니다. 이제 장소를 추가해 보세요!');
    }
    $('#tripDialog').close();
    await refresh();
  } catch (err) {
    if (err.field) showErrors(form, { [err.field]: err.message });
    else toast(err.message, true);
  }
});

async function deleteTrip() {
  const t = state.trip;
  if (!await confirmDelete(`'${t.title}'과(와) 그 안의 장소 ${t.places.length}곳, 사진이 모두 삭제됩니다.`)) return;
  try {
    await api.deleteTrip(t.id);                            // DELETE
    toast('여행을 삭제했습니다');
    state.view = 'list'; state.trip = null; state.place = null;
    globe.flyHome();
    await refresh();
  } catch (err) { toast(err.message, true); }
}

// ───────── 장소 등록 · 수정 · 삭제 ─────────
let editingPlaceId = null;

function openPlaceForm(place = null) {
  const form = $('#placeForm');
  editingPlaceId = place ? place.id : null;
  $('#placeDialogTitle').textContent = place ? '장소 수정' : `장소 추가 · ${state.trip.title}`;
  form.reset();
  if (place) {
    ['name', 'country', 'lat', 'lng', 'memo'].forEach(k => { form.elements[k].value = place[k]; });
    form.elements.visit_date.value = place.visit_date || '';
  }
  form.elements.visit_date.min = state.trip.start_date;
  form.elements.visit_date.max = state.trip.end_date;
  showErrors(form, {});
  $('#placeDialog').showModal();
}

// 지구본에서 위치 고르기: 대화상자를 잠깐 닫고, 지구본 클릭을 기다린다
$('#pickBtn').onclick = () => {
  const form = $('#placeForm');
  $('#placeDialog').close();
  $('#pickBanner').hidden = false;
  globe.setPickMode(true);
  globe.setMarker(parseFloat(form.elements.lat.value), parseFloat(form.elements.lng.value));
  if (form.elements.lat.value && form.elements.lng.value) globe.flyTo(+form.elements.lat.value, +form.elements.lng.value, 2.6);
};
function endPick() {
  $('#pickBanner').hidden = true;
  globe.setPickMode(false);
  globe.setMarker(null);
  $('#placeDialog').showModal();
}
$('#pickDone').onclick = endPick;
$('#pickCancel').onclick = endPick;
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('#pickBanner').hidden) endPick();
  stopTrip();
  if (globe.galleryOpen()) { exitGallery(); globe.flyHome(); }
});

$('#placeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  if (!showErrors(form, checkPlace(data, state.trip))) return;
  const body = { ...data, lat: parseFloat(data.lat), lng: parseFloat(data.lng) };
  try {
    if (editingPlaceId) {
      await api.updatePlace(editingPlaceId, body);         // PUT
      toast('장소를 수정했습니다');
    } else {
      const created = await api.createPlace(state.trip.id, body);  // POST
      toast(`${created.name}을(를) 지구본에 추가했습니다`);
      globe.flyTo(created.lat, created.lng, 2.6);
    }
    $('#placeDialog').close();
    await refresh();
  } catch (err) {
    if (err.field) showErrors(form, { [err.field]: err.message });
    else toast(err.message, true);
  }
});

async function deletePlace() {
  const p = state.place;
  if (!await confirmDelete(`'${p.name}'과(와) 사진 ${p.photos.length}장이 삭제됩니다.`)) return;
  try {
    await api.deletePlace(p.id);                           // DELETE
    toast('장소를 삭제했습니다');
    state.place = null; state.view = 'trip';
    await refresh();
  } catch (err) { toast(err.message, true); }
}

// ───────── 사진 업로드 · 설명 수정 · 삭제 ─────────
async function uploadPhotos(files) {
  if (files.length === 0) return;
  const caption = $('#captionInput').value.trim();
  let ok = 0;
  for (const file of files) {
    if (!file.type.startsWith('image/')) { toast(`${file.name}: 사진 파일만 올릴 수 있습니다`, true); continue; }
    if (file.size > 10 * 1024 * 1024) { toast(`${file.name}: 10MB 이하만 올릴 수 있습니다`, true); continue; }
    const fd = new FormData();
    fd.append('photo', file);
    fd.append('caption', caption);
    try {
      await api.uploadPhoto(state.place.id, fd);           // POST (multipart)
      ok++;
    } catch (err) { toast(`${file.name}: ${err.message}`, true); }
  }
  if (ok) {
    toast(`사진 ${ok}장을 올렸습니다`);
    await refresh();
  }
}

let viewingPhoto = null;
function openPhoto(id) {
  viewingPhoto = state.place.photos.find(p => p.id === id);
  $('#photoView').src = viewingPhoto.url;
  $('#photoForm').elements.caption.value = viewingPhoto.caption;
  $('#photoDialog').showModal();
}

$('#photoForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api.updatePhoto(viewingPhoto.id, { caption: e.target.elements.caption.value });   // PUT
    toast('사진 설명을 저장했습니다');
    $('#photoDialog').close();
    await refresh();
  } catch (err) { toast(err.message, true); }
});

$('#photoDelete').onclick = async () => {
  $('#photoDialog').close();
  if (!await confirmDelete('이 사진을 삭제합니다.')) return;
  try {
    await api.deletePhoto(viewingPhoto.id);                // DELETE
    toast('사진을 삭제했습니다');
    await refresh();
  } catch (err) { toast(err.message, true); }
};

// ───────── 통계 ─────────
function bars(rows, labelKey, valueKey, suffix = '') {
  const max = Math.max(1, ...rows.map(r => r[valueKey]));
  return rows.map(r => `
    <div class="bar-row">
      <span>${esc(r[labelKey])}${suffix}</span>
      <div class="bar"><i data-w="${r[valueKey] / max * 100}"></i></div>
      <b>${r[valueKey]}</b>
    </div>`).join('') || '<div class="meta">데이터가 없습니다</div>';
}

$('#statsBtn').onclick = async () => {
  try {
    const s = await loadStats();
    $('#statsBody').innerHTML = `
      <div class="meta">여행 ${s.trip_count}번 · 도시 ${s.place_count}곳 · 나라 ${s.country_count}개 · 사진 ${s.photo_count}장 · 총 ${s.total_km.toLocaleString()}km 이동 (지구 ${(s.total_km / 40075).toFixed(2)}바퀴)</div>
      <div class="stats-grid">
        <div><h4>연도별 방문 도시 수</h4>${bars(s.by_year, 'year', 'places', '년')}</div>
        <div><h4>나라별 방문 도시 수</h4>${bars(s.by_country, 'country', 'places')}</div>
      </div>`;
    $('#statsDialog').showModal();
    requestAnimationFrame(() => $('#statsBody').querySelectorAll('.bar i').forEach(i => { i.style.width = i.dataset.w + '%'; }));
  } catch (err) { toast(err.message, true); }
};

// ───────── 검색 · 필터 · 정렬 ─────────
let searchTimer;
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {   // 글자를 칠 때마다가 아니라 멈춘 뒤 0.3초에 한 번만 요청
    state.filters.q = e.target.value.trim();
    if (state.view !== 'list') backToList();
    loadTrips().catch(err => toast(err.message, true));
  }, 300);
});
$('#yearFilter').onchange = (e) => {
  state.filters.year = e.target.value;
  if (state.view !== 'list') backToList();
  loadTrips().catch(err => toast(err.message, true));
};
$('#sortSelect').onchange = (e) => {
  state.filters.sort = e.target.value;
  loadTrips().catch(err => toast(err.message, true));
};

$('#homeBtn').onclick = () => { stopTrip(); exitGallery(); globe.flyHome(); };

// ───────── 사진 궤도 갤러리 ─────────
// GET /api/photos 로 모든 사진을 받아 지구 주위 고리에 띄운다. 사진을 누르면 그 장소로 간다
function exitGallery() {
  if (!globe.galleryOpen()) return;
  globe.closeGallery();
  $('#galleryBtn').textContent = '🪐 사진 궤도';
}
$('#galleryBtn').onclick = async () => {
  if (globe.galleryOpen()) { exitGallery(); globe.flyHome(); return; }
  stopTrip();
  try {
    const photos = await api.getAllPhotos();
    if (!photos.length) { toast('아직 올린 사진이 없습니다', true); return; }
    globe.openGallery(photos, (ph) => {
      $('#galleryBtn').textContent = '🪐 사진 궤도';
      openPlace(ph.place_id);
    });
    $('#galleryBtn').textContent = '✕ 궤도 닫기';
    toast(`사진 ${photos.length}장이 궤도에 올랐습니다. 사진을 누르면 그 장소로 날아갑니다`);
  } catch (err) { toast(err.message, true); }
};

// ───────── 지금 이 순간의 지구 (실시간 낮·밤) ─────────
let sunMode = 'real';
function updateSunChip() {
  const h = state.home;
  const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  const day = globe.isDaytime(h.lat, h.lng);
  $('#sunChip').textContent = sunMode === 'real'
    ? `${day ? '☀️' : '🌙'} 실시간 낮·밤 · 서울 ${time} ${day ? '낮' : '밤'}`
    : '💡 항상 밝게 보기';
}
$('#sunChip').onclick = () => {
  sunMode = sunMode === 'real' ? 'bright' : 'real';
  globe.setLightMode(sunMode);
  updateSunChip();
  if (sunMode === 'real') {
    const s = globe.subsolarPoint();
    toast(`지금 태양은 위도 ${s.lat.toFixed(1)}°, 경도 ${s.lng.toFixed(1)}° 바로 위에 있습니다`);
  }
};
updateSunChip();
setInterval(updateSunChip, 60000);

// ───────── 나라 이름 켜고 끄기 ─────────
let namesOn = true;
$('#namesChip').onclick = () => {
  namesOn = !namesOn;
  globe.setNamesVisible(namesOn);
  $('#namesChip').textContent = namesOn ? '🏷️ 나라 이름 켜짐' : '🏷️ 나라 이름 꺼짐';
};

// 닫기 버튼 공통 처리
document.addEventListener('click', (e) => {
  if (e.target.matches('[data-close]')) e.target.closest('dialog').close();
});

// ───────── 시작 ─────────
// 처음 접속하면 오프닝(우주에서 지구로 날아오기)을 보여 준 뒤 화면을 띄운다
(async function start() {
  $('#intro').onclick = () => globe.skipIntro();
  try {
    state.home = await api.getHome();
    globe.setHome(state.home);
    const intro = globe.playIntro();
    await loadTrips();   // 오프닝이 도는 동안 데이터를 미리 받아 둔다
    await intro;
    document.body.classList.remove('intro');
    await loadStats();   // 패널이 나타날 때 통계 숫자가 0부터 올라가게
  } catch (err) {
    document.body.classList.remove('intro');
    $('#panel').innerHTML = '<div class="empty">서버에 연결할 수 없습니다.<br>python server.py 로 서버를 실행했는지 확인하세요.</div>';
    toast(err.message, true);
  }
})();
