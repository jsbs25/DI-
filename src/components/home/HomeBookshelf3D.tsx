import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

// 主页小书架 3D（2026-12-15 规格，只取手法，品牌 ONE）：
// Three.js 程序化书：封面/书脊 Canvas 纹理、书芯页边、厚度按页数、微倾斜；
// 胡桃木书架 + 琥珀聚光 + 暗角；SPINE OUT / FACE OUT / LAY FLAT 弹簧过渡。
// 真实书数据由父组件传入；书库整页不动。

export type ShelfBook3D = {
  id: string; title: string; author?: string; cover?: string; pct: number; pages?: number;
};

type Props = {
  books: ShelfBook3D[];
  selectedId: string | null;
  mode: 'spine' | 'face' | 'flat';
  onSelect: (id: string) => void;
  onReorder: (dragId: string, overId: string) => void;
  onOpen: (id: string) => void;
};

const SPINE_COLORS = ['#2e4057', '#33523f', '#8a6a48', '#7a4a3a', '#96714a', '#2f4a3e', '#5b3a4a'];

function canvasTexture(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, w = 256, h = 384) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function coverTexture(book: ShelfBook3D, color: string) {
  const tex = canvasTexture((ctx, w, h) => {
    ctx.fillStyle = color; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(217,184,120,.8)'; ctx.lineWidth = 3;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = '#f0e6d2'; ctx.textAlign = 'center';
    ctx.font = '700 34px Georgia, "Songti SC", serif';
    const title = book.title.length > 18 ? `${book.title.slice(0, 18)}…` : book.title;
    title.split('').reduce<string[]>((lines, ch) => {
      const last = lines[lines.length - 1] || '';
      if (ctx.measureText(last + ch).width > w - 56 && last) lines.push(ch);
      else lines[lines.length - 1] = last + ch;
      return lines;
    }, ['']).slice(0, 5).forEach((line, i) => ctx.fillText(line, w / 2, 92 + i * 44));
    if (book.author) {
      ctx.font = '20px Georgia, serif'; ctx.fillStyle = 'rgba(240,230,210,.75)';
      ctx.fillText(book.author.slice(0, 22), w / 2, h - 52);
    }
    ctx.font = '600 20px ui-monospace, monospace'; ctx.fillStyle = '#d9b878';
    ctx.fillText(`${book.pct}%`, w / 2, h - 24);
  });
  if (book.cover) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const c = tex.image as HTMLCanvasElement;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0, c.width, c.height);
      tex.needsUpdate = true;
    };
    img.src = book.cover;
  }
  return tex;
}

function spineTexture(book: ShelfBook3D, color: string) {
  return canvasTexture((ctx, w, h) => {
    ctx.fillStyle = color; ctx.fillRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, 'rgba(0,0,0,.5)'); grad.addColorStop(0.35, 'rgba(255,255,255,.16)');
    grad.addColorStop(0.8, 'rgba(0,0,0,.3)');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(217,184,120,.9)';
    ctx.fillRect(10, 26, w - 20, 3); ctx.fillRect(10, h - 30, w - 20, 3);
    ctx.save();
    ctx.translate(w / 2, h / 2); ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = 'rgba(240,226,198,.95)'; ctx.textAlign = 'center';
    ctx.font = '600 25px Georgia, "Songti SC", serif';
    ctx.fillText(book.title.slice(0, 26), 0, 8);
    ctx.restore();
  }, 96, 384);
}

function pagesTexture() {
  return canvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#e9e2d0'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(120,105,80,.35)'; ctx.lineWidth = 1;
    for (let y = 4; y < h; y += 5) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  }, 128, 384);
}

