import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

// 主页小书架 3D（2026-12-15 定版）：真实的书——封面/书脊都贴书库真实封面图，
// 不画程序化假封面假字；没封面的书只用素色布面，不编字。
// 默认书脊陈列，点书脊转封面朝外，再点封面进阅读器；拖动换位。
// 书自然居中分布、不排满一层、不悬空（底边落在层板上）。书库整页不动。

export type ShelfBook3D = {
  id: string; title: string; author?: string; cover?: string; pct: number; pages?: number;
};

type Props = {
  books: ShelfBook3D[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onReorder: (dragId: string, overId: string) => void;
  onOpen: (id: string) => void;
};

// 没封面时的素色布面（无字）
const CLOTH = ['#33415c', '#33523f', '#6e5136', '#5f3a30', '#4a3a52', '#2f4a44'];

function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// 真实封面贴图：封面整图裁切铺满；书脊取封面左缘一条真实画面 + 明暗，不画字。
function realCoverTextures(book: ShelfBook3D, cloth: string) {
  const coverCanvas = makeCanvas(384, 576);
  const spineCanvas = makeCanvas(96, 576);
  const paintPlain = () => {
    const cctx = coverCanvas.getContext('2d')!;
    cctx.fillStyle = cloth; cctx.fillRect(0, 0, 384, 576);
    const sctx = spineCanvas.getContext('2d')!;
    sctx.fillStyle = cloth; sctx.fillRect(0, 0, 96, 576);
    shadeSpine(sctx);
  };
  const shadeSpine = (ctx: CanvasRenderingContext2D) => {
    const g = ctx.createLinearGradient(0, 0, 96, 0);
    g.addColorStop(0, 'rgba(0,0,0,.55)');
    g.addColorStop(0.32, 'rgba(255,255,255,.14)');
    g.addColorStop(0.78, 'rgba(0,0,0,.28)');
    g.addColorStop(1, 'rgba(0,0,0,.5)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 96, 576);
  };
  paintPlain();
  const coverTex = new THREE.CanvasTexture(coverCanvas);
  const spineTex = new THREE.CanvasTexture(spineCanvas);
  [coverTex, spineTex].forEach((t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; });
  if (book.cover) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      // 封面：等比裁切铺满（cover-fit）
      const cctx = coverCanvas.getContext('2d')!;
      const scale = Math.max(384 / img.naturalWidth, 576 / img.naturalHeight);
      const dw = img.naturalWidth * scale; const dh = img.naturalHeight * scale;
      cctx.drawImage(img, (384 - dw) / 2, (576 - dh) / 2, dw, dh);
      coverTex.needsUpdate = true;
      // 书脊：取封面左缘约 16% 的真实画面拉满书脊面
      const sctx = spineCanvas.getContext('2d')!;
      const sliceW = Math.max(8, img.naturalWidth * 0.16);
      sctx.drawImage(img, 0, 0, sliceW, img.naturalHeight, 0, 0, 96, 576);
      shadeSpine(sctx);
      spineTex.needsUpdate = true;
    };
    img.onerror = () => { /* 封面加载失败保留素色布面，不编假字 */ };
    img.src = book.cover;
  }
  return { coverTex, spineTex };
}

function pagesTexture() {
  const c = makeCanvas(128, 576);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e9e2d0'; ctx.fillRect(0, 0, 128, 576);
  ctx.strokeStyle = 'rgba(120,105,80,.35)'; ctx.lineWidth = 1;
  for (let y = 4; y < 576; y += 5) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(128, y); ctx.stroke(); }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const PLANK_TOP = -0.93; // 层板上表面，书底落在这里不悬空
const BOOK_W = 1.02; // 封面宽

