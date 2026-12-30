/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { TransformedBlueprintItem } from '../types/blueprint';
import { DEFAULT_BASE_RADIUS_CM } from '../utils/blueprintEngine';

interface BlueprintPreview3DProps {
  items: TransformedBlueprintItem[];
  active: boolean;
  height?: number;
  baseRadiusCm?: number;
  hoveredId?: string | null;
}

const SCALE = 0.01; // 100cm = 1 Three.js world unit (meter)

/**
 * Lightweight instanced 3D proxy-box preview for Base Blueprints.
 * Reuses a single box geometry and material, throttles updates via
 * requestAnimationFrame, and pauses rendering completely when `active` is false.
 */
export function BlueprintPreview3D({
  items,
  active,
  height = 440,
  baseRadiusCm = DEFAULT_BASE_RADIUS_CM,
  hoveredId,
}: BlueprintPreview3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    mesh: THREE.InstancedMesh | null;
    geometry: THREE.BoxGeometry;
    material: THREE.MeshStandardMaterial;
    azimuth: number;
    polar: number;
    radius: number;
    dragging: boolean;
    lastX: number;
    lastY: number;
    rafId: number | null;
    needsRender: boolean;
  } | null>(null);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const hoveredRef = useRef(hoveredId);
  hoveredRef.current = hoveredId;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090e18');

    const camera = new THREE.PerspectiveCamera(45, Math.max(1, el.clientWidth) / height, 0.5, 400);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'default' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(Math.max(1, el.clientWidth), height);
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    // Subtle lighting
    scene.add(new THREE.AmbientLight(0xdbeafe, 0.85));
    const dir = new THREE.DirectionalLight(0xffffff, 0.95);
    dir.position.set(28, 45, 22);
    scene.add(dir);

    // Ground grid & 35m base ring
    const grid = new THREE.GridHelper(84, 28, 0x263550, 0x162033);
    grid.position.y = -0.02;
    scene.add(grid);

    const ringGeo = new THREE.RingGeometry(baseRadiusCm * SCALE - 0.18, baseRadiusCm * SCALE + 0.18, 64);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.01;
    scene.add(ring);

    // Palbox center marker
    const palboxGeo = new THREE.BoxGeometry(2.2, 2.4, 2.2);
    const palboxMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
      roughness: 0.35,
    });
    const palbox = new THREE.Mesh(palboxGeo, palboxMat);
    palbox.position.set(0, 1.2, 0);
    scene.add(palbox);

    // Shared proxy geometry & material for InstancedMesh
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.1 });

    const st = {
      renderer,
      scene,
      camera,
      mesh: null as THREE.InstancedMesh | null,
      geometry,
      material,
      azimuth: 0.72,
      polar: 0.92,
      radius: 58,
      dragging: false,
      lastX: 0,
      lastY: 0,
      rafId: null as number | null,
      needsRender: true,
    };
    stateRef.current = st;

    const updateCamera = () => {
      const sinP = Math.sin(st.polar);
      camera.position.set(
        st.radius * sinP * Math.cos(st.azimuth),
        st.radius * Math.cos(st.polar),
        st.radius * sinP * Math.sin(st.azimuth),
      );
      camera.lookAt(0, 1.2, 0);
    };
    updateCamera();

    const onDown = (e: PointerEvent) => {
      st.dragging = true;
      st.lastX = e.clientX;
      st.lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!st.dragging) return;
      const dx = e.clientX - st.lastX;
      const dy = e.clientY - st.lastY;
      st.lastX = e.clientX;
      st.lastY = e.clientY;
      st.azimuth += dx * 0.009;
      st.polar = Math.max(0.22, Math.min(1.48, st.polar - dy * 0.008));
      updateCamera();
      st.needsRender = true;
    };
    const onUp = () => {
      st.dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      st.radius = Math.max(14, Math.min(150, st.radius + e.deltaY * 0.05));
      updateCamera();
      st.needsRender = true;
    };

    const dom = renderer.domElement;
    dom.style.cursor = 'grab';
    dom.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    const ro = new ResizeObserver(() => {
      const w = Math.max(1, el.clientWidth);
      camera.aspect = w / height;
      camera.updateProjectionMatrix();
      renderer.setSize(w, height);
      st.needsRender = true;
    });
    ro.observe(el);

    return () => {
      if (st.rafId !== null) cancelAnimationFrame(st.rafId);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      dom.removeEventListener('wheel', onWheel);
      if (st.mesh) scene.remove(st.mesh);
      geometry.dispose();
      material.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      palboxGeo.dispose();
      palboxMat.dispose();
      renderer.dispose();
      stateRef.current = null;
    };
  }, [baseRadiusCm, height]);

  // Rebuild instanced transforms whenever items or hover state changes
  useEffect(() => {
    const st = stateRef.current;
    if (!st) return;

    if (st.mesh) {
      st.scene.remove(st.mesh);
      st.mesh.dispose();
      st.mesh = null;
    }

    if (items.length === 0) {
      st.needsRender = true;
      return;
    }

    const mesh = new THREE.InstancedMesh(st.geometry, st.material, items.length);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    items.forEach((item, idx) => {
      const lower = item.label.toLowerCase();
      const isFoundation = lower.includes('foundation') || lower.includes('floor');
      const isWall = lower.includes('wall') || lower.includes('fence') || lower.includes('gate');
      const isRoof = lower.includes('roof');
      const sizeXZ = Math.max(1.2, item.radiusCm * SCALE * 1.45);
      const sx = isWall ? sizeXZ * 1.15 : sizeXZ;
      const sz = isWall ? 0.55 : sizeXZ;
      const sy = isFoundation ? 0.45 : isRoof ? 0.35 : isWall ? 3.2 : item.category === 'storage' ? 1.4 : item.category === 'workstation' ? 1.85 : 2.1;

      dummy.position.set(
        item.localX * SCALE,
        item.localZ * SCALE + sy * 0.5,
        item.localY * SCALE,
      );
      dummy.rotation.set(0, -(item.yawRotation * Math.PI) / 180, 0);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);

      const hasWarn = Boolean(item.collision?.outOfBounds || item.collision?.overlappingWith?.length);
      const hasHeight = Boolean(item.collision?.heightWarning);
      if (item.id === hoveredId) {
        color.set('#ffffff');
      } else if (hasWarn) {
        color.set('#f43f5e');
      } else if (hasHeight) {
        color.set('#eab308');
      } else if (item.category === 'storage') {
        color.set('#10b981');
      } else if (item.category === 'workstation') {
        color.set('#f59e0b');
      } else {
        color.set('#38bdf8');
      }
      mesh.setColorAt(idx, color);
    });

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    st.scene.add(mesh);
    st.mesh = mesh;
    st.needsRender = true;
  }, [items, hoveredId]);

  // Pause render loop entirely when hidden (2D-only mode)
  useEffect(() => {
    const st = stateRef.current;
    if (!st) return;

    if (!active) {
      if (st.rafId !== null) {
        cancelAnimationFrame(st.rafId);
        st.rafId = null;
      }
      return;
    }

    st.needsRender = true;
    let cancelled = false;
    const loop = () => {
      if (cancelled || !stateRef.current) return;
      if (stateRef.current.needsRender) {
        stateRef.current.renderer.render(stateRef.current.scene, stateRef.current.camera);
        stateRef.current.needsRender = false;
      }
      stateRef.current.rafId = requestAnimationFrame(loop);
    };
    st.rafId = requestAnimationFrame(loop);

    return () => {
      cancelled = true;
      if (st.rafId !== null) {
        cancelAnimationFrame(st.rafId);
        st.rafId = null;
      }
    };
  }, [active]);

  return (
    <div className="relative w-full overflow-hidden rounded-lg border border-slate-300 bg-[#090e18] dark:border-[#252f44]">
      <div ref={containerRef} style={{ height }} className="w-full" />
      <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-slate-950/85 px-2 py-0.5 font-mono text-[10px] text-slate-300">
        Drag to orbit · Scroll to zoom · {items.length} instanced proxies
      </div>
    </div>
  );
}
