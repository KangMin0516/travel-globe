// 마우스 드래그로 카메라를 대상 주위로 돌리고, 휠로 확대·축소하는 간단한 컨트롤
import * as THREE from 'three';

export class Orbit {
  constructor(camera, dom) {
    this.camera = camera;
    this.target = new THREE.Vector3();
    this.autoRotate = false;
    this.autoRotateSpeed = 1;
    this.minDistance = 1;
    this.maxDistance = 100;
    this.surface = 1;          // 지구 반지름: 표면까지 남은 거리로 감도를 계산한다
    this.rotateSpeed = 0.0035; // 가장 멀리 있을 때의 회전 감도
    this.dTheta = 0; this.dPhi = 0; this.zoom = 1;
    this.dragging = false; this.moved = 0;

    dom.addEventListener('pointerdown', e => { this.dragging = true; this.moved = 0; this.lx = e.clientX; this.ly = e.clientY; });
    addEventListener('pointerup', () => { this.dragging = false; });
    addEventListener('pointermove', e => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lx, dy = e.clientY - this.ly;
      this.lx = e.clientX; this.ly = e.clientY;
      // 가까이 확대할수록 천천히 돌게 한다 (표면까지 거리에 비례)
      const speed = this.rotateSpeed * this.closeness();
      this.dTheta -= dx * speed; this.dPhi -= dy * speed;
      this.moved += Math.abs(dx) + Math.abs(dy);
    });
    dom.addEventListener('wheel', e => { e.preventDefault(); this.zoom *= e.deltaY > 0 ? 1.15 : 0.87; }, { passive: false });
  }

  // 1 = 기본 거리, 표면에 가까워질수록 0에 가까워진다
  closeness() {
    const alt = this.camera.position.distanceTo(this.target) - this.surface;
    return Math.min(1, Math.max(0.08, alt / 3.2));
  }

  update() {
    const offset = this.camera.position.clone().sub(this.target);
    const s = new THREE.Spherical().setFromVector3(offset);
    if (this.autoRotate && !this.dragging) s.theta += 0.0015 * this.autoRotateSpeed;
    // 남은 움직임을 조금씩 반영해서 부드럽게 멈춤
    s.theta += this.dTheta * 0.2; this.dTheta *= 0.8;
    s.phi += this.dPhi * 0.2; this.dPhi *= 0.8;
    // 확대·축소는 표면까지 남은 거리를 기준으로 해서 가까이서도 조금씩 움직이게 한다
    const step = 1 + (this.zoom - 1) * 0.2; this.zoom = 1 + (this.zoom - 1) * 0.8;
    s.radius = this.surface + (s.radius - this.surface) * step;
    s.phi = Math.min(Math.max(s.phi, 0.05), Math.PI - 0.05);
    s.radius = Math.min(Math.max(s.radius, this.minDistance), this.maxDistance);
    offset.setFromSpherical(s);
    this.camera.position.copy(this.target).add(offset);
    this.camera.lookAt(this.target);
  }
}