export const HomeBookshelf3D: React.FC<Props> = ({ books, selectedId, mode, onSelect, onReorder, onOpen }) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ books, selectedId, mode });
  stateRef.current = { books, selectedId, mode };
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
    camera.position.set(0, 0.55, 7.4);
    camera.lookAt(0, 0.1, 0);

    scene.add(new THREE.AmbientLight(0xffe2b8, 0.55));
    const spot = new THREE.SpotLight(0xffb054, 55, 18, 0.62, 0.55, 1.6);
    spot.position.set(0.6, 4.6, 4.2);
    spot.castShadow = true;
    scene.add(spot);
    const fill = new THREE.DirectionalLight(0xfff2dd, 0.7);
    fill.position.set(-3, 2, 5);
    scene.add(fill);

    // 胡桃木书架：背板、侧板、层板
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3719, roughness: 0.72, metalness: 0.04 });
    const woodDark = new THREE.MeshStandardMaterial({ color: 0x38220f, roughness: 0.85 });
    const shelf = new THREE.Group();
    const back = new THREE.Mesh(new THREE.BoxGeometry(7.6, 3.1, 0.16), woodDark);
    back.position.set(0, 0.35, -0.72); back.receiveShadow = true; shelf.add(back);
    const plank = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.22, 1.55), wood);
    plank.position.set(0, -1.08, 0); plank.receiveShadow = true; plank.castShadow = true; shelf.add(plank);
    const top = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.2, 1.55), wood);
    top.position.set(0, 1.92, 0); shelf.add(top);
    [-3.72, 3.72].forEach((x) => {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.2, 1.55), wood);
      side.position.set(x, 0.42, 0); side.castShadow = true; shelf.add(side);
    });
    scene.add(shelf);

    const pages = pagesTexture();
    const pagesMat = new THREE.MeshStandardMaterial({ map: pages, roughness: 0.95 });
    const group = new THREE.Group();
    scene.add(group);

    type Entry = { mesh: THREE.Mesh; targetPos: THREE.Vector3; targetRot: THREE.Euler; targetScale: number };
    const entries = new Map<string, Entry>();
    let builtKey = '';

    const build = () => {
      const { books: list } = stateRef.current;
      const key = list.map((b) => b.id).join('|');
      if (key === builtKey) return;
      builtKey = key;
      entries.forEach((e) => { group.remove(e.mesh); e.mesh.geometry.dispose(); });
      entries.clear();
      list.slice(0, 14).forEach((book, i) => {
        const color = SPINE_COLORS[i % SPINE_COLORS.length];
        const thickness = Math.min(0.34, Math.max(0.15, 0.13 + (book.pages || 220) / 1400));
        const height = 2.05 - (i % 3) * 0.12;
        const geo = new THREE.BoxGeometry(thickness, height, 1.42);
        const coverMat = new THREE.MeshStandardMaterial({ map: coverTexture(book, color), roughness: 0.62 });
        const spineMat = new THREE.MeshStandardMaterial({ map: spineTexture(book, color), roughness: 0.7 });
        const backMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.75 });
        // +x 页边, -x 书脊, +y 页边, -y 页边, +z 封面, -z 封底
        const mesh = new THREE.Mesh(geo, [pagesMat, spineMat, pagesMat, pagesMat, coverMat, backMat]);
        mesh.castShadow = true; mesh.receiveShadow = true;
        mesh.userData.bookId = book.id;
        mesh.position.set(-3 + i * 0.42, 0, 0);
        group.add(mesh);
        entries.set(book.id, { mesh, targetPos: new THREE.Vector3(), targetRot: new THREE.Euler(), targetScale: 1 });
      });
    };

    const layout = () => {
      build();
      const { books: list, selectedId: sel, mode: m } = stateRef.current;
      const items = list.slice(0, 14);
      const selIndex = Math.max(0, items.findIndex((b) => b.id === sel));
      let x = -3.25;
      items.forEach((book, i) => {
        const e = entries.get(book.id);
        if (!e) return;
        const thickness = Math.min(0.34, Math.max(0.15, 0.13 + (book.pages || 220) / 1400));
        const isSel = i === selIndex;
        const tilt = ((book.id.charCodeAt(0) % 3) - 1) * 0.022;
        if (isSel && m === 'face') {
          e.targetPos.set(2.35, 0.18, 0.42);
          e.targetRot.set(-0.04, -0.16, 0);
          e.targetScale = 1.22;
          x += 0.1;
        } else if (isSel && m === 'flat') {
          e.targetPos.set(2.1, -0.82, 0.55);
          e.targetRot.set(-Math.PI / 2 + 0.16, 0, -0.08);
          e.targetScale = 1.18;
          x += 0.1;
        } else {
          e.targetPos.set(x + thickness / 2, 0.02, -0.05);
          e.targetRot.set(0, Math.PI / 2, tilt);
          e.targetScale = 1;
          x += thickness + 0.055;
        }
      });
    };

    const resize = () => {
      const w = mount.clientWidth || 600;
      const h = mount.clientHeight || 230;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.position.z = w < 480 ? 8.6 : 7.4;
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
    const onUp = (ev: PointerEvent) => {
      if (!drag) return;
      const wasDrag = drag.moved;
      const id = drag.id;
      drag = null;
      if (wasDrag) return;
      const { selectedId: sel, mode: m } = stateRef.current;
      if (id === sel && m !== 'spine') cbRef.current.onOpen(id);
      else cbRef.current.onSelect(id);
      void ev;
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerup', onUp);

    let raf = 0;
    const tick = () => {
      layout();
      entries.forEach((e) => {
        e.mesh.position.lerp(e.targetPos, 0.13);
        e.mesh.rotation.x += (e.targetRot.x - e.mesh.rotation.x) * 0.13;
        e.mesh.rotation.y += (e.targetRot.y - e.mesh.rotation.y) * 0.13;
        e.mesh.rotation.z += (e.targetRot.z - e.mesh.rotation.z) * 0.13;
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
