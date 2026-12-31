/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  EyeOff,
  Layers,
  Maximize2,
  Minimize2,
  Package,
  Search,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { BaseBlueprint, TransformedBlueprintItem } from '../types/blueprint';
import { DEFAULT_BASE_RADIUS_CM } from '../utils/blueprintEngine';
import {
  BUILDING_SUB_CATEGORIES,
  BUILDING_SUB_CAT_META,
  classifyBuildingSubCategory,
  getBuildingCatalogEntry,
  getBuildingMaterialColor,
  loadBuildingCatalog,
  unrealToThreeRotationRad,
  type BuildingCatalogEntry,
  type BuildingSubCategory,
} from '../utils/buildingCatalog';

type ColorMode = 'materials' | 'category' | 'validation';

type SilhouetteKind = 'box' | 'roof_slope' | 'stair' | 'chest';

interface EnrichedPreviewItem extends TransformedBlueprintItem {
  subCategory: BuildingSubCategory;
  silhouette: SilhouetteKind;
  stackCount?: number;
  slotCount?: number;
  sampleItems?: Array<{ itemId: string; quantity: number; durability?: number }>;
  dimensions: { sx: number; sy: number; sz: number };
  materialLabel?: string;
  hp?: number;
  defense?: number;
}

interface ChestTagPosition {
  id: string;
  label: string;
  stacks: number;
  x: number;
  y: number;
  visible: boolean;
}

interface BasePreview3DModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  blueprint: BaseBlueprint | null;
  items: TransformedBlueprintItem[];
  loading?: boolean;
  error?: string | null;
  yawDeg?: number;
  nudgeZ?: number;
  baseRadiusCm?: number;
}

const SCALE = 0.01; // 100cm = 1m
const INSPECTOR_ROW_HEIGHT = 46;
const INSPECTOR_OVERSCAN = 8;

// Module-scope reusable math helpers (zero per-frame GC allocations)
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _projVec = new THREE.Vector3();
const _right = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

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

function createSlopedWedgeGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, -0.5);
  shape.lineTo(0.5, -0.5);
  shape.lineTo(-0.5, 0.5);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  geo.translate(0, 0, -0.5);
  geo.computeVertexNormals();
  return geo;
}