export const HomeBookshelf3D: React.FC<Props> = ({ books, selectedId, onSelect, onReorder, onOpen }) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ books, selectedId });
  stateRef.current = { books, selectedId };
  const cbRef = useRef({ onSelect, onReorder, onOpen });
  cbRef.current = { onSelect, onReorder, onOpen };

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      mount.textContent = '';
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'none';

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 2, 0.1, 50);
    camera.position.set(0, 0.28, 5.4);
    camera.lookAt(0, -0.08, 0);

    scene.add(new THREE.AmbientLight(0xffe2b8, 0.5));
    const spot = new THREE.SpotLight(0xffb054, 42, 18, 0.62, 0.55, 1.6);
    spot.position.set(0.6, 4.2, 4.0);
    spot.castShadow = true;
    scene.add(spot);
    const fill = new THREE.DirectionalLight(0xfff2dd, 0.65);
    fill.position.set(-3, 2, 5);
    scene.add(fill);

    // 胡桃木书架（压暗高级、收矮）：背板、侧板、层板、顶板
    const wood = new THREE.MeshStandardMaterial({ color: 0x2e1c0e, roughness: 0.78, metalness: 0.03 });
    const woodDark = new THREE.MeshStandardMaterial({ color: 0x180d05, roughness: 0.9 });
    const shelf = new THREE.Group();
    const back = new THREE.Mesh(new THREE.BoxGeometry(5.5, 2.15, 0.14), woodDark);
    back.position.set(0, -0.02, -0.6); back.receiveShadow = true; shelf.add(back);
    const plank = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.18, 1.3), wood);
    plank.position.set(0, PLANK_TOP - 0.09, 0); plank.receiveShadow = true; plank.castShadow = true; shelf.add(plank);
    const top = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.16, 1.3), wood);
    top.position.set(0, 0.94, 0); shelf.add(top);
    [-2.68, 2.68].forEach((x) => {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.15, 1.3), wood);
      side.position.set(x, -0.02, 0); side.castShadow = true; shelf.add(side);
    });
    scene.add(shelf);

    const pagesMat = new THREE.MeshStandardMaterial({ map: pagesTexture(), roughness: 0.95 });
    const group = new THREE.Group();
    scene.add(group);

    type Entry = {
      mesh: THREE.Mesh; targetPos: THREE.Vector3; targetRotY: number; targetScale: number;
      thickness: number; height: number;
    };
    const entries = new Map<string, Entry>();
    let builtKey = '';

    const build = () => {
      const { books: list } = stateRef.current;
      const key = list.map((b) => `${b.id}:${b.cover || ''}`).join('|');
      if (key === builtKey) return;
      builtKey = key;
      entries.forEach((e) => { group.remove(e.mesh); e.mesh.geometry.dispose(); });
      entries.clear();
      list.slice(0, 20).forEach((book, i) => {
        const cloth = CLOTH[i % CLOTH.length];
        const thin = list.length > 12 ? 0.68 : 1; // 20本滚动书架：书脊收薄一层放下
        const thickness = Math.min(0.3, Math.max(0.13, 0.11 + (book.pages || 220) / 1500)) * thin;
        const height = 1.52 - (i % 3) * 0.07;
        // x=封面宽, y=高, z=厚度；+z 真实封面, -x 书脊(真实封面左缘), +x/+y 页边, -z 素色封底
        const geo = new THREE.BoxGeometry(BOOK_W, height, thickness);
        const { coverTex, spineTex } = realCoverTextures(book, cloth);
        const coverMat = new THREE.MeshStandardMaterial({ map: coverTex, roughness: 0.6 });
        const spineMat = new THREE.MeshStandardMaterial({ map: spineTex, roughness: 0.7 });
        const backMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(cloth), roughness: 0.8 });
        const mesh = new THREE.Mesh(geo, [pagesMat, spineMat, pagesMat, pagesMat, coverMat, backMat]);
        mesh.castShadow = true; mesh.receiveShadow = true;
        mesh.userData.bookId = book.id;
        mesh.position.set(0, PLANK_TOP + height / 2, 0);
        mesh.rotation.y = Math.PI / 2;
        group.add(mesh);
        entries.set(book.id, {
          mesh, targetPos: new THREE.Vector3(), targetRotY: Math.PI / 2, targetScale: 1,
          thickness, height,
        });
      });
    };

    const layout = () => {
      build();
      const { books: list, selectedId: sel } = stateRef.current;
      const items = list.slice(0, 20);
      const selIndex = items.findIndex((b) => b.id === sel); // -1 = 默认全书脊
      const gap = items.length > 12 ? 0.028 : 0.045;
      // 自然居中分布：选中书封面朝外占封面宽，其余书脊占厚度，不排满一层
      const widths = items.map((b, i) => {
        const e = entries.get(b.id);
        if (!e) return 0;
        return i === selIndex ? BOOK_W * 1.12 : e.thickness;
      });
      const total = widths.reduce((a, w) => a + w, 0) + gap * Math.max(0, items.length - 1);
      let x = -total / 2;
      items.forEach((book, i) => {
        const e = entries.get(book.id);
        if (!e) return;
        const isSel = i === selIndex;
        const tilt = ((book.id.charCodeAt(0) % 3) - 1) * 0.018;
        if (isSel) {
          e.targetScale = 1.12;
          e.targetPos.set(x + widths[i] / 2, PLANK_TOP + (e.height * 1.12) / 2, 0.16);
          e.targetRotY = -0.14;
        } else {
          e.targetScale = 1;
          e.targetPos.set(x + widths[i] / 2, PLANK_TOP + e.height / 2, -0.04);
          e.targetRotY = Math.PI / 2 + tilt;
        }
        x += widths[i] + gap;
      });
    };

    const resize = () => {
      const w = mount.clientWidth || 600;
      const h = mount.clientHeight || 176;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const fitH = 1.38 / tan;
      const fitW = 3.05 / (tan * camera.aspect);
      camera.position.z = Math.min(8, Math.max(4.1, Math.max(fitH, fitW)));
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    // 拖动换位 + 点书脊转封面 + 点封面打开
    const ray = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let drag: { id: string; x: number; moved: boolean } | null = null;
    const pick = (ev: PointerEvent): string | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObjects(group.children, false)[0];
      return hit ? String(hit.object.userData.bookId) : null;
    };
    const onDown = (ev: PointerEvent) => {
      const id = pick(ev);
      if (id) drag = { id, x: ev.clientX, moved: false };
    };
    const onMove = (ev: PointerEvent) => {
      if (!drag) return;
      if (Math.abs(ev.clientX - drag.x) > 9) drag.moved = true;
      if (!drag.moved) return;
      const over = pick(ev);
      if (over && over !== drag.id) cbRef.current.onReorder(drag.id, over);
    };
    const onUp = () => {
      if (!drag) return;
      const wasDrag = drag.moved;
      const id = drag.id;
      drag = null;
      if (wasDrag) return;
      if (id === stateRef.current.selectedId) cbRef.current.onOpen(id);
      else cbRef.current.onSelect(id);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerup', onUp);

    let raf = 0;
    const tick = () => {
      layout();
      entries.forEach((e) => {
        e.mesh.position.lerp(e.targetPos, 0.13);
        e.mesh.rotation.y += (e.targetRotY - e.mesh.rotation.y) * 0.13;
        const s = e.mesh.scale.x + (e.targetScale - e.mesh.scale.x) * 0.13;
        e.mesh.scale.setScalar(s);
      });
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    tick();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerup', onUp);
      entries.forEach((e) => e.mesh.geometry.dispose());
      renderer.dispose();
      mount.removeChild(renderer.domElement);
    };
  }, []);

  return (
    <div className="one-bookshelf-3d" ref={mountRef} role="img" aria-label="ONE 书库小书架" />
  );
};
