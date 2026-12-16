// 3D 지구본: three.js로 지구, 핀, 경로선을 그리고 클릭을 처리한다.
// 서버와는 통신하지 않는다. app.js가 데이터를 넘겨주면 그리기만 한다.
import * as THREE from 'three';
import { Orbit } from './orbit.js';
import { COUNTRIES } from './countries.js';

const R = 1; // 지구 반지름

// 위도·경도 → 3D 좌표
export function toVec(lat, lng, r = R) {
  const phi = (90 - lat) * Math.PI / 180;     // 북극에서 내려온 각도
  const theta = (lng + 180) * Math.PI / 180;  // 경도 각도
  return new THREE.Vector3(
    -r * Math.sin(phi) * Math.cos(theta),
    r * Math.cos(phi),
    r * Math.sin(phi) * Math.sin(theta),
  );
}

// 3D 좌표 → 위도·경도 (toVec을 거꾸로 계산)
export function toLatLng(v) {
  const n = v.clone().normalize();
  const lat = 90 - Math.acos(n.y) * 180 / Math.PI;
  let lng = Math.atan2(n.z, -n.x) * 180 / Math.PI - 180;
  if (lng < -180) lng += 360;
  return { lat: +lat.toFixed(4), lng: +lng.toFixed(4) };
}