function createChestGeometry(): THREE.BufferGeometry {
  // Subtle tapered chest silhouette (wider top rim bevel)
  const geo = new THREE.BoxGeometry(1, 1, 1, 1, 2, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y > 0.4) {
      pos.setX(i, pos.getX(i) * 0.9);
      pos.setZ(i, pos.getZ(i) * 0.88);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function pickSilhouette(item: TransformedBlueprintItem, sub: BuildingSubCategory): SilhouetteKind {
  const l = (item.buildingId || item.label).toLowerCase();
  if (sub === 'stair') return 'stair';
  if (sub === 'roof' && (l.includes('slanted') || l.includes('sloped') || l.includes('pyramid'))) {
    return 'roof_slope';
  }
  if (sub === 'storage') return 'chest';
  return 'box';
}

function computeDimensions(item: TransformedBlueprintItem, sub: BuildingSubCategory) {
  const l = (item.buildingId || item.label).toLowerCase();
  const baseXZ = Math.max(1.2, item.radiusCm * SCALE * 1.45);
  const scaleX = item.scale?.x ?? 1;
  const scaleY = item.scale?.y ?? 1;
  const scaleZ = item.scale?.z ?? 1;

  let sx: number;
  let sy: number;
  let sz: number;
  if (sub === 'foundation') {
    sx = Math.max(2.9, baseXZ);
    sy = 0.45;
    sz = Math.max(2.9, baseXZ);
  } else if (sub === 'roof') {
    const sloped = l.includes('slanted') || l.includes('sloped') || l.includes('pyramid');
    sx = Math.max(2.9, baseXZ);
    sy = sloped ? 2.6 : 0.34;
    sz = Math.max(2.9, baseXZ);
  } else if (sub === 'stair') {
    sx = Math.max(2.8, baseXZ);
    sy = 2.6;
    sz = Math.max(2.9, baseXZ);
  } else if (sub === 'wall') {
    sx = l.includes('pillar') || l.includes('column') ? 0.55 : Math.max(2.9, baseXZ * 1.15);
    sy = l.includes('fence') ? 1.4 : 3.1;
    sz = l.includes('pillar') || l.includes('column') ? 0.55 : 0.42;
  } else if (sub === 'storage') {
    sx = Math.min(2.2, baseXZ * 0.9);
    sy = l.includes('refrigerator') ? 2.3 : 1.3;
    sz = Math.min(1.6, baseXZ * 0.72);
  } else if (sub === 'farm') {
    sx = Math.max(3.2, baseXZ * 1.35);
    sy = 0.72;
    sz = Math.max(3.2, baseXZ * 1.35);
  } else if (sub === 'decor') {
    sx = l.includes('bed') ? 1.8 : Math.min(2.2, baseXZ * 0.9);
    sy = l.includes('lamp') || l.includes('statue') || l.includes('tree') ? 2.5 : 0.95;
    sz = l.includes('bed') ? 2.5 : Math.min(2.2, baseXZ * 0.9);
  } else {
    sx = Math.max(1.6, baseXZ);
    sy = 1.85;
    sz = Math.max(1.6, baseXZ);
  }
  return {
    sx: sx * scaleX,
    sy: sy * scaleZ,
    sz: sz * scaleY,
  };
}

export function BasePreview3DModal({
  open,
  onClose,
  title,
  blueprint,
  items,
  loading = false,
  error = null,
  yawDeg = 0,
  nudgeZ = 0,
  baseRadiusCm = DEFAULT_BASE_RADIUS_CM,
}: BasePreview3DModalProps) {
  const [catalog, setCatalog] = useState<Map<string, BuildingCatalogEntry> | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [colorMode, setColorMode] = useState<ColorMode>('materials');
  const [highlightChests, setHighlightChests] = useState(false);
  const [showChestTags, setShowChestTags] = useState(true);
  const [hideRoofs, setHideRoofs] = useState(false);
  const [slicePct, setSlicePct] = useState(100);
  const [filterCat, setFilterCat] = useState<'all' | BuildingSubCategory>('all');
  const [inspectorQuery, setInspectorQuery] = useState('');
  const [inspectorScrollTop, setInspectorScrollTop] = useState(0);
  const [inspectorViewportH, setInspectorViewportH] = useState(460);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredItem, setHoveredItem] = useState<EnrichedPreviewItem | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [chestTags, setChestTags] = useState<ChestTagPosition[]>([]);

  const containerRef = useRef<HTMLDivElement>(null);
  const inspectorScrollRef = useRef<HTMLDivElement>(null);
  const cameraApiRef = useRef<{
    setPreset: (preset: 'iso' | 'top' | 'front' | 'reset') => void;
    focusItem: (item: EnrichedPreviewItem) => void;
    triggerRender: () => void;
  } | null>(null);

  // Load buildings.json catalog once on open
  useEffect(() => {
    if (!open || catalog) return;
    let active = true;
    void loadBuildingCatalog().then((loaded) => {
      if (active) setCatalog(loaded);
    });
    return () => {
      active = false;
    };
  }, [open, catalog]);

  const effectiveRadiusCm = blueprint?.baseRadiusCm ?? baseRadiusCm;

  const enrichedItems = useMemo<EnrichedPreviewItem[]>(() => {
    const storageList = blueprint?.storageGroups ?? [];
    return items.map((item) => {
      const lookupId = item.buildingId || item.label;
      const subCategory = classifyBuildingSubCategory(lookupId, item.category, item.label, catalog);
      const entry = getBuildingCatalogEntry(lookupId, catalog);
      let stackCount: number | undefined;
      let slotCount: number | undefined;
      let sampleItems: Array<{ itemId: string; quantity: number; durability?: number }> | undefined;

      // Strict index-based chest matching so duplicate labels never inherit another chest's stacks
      if (item.category === 'storage') {
        const idx =
          typeof item.storageIndex === 'number'
            ? item.storageIndex
            : item.id.startsWith('st-')
              ? Number(item.id.slice(3))
              : -1;
        const matched = idx >= 0 && idx < storageList.length ? storageList[idx] : undefined;
        if (matched) {
          stackCount = matched.items?.length ?? 0;
          slotCount = matched.slotCount;
          sampleItems = matched.items?.slice(0, 8).map((it) => ({
            itemId: it.itemId,
            quantity: it.quantity,
            durability: it.durability,
          }));
        } else {
          stackCount = 0;
        }
      } else if (subCategory === 'storage') {
        stackCount = 0;
      }

      const rawMat = entry?.material_type?.split('::').pop();
      return {
        ...item,
        subCategory,
        silhouette: pickSilhouette(item, subCategory),
        stackCount,
        slotCount,
        sampleItems,
        dimensions: computeDimensions(item, subCategory),
        materialLabel: rawMat,
        hp: entry?.hp,
        defense: entry?.defense,
      };
    });
  }, [items, blueprint, catalog]);

  const counts = useMemo(() => {
    const bySub: Record<BuildingSubCategory, number> = {
      foundation: 0,
      wall: 0,
      roof: 0,
      stair: 0,
      workstation: 0,
      farm: 0,
      storage: 0,
      decor: 0,
    };
    let totalStacks = 0;
    let proximityCount = 0;
    for (const it of enrichedItems) {
      bySub[it.subCategory] += 1;
      if (typeof it.stackCount === 'number') totalStacks += it.stackCount;
      if (it.inclusionSource === 'proximity_fallback') proximityCount += 1;
    }
    return {
      bySub,
      structures:
        blueprint?.structures.length ?? enrichedItems.filter((i) => i.category === 'structure').length,
      workstations:
        blueprint?.workstations.length ??
        enrichedItems.filter((i) => i.category === 'workstation').length,
      chests: blueprint?.storageGroups?.length ?? bySub.storage,
      totalStacks,
      proximityCount: blueprint?.proximityIncludedCount ?? proximityCount,
    };
  }, [enrichedItems, blueprint]);

  const zBounds = useMemo(() => {
    if (enrichedItems.length === 0) return { min: 0, max: 1000 };
    let min = Infinity;
    let max = -Infinity;
    for (const it of enrichedItems) {
      if (it.localZ < min) min = it.localZ;
      if (it.localZ > max) max = it.localZ;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
      return { min: 0, max: 1000 };
    }
    return { min, max };
  }, [enrichedItems]);

  const visibleItems = useMemo(() => {
    const zThreshold = zBounds.min + (zBounds.max - zBounds.min) * (slicePct / 100);
    return enrichedItems.filter((it) => {
      if (hideRoofs && it.subCategory === 'roof') return false;
      if (filterCat !== 'all' && it.subCategory !== filterCat) return false;
      if (slicePct < 100 && it.localZ > zThreshold + 10) return false;
      return true;
    });
  }, [enrichedItems, hideRoofs, filterCat, slicePct, zBounds]);

  const spatialBounds = useMemo(() => {
    if (enrichedItems.length === 0) {
      return { cx: 0, cy: 0, cz: 0, span: effectiveRadiusCm * SCALE * 1.6, farFromOrigin: false, originDistCm: 0 };
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    for (const it of enrichedItems) {
      const tx = it.localX * SCALE;
      const ty = it.localZ * SCALE;
      const tz = it.localY * SCALE;
      if (tx < minX) minX = tx;
      if (tx > maxX) maxX = tx;
      if (ty < minY) minY = ty;
      if (ty > maxY) maxY = ty;
      if (tz < minZ) minZ = tz;
      if (tz > maxZ) maxZ = tz;
      sumX += tx;
      sumY += ty;
      sumZ += tz;
    }
    const n = enrichedItems.length;
    const avgX = sumX / n;
    const avgY = sumY / n;
    const avgZ = sumZ / n;
    const originDistCm = Math.hypot(avgX / SCALE, avgZ / SCALE);
    const farFromOrigin = originDistCm > effectiveRadiusCm * 1.8;
    const boxDiag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
    const span = Math.max(42, effectiveRadiusCm * SCALE * 1.6, Math.min(240, boxDiag * 1.15));
    return {
      cx: farFromOrigin ? avgX : 0,
      cy: farFromOrigin ? avgY + 1.5 : 1.5,
      cz: farFromOrigin ? avgZ : 0,
      span,
      farFromOrigin,
      originDistCm: Math.round(originDistCm),
    };
  }, [enrichedItems, effectiveRadiusCm]);

  const spatialBoundsRef = useRef(spatialBounds);
  spatialBoundsRef.current = spatialBounds;

  const inspectorItems = useMemo(() => {
    const q = inspectorQuery.trim().toLowerCase();
    return visibleItems.filter((it) =>
      !q
        ? true
        : `${it.label} ${it.buildingId ?? ''} ${it.subCategory} ${it.materialLabel ?? ''} ${
            it.sampleItems?.map((s) => s.itemId).join(' ') ?? ''
          }`
            .toLowerCase()
            .includes(q),
    );
  }, [visibleItems, inspectorQuery]);

  // Reset inspector scroll on filter/query change
  useEffect(() => {
    setInspectorScrollTop(0);
    if (inspectorScrollRef.current) inspectorScrollRef.current.scrollTop = 0;
  }, [inspectorQuery, filterCat]);

  useEffect(() => {
    if (!inspectorOpen || !inspectorScrollRef.current) return;
    const el = inspectorScrollRef.current;
    const ro = new ResizeObserver(() => setInspectorViewportH(Math.max(120, el.clientHeight)));
    ro.observe(el);
    setInspectorViewportH(Math.max(120, el.clientHeight));
    return () => ro.disconnect();
  }, [inspectorOpen]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const visibleItemsRef = useRef<EnrichedPreviewItem[]>([]);
  visibleItemsRef.current = visibleItems;
  const showChestTagsRef = useRef(showChestTags);
  showChestTagsRef.current = showChestTags;

  const sceneStateRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    meshes: THREE.InstancedMesh[];
    geometries: Record<SilhouetteKind, THREE.BufferGeometry>;
    material: THREE.MeshStandardMaterial;
    target: THREE.Vector3;
    azimuth: number;
    polar: number;
    radius: number;
    dragging: boolean;
    panning: boolean;
    lastX: number;
    lastY: number;
    requestRender: () => void;
  } | null>(null);

  // Initialize Three.js scene once per open
  useEffect(() => {
    if (!open) return;
    const el = containerRef.current;
    if (!el) return;

    const isSoftwareGl = detectSoftwareGl();
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#070b14');
    scene.fog = new THREE.Fog('#070b14', 280, 1600);

    const w = Math.max(1, el.clientWidth);
    const h = Math.max(1, el.clientHeight);
    const camera = new THREE.PerspectiveCamera(44, w / h, 0.5, 6000);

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
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    let envTex: THREE.Texture | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
      pmrem.dispose();
    } catch {
      envTex = null;
    }

    // Warm key + cool hemisphere fill + subtle rim light
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.72);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff4e6, 1.15);
    sun.position.set(38, 56, 30);
    scene.add(sun);
    const rim = new THREE.DirectionalLight(0x93c5fd, 0.42);
    rim.position.set(-34, 22, -26);
    scene.add(rim);

    // Ground grid & circular base boundary ring
    const gridSpan = Math.max(96, Math.ceil((effectiveRadiusCm * SCALE * 2.6) / 10) * 10);
    const grid = new THREE.GridHelper(gridSpan, 32, 0x263550, 0x152035);
    grid.position.y = -0.05;
    scene.add(grid);

    const discGeo = new THREE.CircleGeometry(effectiveRadiusCm * SCALE, 64);
    discGeo.rotateX(-Math.PI / 2);
    const discMat = new THREE.MeshStandardMaterial({
      color: 0x243147,
      roughness: 0.92,
      metalness: 0.05,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.y = -0.02;
    scene.add(disc);

    const ringGeo = new THREE.RingGeometry(
      effectiveRadiusCm * SCALE - 0.24,
      effectiveRadiusCm * SCALE + 0.24,
      80,
    );
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.02;
    scene.add(ring);

    const palboxGeo = new THREE.BoxGeometry(2.2, 2.5, 2.2);
    const palboxMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.45,
      roughness: 0.3,
      metalness: 0.4,
    });
    const palbox = new THREE.Mesh(palboxGeo, palboxMat);
    palbox.position.set(0, 1.25, 0);
    scene.add(palbox);

    const geometries: Record<SilhouetteKind, THREE.BufferGeometry> = {
      box: new THREE.BoxGeometry(1, 1, 1),
      roof_slope: createSlopedWedgeGeometry(),
      stair: createSlopedWedgeGeometry(),
      chest: createChestGeometry(),
    };
    const material = new THREE.MeshStandardMaterial({
      roughness: 0.58,
      metalness: 0.14,
    });

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let cancelled = false;

    const updateChestTags = () => {
      if (!showChestTagsRef.current) {
        setChestTags([]);
        return;
      }
      const cw = Math.max(1, el.clientWidth);
      const ch = Math.max(1, el.clientHeight);
      const tags: ChestTagPosition[] = [];
      for (const it of visibleItemsRef.current) {
        if (it.subCategory !== 'storage') continue;
        _projVec.set(
          it.localX * SCALE,
          it.localZ * SCALE + it.dimensions.sy + 0.9,
          it.localY * SCALE,
        );
        _projVec.project(camera);
        if (_projVec.z < -1 || _projVec.z > 1) continue;
        const sx = (_projVec.x * 0.5 + 0.5) * cw;
        const sy = (-_projVec.y * 0.5 + 0.5) * ch;
        const visible = sx >= -40 && sx <= cw + 40 && sy >= -30 && sy <= ch + 30;
        if (!visible) continue;
        tags.push({
          id: it.id,
          label: it.label,
          stacks: it.stackCount ?? 0,
          x: sx,
          y: sy,
          visible,
        });
      }
      setChestTags(tags);
    };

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
      if (cancelled) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (cancelled) return;
        renderDirty = false;
        renderer.render(scene, camera);
        updateChestTags();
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
      meshes: [] as THREE.InstancedMesh[],
      geometries,
      material,
      target: new THREE.Vector3(0, 1.5, 0),
      azimuth: 0.72,
      polar: 0.88,
      radius: Math.max(42, effectiveRadiusCm * SCALE * 1.6),
      dragging: false,
      panning: false,
      lastX: 0,
      lastY: 0,
      requestRender,
    };
    sceneStateRef.current = st;

    const updateCamera = () => {
      const sinP = Math.sin(st.polar);
      camera.position.set(
        st.target.x + st.radius * sinP * Math.cos(st.azimuth),
        st.target.y + st.radius * Math.cos(st.polar),
        st.target.z + st.radius * sinP * Math.sin(st.azimuth),
      );
      camera.lookAt(st.target);
    };
    updateCamera();
    requestRender();

    cameraApiRef.current = {
      setPreset: (preset) => {
        const sb = spatialBoundsRef.current;
        const baseR = sb.span;
        if (preset === 'iso' || preset === 'reset') {
          st.target.set(sb.cx, sb.cy, sb.cz);
          st.azimuth = 0.72;
          st.polar = 0.88;
          st.radius = baseR;
        } else if (preset === 'top') {
          st.target.set(sb.cx, sb.cy - 1.5, sb.cz);
          st.azimuth = 0;
          st.polar = 0.12;
          st.radius = baseR * 1.2;
        } else if (preset === 'front') {
          st.target.set(sb.cx, sb.cy + 1.0, sb.cz);
          st.azimuth = Math.PI / 2;
          st.polar = 1.32;
          st.radius = baseR * 0.92;
        }
        updateCamera();
        requestRender();
      },
      focusItem: (item) => {
        st.target.set(item.localX * SCALE, item.localZ * SCALE + 1.2, item.localY * SCALE);
        st.radius = Math.max(14, Math.min(28, st.radius));
        updateCamera();
        requestRender();
      },
      triggerRender: requestRender,
    };

    const onDown = (e: PointerEvent) => {
      st.dragging = true;
      st.panning = e.button === 2 || e.shiftKey;
      st.lastX = e.clientX;
      st.lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!st.dragging) return;
      const dx = e.clientX - st.lastX;
      const dy = e.clientY - st.lastY;
      st.lastX = e.clientX;
      st.lastY = e.clientY;
      if (st.panning) {
        const panScale = st.radius * 0.0018;
        camera.getWorldDirection(_forward);
        _forward.y = 0;
        _forward.normalize();
        _right.crossVectors(_forward, _up).normalize();
        st.target.addScaledVector(_right, -dx * panScale);
        st.target.addScaledVector(_forward, dy * panScale);
      } else {
        st.azimuth += dx * 0.008;
        st.polar = Math.max(0.1, Math.min(1.5, st.polar - dy * 0.007));
      }
      updateCamera();
      requestRender();
    };
    const onUp = () => {
      st.dragging = false;
      st.panning = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      st.radius = Math.max(10, Math.min(450, st.radius + e.deltaY * 0.055));
      updateCamera();
      requestRender();
    };
    const onContext = (e: MouseEvent) => e.preventDefault();

    const dom = renderer.domElement;
    dom.style.cursor = 'grab';
    dom.addEventListener('pointerdown', onDown);
    dom.addEventListener('contextmenu', onContext);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    const ro = new ResizeObserver(() => {
      const nw = Math.max(1, el.clientWidth);
      const nh = Math.max(1, el.clientHeight);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
      requestRender();
    });
    ro.observe(el);

    return () => {
      cancelled = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('contextmenu', onContext);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      dom.removeEventListener('wheel', onWheel);
      for (const m of st.meshes) {
        scene.remove(m);
        m.dispose();
      }
      Object.values(geometries).forEach((g) => g.dispose());
      material.dispose();
      discGeo.dispose();
      discMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      palboxGeo.dispose();
      palboxMat.dispose();
      envTex?.dispose();
      renderer.dispose();
      sceneStateRef.current = null;
      cameraApiRef.current = null;
    };
  }, [open, effectiveRadiusCm]);

  // Rebuild instanced silhouette batches when filters, catalog, or colors change
  useEffect(() => {
    const st = sceneStateRef.current;
    if (!st || !open) return;

    for (const m of st.meshes) {
      st.scene.remove(m);
      m.dispose();
    }
    st.meshes = [];

    if (visibleItems.length === 0) {
      setChestTags([]);
      st.requestRender();
      return;
    }

    const grouped: Record<SilhouetteKind, EnrichedPreviewItem[]> = {
      box: [],
      roof_slope: [],
      stair: [],
      chest: [],
    };
    for (const it of visibleItems) {
      grouped[it.silhouette].push(it);
    }

    (['box', 'roof_slope', 'stair', 'chest'] as SilhouetteKind[]).forEach((kind) => {
      const batch = grouped[kind];
      if (batch.length === 0) return;

      const mesh = new THREE.InstancedMesh(st.geometries[kind], st.material, batch.length);
      batch.forEach((item, idx) => {
        const { sx, sy, sz } = item.dimensions;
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

        const hasWarn = Boolean(
          item.collision?.outOfBounds || item.collision?.overlappingWith?.length,
        );
        const hasHeight = Boolean(item.collision?.heightWarning);

        if (item.id === selectedId) {
          _color.set('#ffffff');
        } else if (highlightChests && item.subCategory !== 'storage') {
          _color.set('#1f2937');
        } else if (highlightChests && item.subCategory === 'storage') {
          _color.set('#10b981');
        } else if (colorMode === 'validation') {
          _color.set(hasWarn ? '#f43f5e' : hasHeight ? '#eab308' : '#34d399');
        } else if (colorMode === 'category') {
          _color.set(BUILDING_SUB_CAT_META[item.subCategory].dot);
        } else {
          _color.set(
            getBuildingMaterialColor(item.buildingId || item.label, item.subCategory, item.label, catalog),
          );
        }
        mesh.setColorAt(idx, _color);
      });

      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      st.scene.add(mesh);
      st.meshes.push(mesh);
    });

    if (spatialBounds.farFromOrigin) {
      cameraApiRef.current?.setPreset('reset');
    } else {
      st.requestRender();
    }
  }, [open, visibleItems, colorMode, highlightChests, selectedId, showChestTags, catalog, spatialBounds]);

  if (!open) return null;

  // Virtualized Inspector window math
  const totalInspectorCount = inspectorItems.length;
  const totalScrollHeight = totalInspectorCount * INSPECTOR_ROW_HEIGHT;
  const startIdx = Math.max(
    0,
    Math.floor(inspectorScrollTop / INSPECTOR_ROW_HEIGHT) - INSPECTOR_OVERSCAN,
  );
  const endIdx = Math.min(
    totalInspectorCount,
    Math.ceil((inspectorScrollTop + inspectorViewportH) / INSPECTOR_ROW_HEIGHT) +
      INSPECTOR_OVERSCAN,
  );
  const windowedItems = inspectorItems.slice(startIdx, endIdx);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${title} 3D Placement Preview`}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`flex flex-col overflow-hidden rounded-xl border border-[#2a3347] bg-[#0b101b] text-slate-100 shadow-2xl ${
          fullscreen
            ? 'h-full w-full max-w-none'
            : 'h-[min(88vh,760px)] w-full max-w-[1180px]'
        }`}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1e2638] bg-[#0d1320] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-sky-500/15 text-sky-400">
              <Box className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-white sm:text-base">
                {title} — 3D Placement Preview
              </h2>
              <p className="truncate font-mono text-[11px] tabular-nums text-slate-400">
                Yaw {yawDeg}° · Z Offset {nudgeZ} cm · {enrichedItems.length} objects ·{' '}
                {counts.structures} structures · {counts.workstations} workstations ·{' '}
                {counts.chests} chests ({counts.totalStacks} stacks)
                {counts.proximityCount > 0 ? ` · ${counts.proximityCount} nearby-matched` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setInspectorOpen((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-colors ${
                inspectorOpen
                  ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                  : 'border-[#2c3549] bg-[#141b2a] text-slate-200 hover:bg-[#1b2438]'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Inspector ({enrichedItems.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setFullscreen((v) => !v)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#2c3549] bg-[#141b2a] px-2.5 text-xs font-semibold text-slate-200 hover:bg-[#1b2438]"
            >
              {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{fullscreen ? 'Exit Full' : 'Fullscreen'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close 3D preview"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#2c3549] bg-[#141b2a] text-slate-300 hover:bg-rose-500/20 hover:text-rose-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Toolbar Row 1: Camera Presets, Modes, Slice */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c2435] bg-[#0f1625] px-4 py-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['iso', 'top', 'front', 'reset'] as const).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => cameraApiRef.current?.setPreset(preset)}
                className="h-7 rounded border border-[#283247] bg-[#141c2c] px-2.5 font-semibold capitalize text-slate-200 hover:border-sky-500/60 hover:text-white"
              >
                {preset}
              </button>
            ))}

            <button
              type="button"
              onClick={() =>
                setColorMode((prev) =>
                  prev === 'materials' ? 'category' : prev === 'category' ? 'validation' : 'materials',
                )
              }
              className="h-7 rounded border border-sky-500/45 bg-sky-500/15 px-2.5 font-semibold capitalize text-sky-200 hover:bg-sky-500/25"
            >
              Color: {colorMode}
            </button>

            <button
              type="button"
              onClick={() => setHighlightChests((v) => !v)}
              className={`inline-flex h-7 items-center gap-1 rounded border px-2.5 font-semibold transition-colors ${
                highlightChests
                  ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100'
                  : 'border-[#283247] bg-[#141c2c] text-slate-300 hover:text-white'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              Highlight Chests
            </button>

            <button
              type="button"
              onClick={() => setShowChestTags((v) => !v)}
              className={`inline-flex h-7 items-center gap-1 rounded border px-2.5 font-semibold transition-colors ${
                showChestTags
                  ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                  : 'border-[#283247] bg-[#141c2c] text-slate-300 hover:text-white'
              }`}
            >
              <Tag className="h-3 w-3" />
              Chest Tags
            </button>

            <button
              type="button"
              onClick={() => setHideRoofs((v) => !v)}
              className={`inline-flex h-7 items-center gap-1 rounded border px-2.5 font-semibold transition-colors ${
                hideRoofs
                  ? 'border-purple-400 bg-purple-500/25 text-purple-100'
                  : 'border-[#283247] bg-[#141c2c] text-slate-300 hover:text-white'
              }`}
            >
              <EyeOff className="h-3 w-3" />
              {hideRoofs ? 'Roofs Hidden' : 'Hide Roofs'}
            </button>
          </div>

          <label className="flex items-center gap-2 font-mono text-[11px] text-slate-300">
            <Layers className="h-3.5 w-3.5 text-sky-400" />
            <span className="tabular-nums">Slice {slicePct}%</span>
            <input
              type="range"
              min={5}
              max={100}
              value={slicePct}
              onChange={(e) => setSlicePct(Number(e.target.value))}
              className="h-1.5 w-24 accent-sky-400"
            />
          </label>
        </div>

        {/* Toolbar Row 2: Sub-category Filters */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[#1c2435] bg-[#0c121e] px-4 py-1.5 text-[11px]">
          <span className="mr-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-400">
            Filter:
          </span>
          <button
            type="button"
            onClick={() => setFilterCat('all')}
            className={`rounded-md px-2.5 py-1 font-semibold tabular-nums transition-colors ${
              filterCat === 'all'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-300 hover:bg-white/5 hover:text-white'
            }`}
          >
            All ({enrichedItems.length})
          </button>
          {BUILDING_SUB_CATEGORIES.map((cat) => {
            const active = filterCat === cat.id;
            const c = counts.bySub[cat.id];
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilterCat((prev) => (prev === cat.id ? 'all' : cat.id))}
                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-medium tabular-nums transition-colors ${
                  active
                    ? 'bg-white/15 text-white ring-1 ring-white/30'
                    : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
              >
                <span className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: cat.dot }} />
                <span>{cat.label}</span>
                <span className="font-mono text-[10px] text-slate-400">{c}</span>
              </button>
            );
          })}
        </div>

        {/* Body: 3D Viewport + Optional Virtualized Inspector Drawer */}
        <div className="flex min-h-0 flex-1">
          <div className="relative min-w-0 flex-1 bg-[#070b14]">
            <div ref={containerRef} className="h-full w-full" />

            {loading && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#070b14]/90 text-xs text-slate-300">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
                <span>Loading base structures into 3D preview…</span>
              </div>
            )}

            {!loading && error && items.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#070b14]/95 px-6 text-center">
                <div className="max-w-md rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200">
                  <div className="font-semibold text-red-100">Could not load base structures</div>
                  <div className="mt-1 text-red-200/90">{error}</div>
                </div>
              </div>
            )}

            {!loading && error && items.length > 0 && (
              <div className="absolute left-3 top-3 z-20 max-w-md rounded-md border border-amber-500/50 bg-[#1a1608]/95 px-2.5 py-1.5 text-[11px] text-amber-200 shadow-lg">
                {error}
              </div>
            )}

            {!loading && !error && spatialBounds.farFromOrigin && (
              <div className="absolute right-3 top-3 z-20 max-w-sm rounded-md border border-amber-500/50 bg-[#1a1608]/95 px-2.5 py-1.5 text-[11px] text-amber-200 shadow-lg">
                Objects are offset {Math.round(spatialBounds.originDistCm / 100)} m from Palbox origin — camera centered on structures.
              </div>
            )}

            {webglError && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#070b14] px-6 text-center text-xs text-slate-400">
                {webglError}
              </div>
            )}

            {/* Projected 3D Chest Stack Tags */}
            {showChestTags && !loading && !webglError && (
              <div className="pointer-events-none absolute inset-0 overflow-hidden">
                {chestTags.map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => {
                      const found = enrichedItems.find((i) => i.id === tag.id);
                      if (found) {
                        setSelectedId(found.id);
                        setHoveredItem(found);
                        cameraApiRef.current?.focusItem(found);
                      }
                    }}
                    style={{
                      left: tag.x,
                      top: tag.y,
                      transform: 'translate(-50%, -100%)',
                    }}
                    title={`${tag.label} (${tag.stacks} stacks)`}
                    className={`pointer-events-auto absolute inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold shadow-lg transition-transform hover:scale-110 ${
                      selectedId === tag.id
                        ? 'border-white bg-emerald-500 text-slate-950'
                        : 'border-emerald-400/70 bg-[#062e22] text-emerald-200'
                    }`}
                  >
                    <Package className="h-2.5 w-2.5" />
                    <span>{tag.stacks}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Selected Object Readout (solid background, no backdrop-filter over WebGL) */}
            {hoveredItem && (
              <div className="absolute top-3 left-3 max-w-[280px] rounded-lg border border-[#2a364e] bg-[#0d1422] p-2.5 text-[11px] shadow-xl">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">{hoveredItem.label}</div>
                    <div className="font-mono text-[10px] text-slate-400">
                      {BUILDING_SUB_CAT_META[hoveredItem.subCategory].label}
                      {hoveredItem.materialLabel ? ` · ${hoveredItem.materialLabel}` : ''}
                    </div>
                    <div className="font-mono text-[10px] text-slate-400">
                      X {Math.round(hoveredItem.localX)} · Y {Math.round(hoveredItem.localY)} · Z{' '}
                      {Math.round(hoveredItem.localZ)} · Yaw {Math.round(hoveredItem.yawRotation)}°
                    </div>
                    {(hoveredItem.hp !== undefined || hoveredItem.inclusionSource === 'proximity_fallback') && (
                      <div className="mt-1 flex flex-wrap gap-1.5 font-mono text-[9px]">
                        {hoveredItem.hp !== undefined && (
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                            HP {hoveredItem.hp.toLocaleString()}
                          </span>
                        )}
                        {hoveredItem.inclusionSource === 'proximity_fallback' && (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-200">
                            Nearby Match
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setHoveredItem(null);
                      setSelectedId(null);
                    }}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
                {typeof hoveredItem.stackCount === 'number' && (
                  <div className="mt-1.5 border-t border-[#1e2a40] pt-1.5 font-mono text-[10px] text-emerald-300">
                    Stacks: {hoveredItem.stackCount}
                    {hoveredItem.slotCount ? ` / ${hoveredItem.slotCount} slots` : ''}
                    {hoveredItem.sampleItems && hoveredItem.sampleItems.length > 0 && (
                      <div className="mt-1 space-y-0.5 text-slate-300">
                        {hoveredItem.sampleItems.map((si, idx) => (
                          <div key={idx} className="truncate">
                            {si.itemId} ×{si.quantity}
                            {typeof si.durability === 'number' ? ` (${Math.round(si.durability)})` : ''}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="pointer-events-none absolute bottom-2.5 left-3 rounded border border-[#1f293d] bg-[#090f1a] px-2.5 py-1 font-mono text-[10px] text-slate-400">
              Drag to orbit · Right-drag/Shift to pan · Scroll to zoom · Esc to close · Showing{' '}
              {visibleItems.length}/{enrichedItems.length}
            </div>
          </div>

          {inspectorOpen && (
            <aside className="flex w-72 shrink-0 flex-col border-l border-[#1e2638] bg-[#0c121f]">
              <div className="border-b border-[#1c2435] p-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={inspectorQuery}
                    onChange={(e) => setInspectorQuery(e.target.value)}
                    placeholder="Search objects, materials, items…"
                    className="h-7 w-full rounded border border-[#2a3348] bg-[#080d17] pl-7 pr-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div className="mt-1.5 font-mono text-[10px] text-slate-400">
                  {totalInspectorCount.toLocaleString()} matches (virtualized)
                </div>
              </div>
              <div
                ref={inspectorScrollRef}
                onScroll={(e) => setInspectorScrollTop(e.currentTarget.scrollTop)}
                className="relative flex-1 overflow-y-auto px-2 py-1 text-[11px]"
              >
                <div style={{ height: totalScrollHeight, position: 'relative' }}>
                  {windowedItems.map((it, offsetIdx) => {
                    const rowIdx = startIdx + offsetIdx;
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => {
                          setSelectedId(it.id);
                          setHoveredItem(it);
                          cameraApiRef.current?.focusItem(it);
                        }}
                        style={{
                          position: 'absolute',
                          top: rowIdx * INSPECTOR_ROW_HEIGHT,
                          left: 0,
                          right: 0,
                          height: INSPECTOR_ROW_HEIGHT - 4,
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded border px-2 text-left transition-colors ${
                          selectedId === it.id
                            ? 'border-sky-500 bg-sky-500/15 text-white'
                            : 'border-transparent bg-[#121a2b] text-slate-300 hover:border-[#2a364e] hover:text-white'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="h-2 w-2 shrink-0 rounded-[2px]"
                              style={{ backgroundColor: BUILDING_SUB_CAT_META[it.subCategory].dot }}
                            />
                            <span className="truncate font-medium">{it.label}</span>
                          </div>
                          <div className="truncate pl-3.5 font-mono text-[9px] text-slate-400">
                            Z:{Math.round(it.localZ)} · Yaw:{Math.round(it.yawRotation)}°
                            {it.materialLabel ? ` · ${it.materialLabel}` : ''}
                          </div>
                        </div>
                        {typeof it.stackCount === 'number' && (
                          <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-emerald-300">
                            {it.stackCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
