/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { TransformedBlueprintItem } from '../types/blueprint';
import { DEFAULT_BASE_RADIUS_CM } from '../utils/blueprintEngine';
import {
  classifyBuildingSubCategory,
  getBuildingMaterialColor,
  loadBuildingCatalog,
  unrealToThreeRotationRad,
  type BuildingCatalogEntry,
} from '../utils/buildingCatalog';

interface BlueprintPreview3DProps {
  items: TransformedBlueprintItem[];
  active: boolean;
  height?: number;
  baseRadiusCm?: number;
  hoveredId?: string | null;
}

const SCALE = 0.01; // 100cm = 1 Three.js world unit (meter)
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/**
 * Lightweight instanced 3D proxy preview for Base Blueprints.
 * Uses buildings.json classifications/colors, exact Unreal-to-Three.js transforms,
 * RoomEnvironment lighting, on-demand rendering, and pauses completely when `active` is false.
 */
export function BlueprintPreview3D({
  items,
  active,
  height = 440,
  baseRadiusCm = DEFAULT_BASE_RADIUS_CM,
  hoveredId,
}: BlueprintPreview3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<Map<string, BuildingCatalogEntry> | null>(null);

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
    requestRender: () => void;
    active: boolean;
  } | null>(null);

  useEffect(() => {
    let mounted = true;
    void loadBuildingCatalog().then((loaded) => {
      if (mounted) setCatalog(loaded);
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const isSoftwareGl = detectSoftwareGl();
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090e18');
    scene.fog = new THREE.Fog('#090e18', 110, 260);

    const camera = new THREE.PerspectiveCamera(45, Math.max(1, el.clientWidth) / height, 0.5, 400);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
      setWebglError(null);
    } catch {
      setWebglError('3D preview unavailable in this browser context.');
      return;
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(Math.max(1, el.clientWidth), height);
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.72);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xfff4e6, 1.05);
    dir.position.set(28, 45, 22);
    scene.add(dir);

    const grid = new THREE.GridHelper(84, 28, 0x263550, 0x162033);
    grid.position.y = -0.02;
    scene.add(grid);

    const ringGeo = new THREE.RingGeometry(
      baseRadiusCm * SCALE - 0.18,
      baseRadiusCm * SCALE + 0.18,
      64,
    );
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.01;
    scene.add(ring);

    const palboxGeo = new THREE.BoxGeometry(2.2, 2.4, 2.2);
    const palboxMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
      roughness: 0.35,
      metalness: 0.35,
    });
    const palbox = new THREE.Mesh(palboxGeo, palboxMat);
    palbox.position.set(0, 1.2, 0);
    scene.add(palbox);

    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshStandardMaterial({ roughness: 0.54, metalness: 0.14 });

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let cancelled = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush?.();
      const poll = () => {
        if (cancelled) {
          if (sync) gl.deleteSync?.(sync);
          return;
        }
        const state = sync && gl.getSyncParameter?.(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync?.(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const requestRender = () => {
      const cur = stateRef.current;
      if (cancelled || !cur || !cur.active) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (cancelled) return;
        renderDirty = false;
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty && !cancelled) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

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
      requestRender,
      active,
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
    if (active) requestRender();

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
      requestRender();
    };
    const onUp = () => {
      st.dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      st.radius = Math.max(14, Math.min(150, st.radius + e.deltaY * 0.05));
      updateCamera();
      requestRender();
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
      requestRender();
    });
    ro.observe(el);

    return () => {
      cancelled = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      dom.removeEventListener('wheel', onWheel);
      if (st.mesh) {
        scene.remove(st.mesh);
        st.mesh.dispose();
      }
      geometry.dispose();
      material.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      palboxGeo.dispose();
      palboxMat.dispose();
      envTex.dispose();
      renderer.dispose();
      stateRef.current = null;
    };
  }, [baseRadiusCm, height]);

  // Toggle on-demand rendering cleanly when hidden (2D-only mode)
  useEffect(() => {
    const st = stateRef.current;
    if (!st) return;
    st.active = active;
    if (active) st.requestRender();
  }, [active]);

  // Rebuild instanced transforms whenever items, catalog, or hover state changes
  useEffect(() => {
    const st = stateRef.current;
    if (!st) return;

    if (st.mesh) {
      st.scene.remove(st.mesh);
      st.mesh.dispose();
      st.mesh = null;
    }

    if (items.length === 0) {
      st.requestRender();
      return;
    }

    const mesh = new THREE.InstancedMesh(st.geometry, st.material, items.length);

    items.forEach((item, idx) => {
      const sub = classifyBuildingSubCategory(
        item.buildingId || item.label,
        item.category,
        item.label,
        catalog,
      );
      const sizeXZ = Math.max(1.2, item.radiusCm * SCALE * 1.45);
      const sx = (sub === 'wall' ? sizeXZ * 1.15 : sizeXZ) * (item.scale?.x ?? 1);
      const sz = (sub === 'wall' ? 0.52 : sizeXZ) * (item.scale?.y ?? 1);
      const sy =
        (sub === 'foundation'
          ? 0.45
          : sub === 'roof'
            ? 0.35
            : sub === 'stair'
              ? 2.2
              : sub === 'wall'
                ? 3.1
                : sub === 'storage'
                  ? 1.4
                  : sub === 'workstation'
                    ? 1.85
                    : 2.0) * (item.scale?.z ?? 1);

      _dummy.position.set(
        item.localX * SCALE,
        item.localZ * SCALE + sy * 0.5,
        item.localY * SCALE,
      );
      const rot = unrealToThreeRotationRad(
        item.pitchRotation ?? 0,
        item.rollRotation ?? 0,
        item.yawRotation,
      );
      _dummy.rotation.set(rot.rx, rot.ry, rot.rz);
      _dummy.scale.set(sx, sy, sz);
      _dummy.updateMatrix();
      mesh.setMatrixAt(idx, _dummy.matrix);

      const hasWarn = Boolean(item.collision?.outOfBounds || item.collision?.overlappingWith?.length);
      const hasHeight = Boolean(item.collision?.heightWarning);
      if (item.id === hoveredId) {
        _color.set('#ffffff');
      } else if (hasWarn) {
        _color.set('#f43f5e');
      } else if (hasHeight) {
        _color.set('#eab308');
      } else {
        _color.set(getBuildingMaterialColor(item.buildingId || item.label, sub, item.label, catalog));
      }
      mesh.setColorAt(idx, _color);
    });

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    st.scene.add(mesh);
    st.mesh = mesh;
    st.requestRender();
  }, [items, hoveredId, catalog]);

  return (
    <div className="relative w-full overflow-hidden rounded-lg border border-slate-300 bg-[#090e18] dark:border-[#252f44]">
      <div ref={containerRef} style={{ height }} className="w-full" />
      {webglError ? (
        <div className="absolute inset-0 flex items-center justify-center bg-[#090e18] px-4 text-center text-[11px] text-slate-400">
          {webglError}
        </div>
      ) : (
        <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-slate-950 px-2 py-0.5 font-mono text-[10px] text-slate-300">
          Drag to orbit · Scroll to zoom · {items.length} instanced proxies
        </div>
      )}
    </div>
  );
}