export function createGlobe(container, { onPinClick, onGlobePick }) {
  // ── 장면, 카메라, 렌더러 ──
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 1000);
  const HOME_DIST = 4.2; // 기본 화면에서 카메라와 지구 중심 사이 거리
  camera.position.copy(toVec(37.5665, 126.978, HOME_DIST)); // 처음부터 대한민국을 정면으로
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);

  const controls = new Orbit(camera, renderer.domElement);
  controls.autoRotate = false; // 기준이 대한민국이므로 저절로 돌지 않게 한다
  controls.minDistance = 1.2; // 나라가 잘 보이도록 더 가까이 확대할 수 있게 한다
  controls.maxDistance = 8;

  const ambient = new THREE.AmbientLight(0xffffff, 0.9);
  const light = new THREE.DirectionalLight(0xffffff, 2.2);
  scene.add(ambient, light);

  // ── 배경 별 ──
  const starPos = [];
  for (let i = 0; i < 4000; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(60 + Math.random() * 40);
    starPos.push(v.x, v.y, v.z);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.25, transparent: true, opacity: 0.8 })));

  // ── 지구 ──
  const earthMat = new THREE.MeshPhongMaterial({ color: 0x173f73, shininess: 10 });
  const earth = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 64), earthMat);
  scene.add(earth);

  // 위도·경도 격자선 (지구 사진이 없을 때도 지구본처럼 보이게)
  const grid = new THREE.Group();
  const gridMat = new THREE.LineBasicMaterial({ color: 0x6fb6ff, transparent: true, opacity: 0.22 });
  for (let lat = -75; lat <= 75; lat += 15) {
    const pts = [];
    for (let lng = -180; lng <= 180; lng += 3) pts.push(toVec(lat, lng, R * 1.001));
    grid.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gridMat));
  }
  for (let lng = -180; lng < 180; lng += 15) {
    const pts = [];
    for (let lat = -90; lat <= 90; lat += 3) pts.push(toVec(lat, lng, R * 1.001));
    grid.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gridMat));
  }
  scene.add(grid);

  // images/earth.jpg가 있으면 지구 사진을 입히고 격자는 옅게 한다
  new THREE.TextureLoader().load('images/earth.jpg', tex => {
    tex.colorSpace = THREE.SRGBColorSpace;
    earthMat.map = tex;
    earthMat.color.set(0xffffff);
    earthMat.needsUpdate = true;
    gridMat.opacity = 0.08;
  }, undefined, () => { /* 사진이 없으면 격자 지구본으로 둔다 */ });

  // 대기 빛
  scene.add(new THREE.Mesh(
    new THREE.SphereGeometry(R * 1.12, 64, 64),
    new THREE.ShaderMaterial({
      vertexShader: 'varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec3 vN; void main(){ float i = pow(0.65 - dot(vN, vec3(0.0, 0.0, 1.0)), 3.0); gl_FragColor = vec4(0.35, 0.65, 1.0, 1.0) * i; }',
      side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true,
    })));

  // ── 핀과 경로선 ──
  // 핀과 선은 확대할수록 작아지게 해서 화면에서는 늘 비슷한 크기로 보이게 한다
  const pinLayer = new THREE.Group();
  scene.add(pinLayer);
  let pins = [];      // 핀 묶음(막대 + 머리 + 고리)
  let pinHeads = [];  // 클릭 판정용 핀 머리
  let arcs = [];      // 경로선
  let lineScale = 1;  // 지금 경로선 굵기에 쓰인 배율
  const drawnArcs = new Set(); // 이미 그려 본 선은 다시 애니메이션하지 않는다
  const UP = new THREE.Vector3(0, 1, 0);

  function makePin(lat, lng, color, data, dim) {
    const c = new THREE.Color(color);
    const opacity = dim ? 0.3 : 1;
    const H = 0.06; // 막대 길이
    // 지표면 위치에 묶음을 놓고, 묶음의 위쪽(y축)이 지구 바깥을 향하게 돌린다
    const pin = new THREE.Group();
    const base = toVec(lat, lng, R);
    pin.position.copy(base);
    pin.quaternion.setFromUnitVectors(UP, base.clone().normalize());

    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, H, 6),
      new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity }));
    stick.position.y = H / 2;
    const head = new THREE.Mesh(new THREE.SphereGeometry(data.selected ? 0.022 : 0.016, 16, 16),
      new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity }));
    head.position.y = H;
    head.userData = data;
    pin.add(stick, head);
    if (!dim) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.014, 0.02, 32),
        new THREE.MeshBasicMaterial({ color: c, transparent: true, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2; // 지표면에 눕힌다
      ring.position.y = 0.002;
      ring.userData.phase = Math.random();
      pin.add(ring);
      pin.userData.ring = ring;
    }
    pinLayer.add(pin);
    pins.push(pin);
    pinHeads.push(head);
  }

  function tube(curve, scale) {
    return new THREE.TubeGeometry(curve, 80, 0.004 * scale, 6, false);
  }

  // 두 지점을 잇는 곡선: 가운데를 지구 바깥으로 들어 올려 무지개처럼 휘게 한다
  function arcCurve(a, b) {
    const p1 = toVec(a.lat, a.lng), p2 = toVec(b.lat, b.lng);
    const lift = 1 + p1.distanceTo(p2) * 0.45;
    const mid = p1.clone().add(p2).multiplyScalar(0.5).normalize().multiplyScalar(R * lift);
    return new THREE.QuadraticBezierCurve3(p1, mid, p2);
  }

  function makeArc(a, b, color, dim, delay) {
    if (toVec(a.lat, a.lng).distanceTo(toVec(b.lat, b.lng)) < 0.001) return;
    const curve = arcCurve(a, b);
    const mesh = new THREE.Mesh(tube(curve, lineScale), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: dim ? 0.2 : 0.85 }));
    pinLayer.add(mesh);
    const key = `${a.lat},${a.lng}>${b.lat},${b.lng}`;
    const isNew = !drawnArcs.has(key);
    drawnArcs.add(key);
    arcs.push({ mesh, curve, start: isNew ? performance.now() + delay : 0 });
  }

  let home = { lat: 37.5665, lng: 126.978 };

  // app.js가 여행 목록을 넘겨주면 핀과 선을 모두 다시 그린다
  function setTrips(trips, selectedTripId = null, selectedPlaceId = null) {
    pinLayer.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    pinLayer.clear();
    pins = []; pinHeads = []; arcs = [];
    makePin(home.lat, home.lng, '#ffffff', { home: true, name: '서울 (출발지)' }, false);
    let delay = Math.max(0, introUntil - performance.now()) + 300; // 오프닝이 끝난 뒤부터 그린다
    trips.forEach(trip => {
      const dim = selectedTripId !== null && trip.id !== selectedTripId;
      let prev = home;
      trip.places.forEach(p => {
        makePin(p.lat, p.lng, trip.color,
          { placeId: p.id, tripId: trip.id, name: `${p.name} · ${trip.title}`, selected: p.id === selectedPlaceId,
            cover: p.cover_url, photos: p.photo_count }, dim);
        makeArc(prev, p, trip.color, dim, delay);
        delay += 250;
        prev = p;
      });
    });
  }

  // ── 카메라 이동 ──
  // 지금 방향에서 목표 방향으로 지구 둘레를 따라 돌면서(구면 보간) 거리도 함께 바꾼다
  let fly = null;
  let introUntil = 0;
  function flyToDir(dir, dist, dur = 1400, delay = 0) {
    controls.autoRotate = false;
    label.style.display = 'none'; // 화면이 움직이면 핀 미리보기는 숨긴다
    fly = {
      fromDir: camera.position.clone().normalize(), fromLen: camera.position.length(),
      toDir: dir.clone().normalize(), toLen: dist, t0: performance.now() + delay, dur,
    };
  }
  function flyTo(lat, lng, dist = 2.4) {
    flyToDir(toVec(lat, lng), dist);
  }

  // ── 오프닝: 우주 멀리서 날아와 대한민국 앞에 멈춘다 ──
  function playIntro(duration = 2800) {
    const from = toVec(home.lat - 15, home.lng - 160).normalize(); // 지구 반대편 먼 곳에서 출발
    camera.position.copy(from.clone().multiplyScalar(28));
    flyToDir(toVec(home.lat, home.lng), HOME_DIST, duration - 300, 300);
    introUntil = performance.now() + duration;
    return new Promise(resolve => { introDone = resolve; setTimeout(() => skipIntro(), duration); });
  }
  let introDone = null;
  function skipIntro() {
    if (!introDone) return;
    if (fly) fly.t0 = -Infinity;             // 다음 프레임에 바로 도착
    const now = performance.now();
    arcs.forEach(a => { if (a.start > now) a.start = now + (a.start - introUntil); });
    introUntil = now;
    const done = introDone; introDone = null; done();
  }

  // ── 여행 경로 재생: 비행기가 곡선을 따라 날아가고 카메라가 따라간다 ──
  let plane = null, leg = null;
  function makePlane() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.07, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.034, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.35, depthWrite: false }));
    g.add(body, glow);
    return g;
  }
  // 한 구간(a → b)을 날아가고, 도착하면 Promise가 끝난다
  function flyLeg(a, b) {
    return new Promise(resolve => {
      if (!plane) { plane = makePlane(); scene.add(plane); }
      fly = null;
      label.style.display = 'none';
      controls.autoRotate = false;
      const curve = arcCurve(a, b);
      const dur = Math.min(3600, Math.max(1600, curve.getLength() * 1300)); // 먼 곳일수록 오래 난다
      leg = { curve, t0: performance.now(), dur, resolve };
    });
  }
  // 재생을 끝내거나 멈춘다. points를 주면 전체 경로가 보이게 카메라를 뺀다
  function endRoute(points = null) {
    if (leg) { const r = leg.resolve; leg = null; r(); }
    if (plane) { scene.remove(plane); plane.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); plane = null; }
    if (points && points.length) {
      const center = points.reduce((s, p) => s.add(toVec(p.lat, p.lng)), new THREE.Vector3()).normalize();
      const spread = Math.max(...points.map(p => center.angleTo(toVec(p.lat, p.lng))));
      flyToDir(center, Math.min(4.6, Math.max(2.4, 2.2 + spread * 2.6)), 1800);
    }
  }
  // 기본 화면: 출발지(대한민국)를 정면으로 보는 위치로 돌아간다
  function flyHome() {
    flyTo(home.lat, home.lng, HOME_DIST);
  }

  // ── 위치 선택 모드 (장소 등록 때 지구본을 클릭해 좌표를 고른다) ──
  let pickMode = false;
  const marker = new THREE.Mesh(new THREE.SphereGeometry(0.016, 16, 16), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  marker.visible = false;
  scene.add(marker);
  function setPickMode(on) {
    pickMode = on;
    renderer.domElement.style.cursor = on ? 'crosshair' : 'default';
    if (on) controls.autoRotate = false;
  }
  function setMarker(lat, lng) {
    if (lat === null || lat === undefined || isNaN(lat) || isNaN(lng)) { marker.visible = false; return; }
    marker.position.copy(toVec(lat, lng, R * 1.02));
    marker.visible = true;
  }

  // ── 지금 이 순간의 지구: 실제 태양 위치로 낮과 밤을 비춘다 ──
  // 태양이 머리 위에 있는 지점(위도 = 태양의 적위, 경도 = 그 시각에 정오인 곳)을 계산한다
  function subsolarPoint(date = new Date()) {
    const start = Date.UTC(date.getUTCFullYear(), 0, 0);
    const day = (date.getTime() - start) / 86400000;                         // 1월 1일부터 지난 날 수
    const decl = -23.44 * Math.cos(2 * Math.PI / 365 * (day + 10));          // 지구 자전축 기울기 때문에 ±23.44° 사이를 오간다
    const b = 2 * Math.PI * (day - 81) / 364;
    const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b); // 균시차(분): 공전 궤도가 타원인 것과 자전축 기울기 때문에 진짜 정오가 시계와 어긋나는 정도
    const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
    let lng = -15 * (utcHours - 12 + eot / 60);                              // 지구는 1시간에 15°씩 돈다
    lng = ((lng + 540) % 360) - 180;
    return { lat: decl, lng };
  }
  let lightMode = 'real';   // real: 실제 낮·밤, bright: 항상 밝게
  let sunVec = new THREE.Vector3(1, 0, 0);
  function updateSun() {
    const s = subsolarPoint();
    sunVec = toVec(s.lat, s.lng).normalize();
    if (lightMode === 'real') {
      light.position.copy(sunVec).multiplyScalar(10);
      ambient.intensity = 0.18;   // 밤인 쪽도 완전히 까맣지는 않게
      light.intensity = 3.0;
    } else {
      ambient.intensity = 0.9;
      light.intensity = 2.2;
    }
  }
  function setLightMode(mode) { lightMode = mode; updateSun(); }
  function isDaytime(lat, lng) { return toVec(lat, lng).dot(sunVec) > 0; } // 태양 쪽을 향하면 낮
  updateSun();
  setInterval(updateSun, 60000); // 1분마다 태양 위치를 다시 계산

  // ── 사진 궤도 갤러리: 사진들이 지구에서 떠올라 고리처럼 돈다 ──
  // tilt가 고리 면을 기울이고, 그 안의 gallery가 고리 축을 따라 돈다
  const tilt = new THREE.Group();
  const gallery = new THREE.Group();
  tilt.add(gallery);
  scene.add(tilt);
  const texLoader = new THREE.TextureLoader();
  const ORBIT_R = 1.95, CARD_H = 0.3;
  let cards = [], galleryClosing = 0, onGalleryPick = null, hoveredCard = null;

  function openGallery(photos, onPick) {
    clearGallery();
    onGalleryPick = onPick;
    galleryClosing = 0;
    const now = performance.now();
    photos.forEach((ph, i) => {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0 });
      const card = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      card.userData = {
        photo: ph, aspect: 1.5, hover: 0,
        angle: i / photos.length * Math.PI * 2,           // 고리 위 자리
        from: toVec(ph.lat, ph.lng, R * 1.01),            // 사진이 찍힌 장소에서 떠오른다
        born: now + i * 80,
      };
      texLoader.load(ph.url, tex => {
        tex.colorSpace = THREE.SRGBColorSpace;
        mat.map = tex;
        mat.needsUpdate = true;
        card.userData.aspect = Math.min(1.8, Math.max(0.6, tex.image.width / tex.image.height)); // 사진 비율 유지
      });
      gallery.add(card);
      cards.push(card);
    });
    // 카메라가 볼 방향(대한민국 쪽)을 정하고, 고리 면이 시선과 20°만 기울어 토성 고리처럼 비스듬히 보이게 한다
    const view = toVec(home.lat, home.lng).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const side = up.clone().sub(view.clone().multiplyScalar(up.dot(view))).normalize(); // 화면 위쪽 방향
    const normal = side.multiplyScalar(Math.cos(0.35)).add(view.clone().multiplyScalar(Math.sin(0.35))).normalize();
    tilt.quaternion.setFromUnitVectors(up, normal);
    gallery.rotation.set(0, 0, 0);
    flyToDir(view, 5.6, 1600);
  }
  // 사진들이 원래 장소로 내려앉으며 사라진다
  function closeGallery() {
    if (cards.length && !galleryClosing) galleryClosing = performance.now();
    hoveredCard = null;
  }
  function clearGallery() {
    cards.forEach(c => { c.geometry.dispose(); if (c.material.map) c.material.map.dispose(); c.material.dispose(); });
    gallery.clear();
    cards = [];
    galleryClosing = 0;
  }
  const galleryOpen = () => cards.length > 0 && !galleryClosing;

  function updateGallery(now, dt, ease) {
    if (!cards.length) return;
    if (!galleryClosing) gallery.rotation.y += dt * 0.07; // 천천히 공전
    const inv = tilt.quaternion.clone().multiply(gallery.quaternion).invert(); // 고리의 회전을 되돌리는 회전
    cards.forEach(card => {
      const u = card.userData;
      const k = galleryClosing
        ? 1 - Math.min(1, (now - galleryClosing) / 800)
        : Math.min(1, Math.max(0, (now - u.born) / 1100));
      const e = ease(k);
      const target = new THREE.Vector3(Math.cos(u.angle) * ORBIT_R, Math.sin(u.angle * 3) * 0.1, Math.sin(u.angle) * ORBIT_R);
      const from = u.from.clone().applyQuaternion(inv);    // 고리가 돌아도 장소 위치는 그대로
      card.position.lerpVectors(from, target, e);
      card.position.addScaledVector(from.clone().normalize(), Math.sin(e * Math.PI) * 0.3); // 솟아올랐다가 궤도로
      u.hover += ((card === hoveredCard ? 1 : 0) - u.hover) * 0.15;
      const s = (0.1 + 0.9 * e) * (1 + u.hover * 0.4);
      card.scale.set(CARD_H * u.aspect * s, CARD_H * s, 1);
      card.material.opacity = Math.min(1, e * 1.5);
      card.quaternion.copy(inv).multiply(camera.quaternion); // 항상 카메라를 바라본다
    });
    if (galleryClosing && now - galleryClosing > 800) clearGallery();
  }

  // ── 나라 이름 ──
  // 지구 위 좌표를 화면 좌표로 바꿔 글자(div)를 그 자리에 띄운다
  const nameLayer = document.createElement('div');
  nameLayer.className = 'country-layer';
  container.appendChild(nameLayer);
  const countryLabels = COUNTRIES.map(([name, lat, lng, tier]) => {
    const el = document.createElement('div');
    el.className = `country-label tier${tier}`;
    el.textContent = name;
    nameLayer.appendChild(el);
    return { el, pos: toVec(lat, lng, R * 1.01), tier };
  });
  let namesOn = true;
  // 등급별로 보이기 시작하는 카메라 거리: 1등급은 항상, 2·3등급은 확대해야 보인다
  const TIER_DIST = { 1: Infinity, 2: 3.4, 3: 2.4 };
  function updateNames() {
    const show = namesOn && !galleryOpen();
    nameLayer.style.display = show ? 'block' : 'none';
    if (!show) return;
    const w = container.clientWidth, h = container.clientHeight;
    const dist = camera.position.length();
    countryLabels.forEach(c => {
      // 지구 앞면을 향할수록 진하게, 가장자리로 갈수록 옅게, 뒤편이면 숨김
      const facing = c.pos.clone().normalize().dot(camera.position.clone().sub(c.pos).normalize());
      const byTier = Math.min(1, Math.max(0, (TIER_DIST[c.tier] - dist) / 0.4));
      const alpha = Math.min(1, Math.max(0, (facing - 0.15) / 0.25)) * byTier;
      if (alpha <= 0.02) { c.el.style.opacity = 0; return; }
      const p = c.pos.clone().project(camera);
      c.el.style.opacity = alpha;
      c.el.style.transform = `translate(-50%, -50%) translate(${(p.x + 1) / 2 * w}px, ${(1 - p.y) / 2 * h}px)`;
    });
  }
  function setNamesVisible(on) { namesOn = on; }

  // ── 마우스 처리 ──
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
  const label = document.createElement('div');
  label.className = 'globe-label';
  container.appendChild(label);

  function cast(e, targets) {
    const rect = renderer.domElement.getBoundingClientRect();
    mouse.set((e.clientX - rect.left) / rect.width * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    return ray.intersectObjects(targets)[0];
  }

  renderer.domElement.addEventListener('mousemove', e => {
    if (pickMode) { label.style.display = 'none'; return; }
    if (galleryOpen()) {
      const h = cast(e, cards);
      hoveredCard = h ? h.object : null;
      renderer.domElement.style.cursor = h ? 'pointer' : 'default';
      if (!h) { label.style.display = 'none'; return; }
      const ph = h.object.userData.photo;
      const r = container.getBoundingClientRect();
      label.classList.remove('with-photo');
      label.textContent = `${ph.caption || '사진'} · ${ph.place_name}`;
      label.style.left = e.clientX - r.left + 14 + 'px';
      label.style.top = e.clientY - r.top + 'px';
      label.style.display = 'block';
      return;
    }
    const hit = cast(e, pinHeads);
    renderer.domElement.style.cursor = hit ? 'pointer' : 'default';
    if (!hit) { label.style.display = 'none'; return; }
    const rect = container.getBoundingClientRect();
    const d = hit.object.userData;
    const name = String(d.name).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    label.classList.toggle('with-photo', !!d.cover);
    label.innerHTML = d.cover
      ? `<img src="${d.cover}" alt=""><div>${name}<small>📷 사진 ${d.photos}장 · 눌러서 사진첩 열기</small></div>`
      : name;
    label.style.left = e.clientX - rect.left + 14 + 'px';
    label.style.top = e.clientY - rect.top + 'px';
    label.style.display = 'block';
  });

  // 마우스가 지구본 밖으로 나가면 미리보기를 숨긴다
  renderer.domElement.addEventListener('mouseleave', () => { label.style.display = 'none'; });

  renderer.domElement.addEventListener('click', e => {
    if (controls.moved > 5) return; // 드래그한 것은 클릭으로 치지 않는다
    if (pickMode) {
      const hit = cast(e, [earth]);
      if (hit) {
        const { lat, lng } = toLatLng(hit.point);
        setMarker(lat, lng);
        onGlobePick(lat, lng);
      }
      return;
    }
    if (galleryOpen()) {
      const h = cast(e, cards);
      if (h) { const ph = h.object.userData.photo; closeGallery(); label.style.display = 'none'; onGalleryPick(ph); }
      return;
    }
    const hit = cast(e, pinHeads);
    if (hit && !hit.object.userData.home) onPinClick(hit.object.userData);
  });

  // ── 애니메이션 루프 ──
  let lastNow = performance.now();
  function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min(0.1, (now - lastNow) / 1000);
    lastNow = now;
    // 확대 배율: 기본 거리에서 1, 표면에 가까워질수록 작아진다
    const scale = Math.min(1, Math.max(0.1, (camera.position.length() - R) / 3.2));
    pins.forEach(pin => {
      pin.scale.setScalar(scale);
      const ring = pin.userData.ring;
      if (ring) {
        const k = (now / 1600 + ring.userData.phase) % 1;
        ring.scale.setScalar(1 + k * 2);
        ring.material.opacity = 1 - k;
      }
    });
    // 경로선 굵기는 배율이 15% 넘게 바뀌었을 때만 다시 만든다
    if (Math.abs(scale - lineScale) / lineScale > 0.15) {
      lineScale = scale;
      arcs.forEach(a => { a.mesh.geometry.dispose(); a.mesh.geometry = tube(a.curve, lineScale); });
    }
    arcs.forEach(a => {
      const k = Math.min(Math.max((now - a.start) / 1400, 0), 1); // 그려지는 진행률
      const total = a.mesh.geometry.index.count;
      a.mesh.geometry.setDrawRange(0, Math.floor(total * k / 3) * 3);
    });
    if (marker.visible) marker.scale.setScalar((1 + Math.sin(now / 150) * 0.3) * scale); // 핀처럼 확대할수록 작게
    const ease = k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2); // 천천히 출발해서 천천히 도착
    updateGallery(now, dt, ease);
    if (lightMode === 'bright') light.position.copy(camera.position).multiplyScalar(3); // 보는 쪽에서 비춘다
    if (fly) {
      const k = Math.min(Math.max((now - fly.t0) / fly.dur, 0), 1);
      const e = ease(k);
      const turn = new THREE.Quaternion().setFromUnitVectors(fly.fromDir, fly.toDir);
      const dir = fly.fromDir.clone().applyQuaternion(new THREE.Quaternion().slerp(turn, e));
      camera.position.copy(dir.multiplyScalar(THREE.MathUtils.lerp(fly.fromLen, fly.toLen, e)));
      if (k === 1) fly = null;
    }
    if (leg) {
      const k = Math.min((now - leg.t0) / leg.dur, 1);
      const t = ease(k);
      const pos = leg.curve.getPoint(t);
      plane.position.copy(pos);
      plane.quaternion.setFromUnitVectors(UP, leg.curve.getTangent(Math.min(t, 0.999))); // 날아가는 방향을 바라봄
      plane.scale.setScalar(scale);
      camera.position.lerp(pos.clone().normalize().multiplyScalar(2.7), 0.06); // 비행기 위에서 따라감
      if (k === 1) { const r = leg.resolve; leg = null; r(); }
    }
    // 자동 이동 중에는 마우스 컨트롤의 거리 제한을 적용하지 않는다 (오프닝은 아주 멀리서 시작)
    if (fly || leg) camera.lookAt(0, 0, 0);
    else controls.update();
    camera.updateMatrixWorld();
    updateNames();
    renderer.render(scene, camera);
  }
  requestAnimationFrame(animate);

  // 오른쪽 패널에 가리지 않도록 지구본이 화면 왼쪽 가운데에 보이게 한다
  function fitView() {
    const w = container.clientWidth, h = container.clientHeight;
    camera.aspect = w / h;
    if (w > 900) camera.setViewOffset(w, h, 180, 0, w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }
  fitView();
  new ResizeObserver(fitView).observe(container);

  return {
    setTrips, flyTo, flyHome, setPickMode, setMarker,
    playIntro, skipIntro, flyLeg, endRoute,
    isPlaying: () => !!plane,
    setLightMode, isDaytime, subsolarPoint, setNamesVisible,
    openGallery, closeGallery, galleryOpen,
    setHome(h) { home = h; if (!fly) camera.position.copy(toVec(h.lat, h.lng, HOME_DIST)); },
  };
}
