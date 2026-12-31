import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  ChevronDown,
  Crosshair,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Maximize2,
  Minus,
  Plus,
  Shield,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { WorldSaveState } from '../types/palstudio';
import { resolveEntityAsset } from '../utils/assetResolver';
import {
  MapBaseBlueprintPanel,
  type BlueprintPanelTab,
  type MapBaseInfo,
  type PlacementRequest,
} from './MapBaseBlueprintPanel';

// Exact verified PalStudio map icon assets
const MAP_ICONS = {
  origin: '/assets/items/t_compass_icon_normal.webp',
  player: '/assets/items/t_icon_compass_11.webp',
  base: '/assets/items/t_icon_compass_camp.webp',
  labels: '/assets/items/t_icon_buildobject_signboard.webp',
  fastTravel: '/assets/items/t_icon_compass_ftunlockmap.webp',
  watchtower: '/assets/items/t_icon_compass_fttower.webp',
  towerBoss: '/assets/items/t_icon_compass_tower.webp',
  dungeon: '/assets/items/t_icon_compass_dungeon.webp',
  relic: '/assets/items/t_icon_compass_relic.webp',
  journal: '/assets/items/t_itemicon_consume_technologybook_g1.webp',
  skillFruit: '/assets/items/t_icon_compass_09.webp',
  peach: '/assets/items/t_itemicon_consume_affectionfruit_01.webp',
  alphaPal: '/assets/items/t_anubis_icon_normal.webp',
  boss: '/assets/items/t_icon_compass_06.webp',
  predator: '/assets/items/t_predator_icon_normal.webp',
  bounty: '/assets/items/t_icon_compass_bounty.webp',
  camp: '/assets/items/t_icon_camp.webp',
} as const;

function AncientRuinsChevronIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
      <path
        d="M14.5 5.5 7 12l7.5 6.5M20 5.5 12.5 12l7.5 6.5"
        fill="none"
        stroke="#f8fafc"
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14.5 5.5 7 12l7.5 6.5M20 5.5 12.5 12l7.5 6.5"
        fill="none"
        stroke="#c026d3"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

type MapArea = 'MainMap' | 'Tree';

const MAP_AREAS: Record<
  MapArea,
  {
    min: { x: number; y: number };
    max: { x: number; y: number };
    tileDir: string;
    zoom: number;
    displayName: string;
  }
> = {
  MainMap: {
    min: { x: -1099400.0, y: -724400.0 },
    max: { x: 349400.0, y: 724400.0 },
    tileDir: 'mainmap',
    zoom: 2, // 4x4 grid (2048x2048 crisp satellite tiles)
    displayName: 'Palpagos Islands',
  },
  Tree: {
    min: { x: 347351.5, y: -818197.0 },
    max: { x: 689148.5, y: -476400.0 },
    tileDir: 'tree',
    zoom: 2,
    displayName: 'The World Tree',
  },
};

// Palworld in-game coordinate conversion constants from palstudio/geo/utils.ts
const TRANSLATION_X = 123930.0;
const TRANSLATION_Y = 157935.0;
const SCALE = 459.0;

function worldToGame(wx: number, wy: number): { x: number; y: number } {
  return {
    x: Math.round((wy - TRANSLATION_Y) / SCALE),
    y: Math.round((wx + TRANSLATION_X) / SCALE),
  };
}

function gameToWorld(gx: number, gy: number): { wx: number; wy: number } {
  return {
    wx: gy * SCALE - TRANSLATION_X,
    wy: gx * SCALE + TRANSLATION_Y,
  };
}

function normalizeFlagId(id: string): string {
  return id.trim().toLowerCase().replace(/-/g, '');
}

interface DataSpawnerPoint {
  class: string;
  name: string;
  x: number;
  y: number;
  z: number;
  instance_id: string;
}

interface WorldPoiData {
  fastTravel: {
    key: string;
    id: string;
    name: string;
    kind: 'fast_travel' | 'watchtower';
    x: number;
    y: number;
    z: number;
  }[];
  towers: { key: string; name: string; bossType: string; x: number; y: number; z: number }[];
  bosses: {
    spawnerId: string;
    characterId: string;
    level: number;
    spawnType: string;
    x: number;
    y: number;
    z: number;
  }[];
  dungeons: { key: string; name: string; cls: string; x: number; y: number; z: number }[];
  relics: { key: string; relicType: string; name: string; x: number; y: number; z: number }[];
  camps: { key: string; name: string; x: number; y: number; z: number }[];
  ruins: { key: string; name: string; x: number; y: number; z: number }[];
  notes: { key: string; name: string; x: number; y: number; z: number }[];
}

interface SelectedMarker {
  id: string;
  category:
    | 'base'
    | 'player'
    | 'fast_travel'
    | 'watchtower'
    | 'tower'
    | 'boss'
    | 'alpha'
    | 'predator'
    | 'bounty'
    | 'dungeon'
    | 'relic'
    | 'camp'
    | 'ruin'
    | 'note'
    | 'skill_fruit'
    | 'peach';
  title: string;
  subtitle: string;
  wx: number;
  wy: number;
  wz: number;
  gameX: number;
  gameY: number;
  iconSrc?: string;
  characterId?: string;
  level?: number;
  meta?: string;
  unlocked?: boolean;
  baseIndex?: number;
  guildName?: string;
  isApproxLocation?: boolean;
}

interface LayerOptions {
  // General
  origin: boolean;
  players: boolean;
  bases: boolean;
  labels: boolean;
  // Locations
  fastTravel: boolean;
  watchtowers: boolean;
  towerBosses: boolean;
  dungeons: boolean;
  ancientRuins: boolean;
  // Collectibles
  relics: boolean;
  journals: boolean;
  skillFruits: boolean;
  peaches: boolean;
  // Points of Interest
  alphaPals: boolean;
  bosses: boolean;
  predatorPals: boolean;
  bountyTargets: boolean;
  camps: boolean;
}

const WORLD_SPAN = 400; // Three.js units across full map
const TERRAIN_SEGMENTS = 192;

function worldToSceneXZ(wx: number, wy: number, area: MapArea): [number, number] {
  const { min, max } = MAP_AREAS[area];
  const u = (wy - min.y) / (max.y - min.y); // horizontal = +Y
  const v = (max.x - wx) / (max.x - min.x); // vertical = -X (North = -Z)
  return [(u - 0.5) * WORLD_SPAN, (v - 0.5) * WORLD_SPAN];
}

function sceneXZToWorld(sx: number, sz: number, area: MapArea): { wx: number; wy: number } {
  const { min, max } = MAP_AREAS[area];
  const u = sx / WORLD_SPAN + 0.5;
  const v = sz / WORLD_SPAN + 0.5;
  return {
    wx: max.x - v * (max.x - min.x),
    wy: min.y + u * (max.y - min.y),
  };
}

function decodeDemElevationMeters(r: number, g: number): number {
  const cm = r * 512 + g * 2 - 50000;
  return cm / 100;
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// Bounding boundary coordinates around the main playable archipelago for subtle border stroke
const MAIN_BOUNDARY_COORDS = [
  { wx: -1050000, wy: -480000 },
  { wx: -980000, wy: -20000 },
  { wx: -820000, wy: 220000 },
  { wx: -550000, wy: 590000 },
  { wx: 40000, wy: 650000 },
  { wx: 250000, wy: 540000 },
  { wx: 280000, wy: 240000 },
  { wx: 280000, wy: -160000 },
  { wx: 90000, wy: -450000 },
  { wx: -350000, wy: -650000 },
  { wx: -780000, wy: -650000 },
];

interface SceneContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  renderer: THREE.WebGLRenderer;
  terrainMesh: THREE.Mesh | null;
  terrainHeights: Float32Array | null;
  waterMesh: THREE.Mesh;
  sampleHeightY: (sx: number, sz: number) => number;
  requestRender: () => void;
  transitionTo: (pos: THREE.Vector3, target: THREE.Vector3, duration?: number) => void;
  setTerrainMode: (use3D: boolean) => void;
}

interface WorldMap3DViewProps {
  world: WorldSaveState | null;
  readOnlyMode?: boolean;
  focusBaseCoord?: { wx: number; wy: number; label: string } | null;
  onClearFocus?: () => void;
  onOpenGuild?: () => void;
  onUpdateWorld?: (updater: (prev: WorldSaveState) => WorldSaveState) => void;
  onNotify?: (msg: string) => void;
}

interface ResolvedPlayerEntry {
  id: string;
  name: string;
  guildId: string;
  level: number;
  hp: number;
  maxHp: number;
  palCount: number;
  wx: number;
  wy: number;
  wz: number;
  gameX: number;
  gameY: number;
  isApproxLocation: boolean;
}

interface ResolvedBaseEntry {
  id: string;
  name: string;
  guildId: string;
  guildName: string;
  wx: number;
  wy: number;
  wz: number;
  gameX: number;
  gameY: number;
  level: number;
  workerSlots: number;
  baseIndex: number;
}

function drawAncientRuinArrow(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  isActive: boolean,
) {
  const s = isActive ? 1.15 : 0.92;
  ctx.save();
  ctx.translate(px, py);
  ctx.scale(s, s);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const drawChevrons = (color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(2, -7);
    ctx.lineTo(-5.5, 0);
    ctx.lineTo(2, 7);
    ctx.moveTo(8, -7);
    ctx.lineTo(0.5, 0);
    ctx.lineTo(8, 7);
    ctx.stroke();
  };

  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 4;
  drawChevrons('#f8fafc', 4.6);
  ctx.shadowColor = 'transparent';
  drawChevrons('#c026d3', 2.4);
  ctx.restore();
}

function drawBaseMarker(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  isHoveredOrSelected: boolean,
  baseSprite: HTMLImageElement | null,
) {
  // Outer blue translucent dashed base camp boundary circle
  const ringR = 26;
  ctx.save();
  ctx.beginPath();
  ctx.arc(px, py, ringR, 0, Math.PI * 2);
  ctx.fillStyle = isHoveredOrSelected ? 'rgba(59, 130, 246, 0.28)' : 'rgba(37, 99, 235, 0.18)';
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.setLineDash([7, 5]);
  ctx.strokeStyle = '#3b82f6';
  ctx.stroke();
  ctx.restore();

  if (baseSprite) {
    const sz = isHoveredOrSelected ? 32 : 28;
    ctx.save();
    ctx.shadowColor = 'rgba(37, 99, 235, 0.85)';
    ctx.shadowBlur = isHoveredOrSelected ? 10 : 5;
    ctx.drawImage(baseSprite, px - sz / 2, py - sz / 2, sz, sz);
    ctx.restore();
    return;
  }

  // Fallback diamond badge while sprite loads
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(Math.PI / 4);
  ctx.beginPath();
  ctx.roundRect(-10, -10, 20, 20, 3);
  ctx.fillStyle = '#2563eb';
  ctx.fill();
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = '#e0f2fe';
  ctx.stroke();
  ctx.restore();
}

function drawPlacementMarker(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  gameX: number,
  gameY: number,
  mode: 'locked' | 'cursor',
  label: string,
  baseSprite: HTMLImageElement | null,
) {
  const isLocked = mode === 'locked';
  const ringColor = isLocked ? '#10b981' : '#f59e0b';
  const fillTint = isLocked ? 'rgba(16, 185, 129, 0.2)' : 'rgba(245, 158, 11, 0.12)';
  const ringR = 28;

  ctx.save();
  ctx.beginPath();
  ctx.arc(px, py, ringR, 0, Math.PI * 2);
  ctx.fillStyle = fillTint;
  ctx.fill();
  ctx.lineWidth = isLocked ? 2.6 : 1.8;
  ctx.setLineDash(isLocked ? [6, 4] : [4, 4]);
  ctx.strokeStyle = ringColor;
  ctx.stroke();
  ctx.restore();

  if (baseSprite) {
    ctx.save();
    ctx.globalAlpha = isLocked ? 0.95 : 0.72;
    ctx.drawImage(baseSprite, px - 14, py - 14, 28, 28);
    ctx.restore();
  }

  // Crosshair ticks
  ctx.save();
  ctx.strokeStyle = ringColor;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(px - 6, py);
  ctx.lineTo(px + 6, py);
  ctx.moveTo(px, py - 6);
  ctx.lineTo(px, py + 6);
  ctx.stroke();

  const text = `${isLocked ? label : 'Click to place'} (${gameX}, ${gameY})`;
  ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
  const tw = ctx.measureText(text).width;
  ctx.fillStyle = 'rgba(10, 15, 29, 0.9)';
  ctx.fillRect(px - tw / 2 - 5, py + ringR + 4, tw + 10, 16);
  ctx.fillStyle = isLocked ? '#6ee7b7' : '#fcd34d';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(text, px, py + ringR + 7);
  ctx.restore();
}

function drawPlayerPin(ctx: CanvasRenderingContext2D, px: number, py: number, isHoveredOrSelected: boolean) {
  ctx.save();
  // Soft drop shadow
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur = isHoveredOrSelected ? 10 : 6;
  ctx.shadowOffsetY = 2;

  // Classic crisp white teardrop map pin pointing down to (px, py)
  ctx.beginPath();
  ctx.moveTo(px, py);
  ctx.bezierCurveTo(px - 8, py - 9, px - 8.5, py - 21, px, py - 21);
  ctx.bezierCurveTo(px + 8.5, py - 21, px + 8, py - 9, px, py);
  ctx.closePath();
  ctx.fillStyle = isHoveredOrSelected ? '#e0f2fe' : '#f8fafc';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = isHoveredOrSelected ? '#38bdf8' : '#0f172a';
  ctx.stroke();

  // Inner dot
  ctx.shadowColor = 'transparent';
  ctx.beginPath();
  ctx.arc(px, py - 13.5, 3, 0, Math.PI * 2);
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.restore();
}

export function WorldMap3DView({
  world,
  readOnlyMode = false,
  focusBaseCoord,
  onClearFocus,
  onOpenGuild,
  onUpdateWorld,
  onNotify,
}: WorldMap3DViewProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const canvas2dRef = useRef<HTMLCanvasElement>(null);

  const [area, setArea] = useState<MapArea>('MainMap');
  const [is3D, setIs3D] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(true);
  const [loadingTerrain, setLoadingTerrain] = useState(true);
  const [poiData, setPoiData] = useState<WorldPoiData | null>(null);
  const [skillFruitsData, setSkillFruitsData] = useState<DataSpawnerPoint[]>([]);
  const [peachesData, setPeachesData] = useState<DataSpawnerPoint[]>([]);
  const [mapUnlockedView, setMapUnlockedView] = useState(false);

  // Save filter states
  const [hideUnlockedFt, setHideUnlockedFt] = useState(false);
  const [hideUnlockedWatch, setHideUnlockedWatch] = useState(false);
  const [hideCollectedRelics, setHideCollectedRelics] = useState(false);

  // Selected player / guild filters when a save file is loaded
  const [loadedPlayerIds, setLoadedPlayerIds] = useState<string[]>([]);
  const [loadedGuildIds, setLoadedGuildIds] = useState<string[]>([]);

  // Accordion collapsed state for Map Options sections
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({
    general: false,
    locations: false,
    collectibles: false,
    poi: false,
    quickBases: false,
    loadedPlayers: false,
  });

  // Layer toggles
  const [layers, setLayers] = useState<LayerOptions>({
    origin: false,
    players: true,
    bases: true,
    labels: false,
    fastTravel: true,
    watchtowers: true,
    towerBosses: true,
    dungeons: true,
    ancientRuins: false,
    relics: true,
    journals: false,
    skillFruits: false,
    peaches: false,
    alphaPals: true,
    bosses: true,
    predatorPals: true,
    bountyTargets: true,
    camps: false,
  });

  // Interactive UI state
  const [selectedMarker, setSelectedMarker] = useState<SelectedMarker | null>(null);
  const [hoveredMarker, setHoveredMarker] = useState<{
    marker: SelectedMarker;
    px: number;
    py: number;
  } | null>(null);
  const [hudCoords, setHudCoords] = useState<{ x: number; y: number }>({ x: -205, y: -981 });
  const [hudZoom, setHudZoom] = useState(1.32);
  const [hudPitch, setHudPitch] = useState(0.0);
  const [cameraAzimuth, setCameraAzimuth] = useState(0.0);

  // Left-side Base Blueprint panel state
  const [bpPanelOpen, setBpPanelOpen] = useState(false);
  const [bpPanelTab, setBpPanelTab] = useState<BlueprintPanelTab>('actions');
  const [selectedBaseId, setSelectedBaseId] = useState<string | null>(null);
  const [isPickingOnMap, setIsPickingOnMap] = useState(false);
  const [pickTarget, setPickTarget] = useState<PlacementRequest | null>(null);
  const [cursorPickPreview, setCursorPickPreview] = useState<{
    wx: number;
    wy: number;
    gameX: number;
    gameY: number;
  } | null>(null);

  // Cached image sprite instances for 2D canvas drawing
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const request2dRedrawRef = useRef<() => void>(() => {});
  const autoFocusedSaveRef = useRef<string | null>(null);

  // Flatten all bases across guilds
  const allBases = useMemo<ResolvedBaseEntry[]>(() => {
    const out: ResolvedBaseEntry[] = [];
    let runningBaseIndex = 0;
    for (const g of world?.guilds ?? []) {
      for (const b of g.bases) {
        runningBaseIndex += 1;
        const wx = typeof b.unrealX === 'number' ? b.unrealX : b.coordX * 100;
        const wy = typeof b.unrealY === 'number' ? b.unrealY : b.coordY * 100;
        const wz = typeof b.unrealZ === 'number' ? b.unrealZ : 2000;
        const game = worldToGame(wx, wy);
        out.push({
          id: b.baseId || b.id,
          name: b.name,
          guildId: g.id,
          guildName: g.name,
          wx,
          wy,
          wz,
          gameX: typeof b.mapX === 'number' ? b.mapX : game.x,
          gameY: typeof b.mapY === 'number' ? b.mapY : game.y,
          level: b.level,
          workerSlots: b.workerSlots,
          baseIndex: runningBaseIndex,
        });
      }
    }
    return out;
  }, [world]);

  // Richer base entries for the left-side MapBaseBlueprintPanel
  const mapBaseInfos = useMemo<MapBaseInfo[]>(() => {
    const out: MapBaseInfo[] = [];
    let runningBaseIndex = 0;
    for (const g of world?.guilds ?? []) {
      for (const b of g.bases) {
        runningBaseIndex += 1;
        const wx = typeof b.unrealX === 'number' ? b.unrealX : b.coordX * 100;
        const wy = typeof b.unrealY === 'number' ? b.unrealY : b.coordY * 100;
        const wz = typeof b.unrealZ === 'number' ? b.unrealZ : 2000;
        const game = worldToGame(wx, wy);
        out.push({
          id: b.id,
          baseId: b.baseId || b.id,
          name: b.name,
          guildId: g.id,
          guildName: g.name,
          region: b.region,
          wx,
          wy,
          wz,
          gameX: typeof b.mapX === 'number' ? b.mapX : game.x,
          gameY: typeof b.mapY === 'number' ? b.mapY : game.y,
          level: b.level,
          workerSlots: b.workerSlots,
          baseIndex: runningBaseIndex,
          storageCount: b.storageContainers?.length ?? 0,
        });
      }
    }
    return out;
  }, [world]);

  const activeBaseInfo = useMemo<MapBaseInfo | null>(
    () => mapBaseInfos.find((b) => b.baseId === selectedBaseId) ?? mapBaseInfos[0] ?? null,
    [mapBaseInfos, selectedBaseId],
  );

  // Count pals per player
  const palCountByPlayer = useMemo(() => {
    const counts = new Map<string, number>();
    for (const pal of world?.pals ?? []) {
      if (pal.container === 'global') continue;
      if (pal.ownerPlayerId) {
        counts.set(pal.ownerPlayerId, (counts.get(pal.ownerPlayerId) ?? 0) + 1);
      }
    }
    return counts;
  }, [world]);

  // Build resolved player list with world coordinates (falling back to their guild base if save omits LastTransform)
  const allPlayers = useMemo<ResolvedPlayerEntry[]>(() => {
    if (!world?.players) return [];
    return world.players.map((p) => {
      const hasRealCoords =
        typeof p.unrealX === 'number' &&
        typeof p.unrealY === 'number' &&
        (p.unrealX !== 0 || p.unrealY !== 0);
      const guildBase =
        allBases.find((b) => b.guildId === p.guildId) ?? allBases[0] ?? null;

      let wx = 0;
      let wy = 0;
      let wz = 2000;
      let isApproxLocation = false;

      if (hasRealCoords) {
        wx = p.unrealX as number;
        wy = p.unrealY as number;
        wz = typeof p.unrealZ === 'number' ? p.unrealZ : 2000;
      } else if (guildBase) {
        // Place just above the guild's primary base if player transform wasn't present in save
        wx = guildBase.wx;
        wy = guildBase.wy;
        wz = guildBase.wz + 200;
        isApproxLocation = true;
      } else {
        // Hill of Beginnings default fallback
        wx = -358785;
        wy = 267940;
        wz = 7910;
        isApproxLocation = true;
      }

      const g = worldToGame(wx, wy);
      return {
        id: p.id,
        name: p.name,
        guildId: p.guildId,
        level: p.level,
        hp: p.hp,
        maxHp: p.maxHp,
        palCount: palCountByPlayer.get(p.id) ?? 0,
        wx,
        wy,
        wz,
        gameX: typeof p.mapX === 'number' && hasRealCoords ? p.mapX : g.x,
        gameY: typeof p.mapY === 'number' && hasRealCoords ? p.mapY : g.y,
        isApproxLocation,
      };
    });
  }, [world, allBases, palCountByPlayer]);

  // Auto-load primary player & guild(s) when a new save file is loaded
  useEffect(() => {
    if (!world) {
      setLoadedPlayerIds([]);
      setLoadedGuildIds([]);
      autoFocusedSaveRef.current = null;
      return;
    }

    const saveKey = `${world.worldName}:${world.players.length}:${world.guilds.length}:${allBases.length}`;
    if (autoFocusedSaveRef.current === saveKey) return;
    autoFocusedSaveRef.current = saveKey;

    const firstPlayer = world.players[0];
    const firstGuildWithBase = world.guilds.find((g) => g.bases.length > 0) ?? world.guilds[0];

    setLoadedPlayerIds(firstPlayer ? [firstPlayer.id] : []);
    setLoadedGuildIds(firstGuildWithBase ? [firstGuildWithBase.id] : []);
    setLayers((prev) => ({ ...prev, players: true, bases: true }));
  }, [world, allBases.length]);

  // Collect unlocked fast travel / collected relics / defeated towers from loaded save
  const saveProgress = useMemo(() => {
    const unlockedFt = new Set<string>();
    const collectedRelics = new Set<string>();
    const defeatedTowers = new Set<string>();
    for (const p of world?.players ?? []) {
      for (const id of p.unlockedFastTravelIds ?? []) unlockedFt.add(normalizeFlagId(id));
      for (const id of p.collectedRelicIds ?? []) collectedRelics.add(normalizeFlagId(id));
      for (const id of p.defeatedTowerIds ?? []) defeatedTowers.add(normalizeFlagId(id));
    }
    return { unlockedFt, collectedRelics, defeatedTowers };
  }, [world]);

  // Load POI and collectible coordinate datasets once
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch('/assets/map/world_pois.json')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch('/assets/data/skill_fruits.json')
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
      fetch('/assets/data/kinship_peach.json')
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []),
    ]).then(([pois, fruits, peaches]) => {
      if (cancelled) return;
      setPoiData(
        pois ?? {
          fastTravel: [],
          towers: [],
          bosses: [],
          dungeons: [],
          relics: [],
          camps: [],
          ruins: [],
          notes: [],
        },
      );
      setSkillFruitsData(Array.isArray(fruits) ? fruits : []);
      setPeachesData(Array.isArray(peaches) ? peaches : []);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Build visible loaded players / bases subsets
  const visiblePlayers = useMemo(() => {
    if (!world || !layers.players) return [];
    if (loadedPlayerIds.length === 0) return [];
    return allPlayers.filter((p) => loadedPlayerIds.includes(p.id));
  }, [world, layers.players, loadedPlayerIds, allPlayers]);

  const visibleBases = useMemo(() => {
    if (!world || !layers.bases) return [];
    if (loadedGuildIds.length === 0) return [];
    return allBases.filter((b) => loadedGuildIds.includes(b.guildId));
  }, [world, layers.bases, loadedGuildIds, allBases]);

  // Build marker list for active area
  const markers = useMemo<SelectedMarker[]>(() => {
    const list: SelectedMarker[] = [];
    const { min, max } = MAP_AREAS[area];
    const inBounds = (wx: number, wy: number) =>
      wx >= min.x && wx <= max.x && wy >= min.y && wy <= max.y;

    if (poiData) {
      // Fast Travel & Watchtowers
      for (const ft of poiData.fastTravel) {
        if (!inBounds(ft.x, ft.y)) continue;
        const isWatch = ft.kind === 'watchtower';
        if (isWatch && !layers.watchtowers) continue;
        if (!isWatch && !layers.fastTravel) continue;
        const unlocked =
          mapUnlockedView ||
          saveProgress.unlockedFt.has(normalizeFlagId(ft.key)) ||
          saveProgress.unlockedFt.has(normalizeFlagId(ft.id));
        if (isWatch && hideUnlockedWatch && unlocked) continue;
        if (!isWatch && hideUnlockedFt && unlocked) continue;
        const g = worldToGame(ft.x, ft.y);
        list.push({
          id: `ft-${ft.key}`,
          category: isWatch ? 'watchtower' : 'fast_travel',
          title: ft.name,
          subtitle: isWatch ? 'Watchtower' : 'Fast Travel Statue',
          wx: ft.x,
          wy: ft.y,
          wz: ft.z,
          gameX: g.x,
          gameY: g.y,
          unlocked,
          iconSrc: isWatch
            ? '/assets/items/t_icon_compass_fttower.webp'
            : '/assets/items/t_icon_compass_ftunlockmap.webp',
          meta: unlocked ? 'Unlocked' : ft.id,
        });
      }

      // Tower Bosses
      if (layers.towerBosses) {
        for (const t of poiData.towers) {
          if (!inBounds(t.x, t.y)) continue;
          const g = worldToGame(t.x, t.y);
          const defeated = saveProgress.defeatedTowers.has(normalizeFlagId(t.bossType));
          list.push({
            id: `tower-${t.key}`,
            category: 'tower',
            title: t.name,
            subtitle: 'Tower Boss',
            wx: t.x,
            wy: t.y,
            wz: t.z,
            gameX: g.x,
            gameY: g.y,
            unlocked: defeated,
            iconSrc: '/assets/items/t_icon_compass_tower.webp',
            meta: defeated ? 'Cleared in save' : t.bossType,
          });
        }
      }

      // Dungeons
      if (layers.dungeons) {
        for (const d of poiData.dungeons) {
          if (!inBounds(d.x, d.y)) continue;
          const g = worldToGame(d.x, d.y);
          list.push({
            id: `dungeon-${d.key}`,
            category: 'dungeon',
            title: d.name,
            subtitle: 'Dungeon Entrance',
            wx: d.x,
            wy: d.y,
            wz: d.z,
            gameX: g.x,
            gameY: g.y,
            iconSrc: '/assets/items/t_icon_compass_dungeon.webp',
          });
        }
      }

      // Relics (Lifmunk Effigies)
      if (layers.relics) {
        for (const r of poiData.relics) {
          if (!inBounds(r.x, r.y)) continue;
          const collected =
            mapUnlockedView || saveProgress.collectedRelics.has(normalizeFlagId(r.key));
          if (hideCollectedRelics && collected) continue;
          const g = worldToGame(r.x, r.y);
          list.push({
            id: `relic-${r.key}`,
            category: 'relic',
            title: r.name,
            subtitle: 'Lifmunk Effigy',
            wx: r.x,
            wy: r.y,
            wz: r.z,
            gameX: g.x,
            gameY: g.y,
            unlocked: collected,
            iconSrc: '/assets/items/t_icon_compass_relic.webp',
            meta: collected ? 'Collected' : r.relicType,
          });
        }
      }

      // Camps
      if (layers.camps) {
        for (const c of poiData.camps) {
          if (!inBounds(c.x, c.y)) continue;
          const g = worldToGame(c.x, c.y);
          list.push({
            id: `camp-${c.key}`,
            category: 'camp',
            title: c.name
              .replace(/BP_NPCCampSpawner_/i, '')
              .replace(/_UAID_.*/i, '')
              .replace(/_/g, ' '),
            subtitle: 'Enemy Camp',
            wx: c.x,
            wy: c.y,
            wz: c.z,
            gameX: g.x,
            gameY: g.y,
            iconSrc: MAP_ICONS.camp,
          });
        }
      }

      // Ancient Ruins
      if (layers.ancientRuins) {
        for (const r of poiData.ruins) {
          if (!inBounds(r.x, r.y)) continue;
          const g = worldToGame(r.x, r.y);
          list.push({
            id: `ruin-${r.key}`,
            category: 'ruin',
            title: r.name,
            subtitle: 'Ancient Ruin',
            wx: r.x,
            wy: r.y,
            wz: r.z,
            gameX: g.x,
            gameY: g.y,
            iconSrc: undefined,
          });
        }
      }

      // Journals (Notes)
      if (layers.journals) {
        for (const n of poiData.notes) {
          if (!inBounds(n.x, n.y)) continue;
          const g = worldToGame(n.x, n.y);
          list.push({
            id: `note-${n.key}`,
            category: 'note',
            title: `Journal: ${n.key}`,
            subtitle: 'World Memo',
            wx: n.x,
            wy: n.y,
            wz: n.z,
            gameX: g.x,
            gameY: g.y,
            iconSrc: MAP_ICONS.journal,
          });
        }
      }

      // Bosses, Alpha Pals, Predator Pals, Bounty Targets
      for (const b of poiData.bosses) {
        if (!inBounds(b.x, b.y)) continue;
        const st = b.spawnType;
        const isAlpha = st === 'alpha';
        const isPredator = st === 'predator';
        const isBounty = st === 'bounty';
        const isBoss = st === 'boss' || (!isAlpha && !isPredator && !isBounty);

        if (isAlpha && !layers.alphaPals) continue;
        if (isBoss && !layers.bosses) continue;
        if (isPredator && !layers.predatorPals) continue;
        if (isBounty && !layers.bountyTargets) continue;

        const g = worldToGame(b.x, b.y);
        const cat = isAlpha ? 'alpha' : isPredator ? 'predator' : isBounty ? 'bounty' : 'boss';

        let palIcon = '/assets/items/t_unknown_icon_normal.webp';
        let titleName = b.characterId;

        if (b.characterId && b.characterId !== 'None') {
          const resolved = resolveEntityAsset(b.characterId);
          palIcon = resolved.src;
          titleName = resolved.friendlyName;
        } else if (isBounty) {
          titleName = 'Bounty Target';
          palIcon = MAP_ICONS.bounty;
        } else if (isPredator) {
          titleName = 'Predator Pal';
          palIcon = MAP_ICONS.predator;
        } else if (isBoss) {
          palIcon = MAP_ICONS.boss;
        }

        list.push({
          id: `boss-${b.spawnerId}-${b.x}`,
          category: cat,
          title: titleName,
          subtitle: isAlpha
            ? `Alpha Pal · Lv. ${b.level}`
            : isPredator
              ? `Predator Pal · Lv. ${b.level || '?'}`
              : isBounty
                ? 'Bounty Target'
                : `Boss · Lv. ${b.level}`,
          wx: b.x,
          wy: b.y,
          wz: b.z,
          gameX: g.x,
          gameY: g.y,
          level: b.level,
          characterId: b.characterId,
          iconSrc: palIcon,
        });
      }
    }

    // Skill Fruits (separate dataset)
    if (layers.skillFruits) {
      for (const sf of skillFruitsData) {
        if (!inBounds(sf.x, sf.y)) continue;
        const g = worldToGame(sf.x, sf.y);
        const variant = sf.class
          .replace(/BP_PalMapObjectSpawner_SkillFruits_?/i, '')
          .replace(/_C$/i, '')
          .replace(/_/g, ' ')
          .trim();
        list.push({
          id: `skillfruit-${sf.instance_id}`,
          category: 'skill_fruit',
          title: variant ? `Skill Fruit Tree (${variant})` : 'Skill Fruit Tree',
          subtitle: 'Skill Fruit',
          wx: sf.x,
          wy: sf.y,
          wz: sf.z,
          gameX: g.x,
          gameY: g.y,
          iconSrc: MAP_ICONS.skillFruit,
          meta: sf.instance_id,
        });
      }
    }

    // Kinship Peaches (separate dataset)
    if (layers.peaches) {
      for (const peach of peachesData) {
        if (!inBounds(peach.x, peach.y)) continue;
        const g = worldToGame(peach.x, peach.y);
        list.push({
          id: `peach-${peach.instance_id}`,
          category: 'peach',
          title: 'Kinship Peach',
          subtitle: 'Affection Fruit',
          wx: peach.x,
          wy: peach.y,
          wz: peach.z,
          gameX: g.x,
          gameY: g.y,
          iconSrc: '/assets/items/t_itemicon_consume_affectionfruit_01.webp',
          meta: peach.instance_id,
        });
      }
    }

    // Draw Guild Bases ABOVE static POIs
    for (const b of visibleBases) {
      if (!inBounds(b.wx, b.wy)) continue;
      list.push({
        id: `base-${b.id}`,
        category: 'base',
        title: b.name,
        subtitle: `Guild Base · ${b.guildName}`,
        wx: b.wx,
        wy: b.wy,
        wz: b.wz,
        gameX: b.gameX,
        gameY: b.gameY,
        meta: `Lv. ${b.level} · ${b.workerSlots} worker slots`,
        baseIndex: b.baseIndex,
        guildName: b.guildName,
      });
    }

    // Draw Loaded Player Pins ON TOP of everything
    for (const p of visiblePlayers) {
      if (!inBounds(p.wx, p.wy)) continue;
      list.push({
        id: `player-${p.id}`,
        category: 'player',
        title: p.name,
        subtitle: `Player · Lv. ${p.level}`,
        wx: p.wx,
        wy: p.wy,
        wz: p.wz,
        gameX: p.gameX,
        gameY: p.gameY,
        level: p.level,
        meta: `HP: ${p.hp} · ${p.palCount} pals${p.isApproxLocation ? ' · Near base' : ''}`,
        isApproxLocation: p.isApproxLocation,
      });
    }

    return list;
  }, [
    area,
    poiData,
    skillFruitsData,
    peachesData,
    visibleBases,
    visiblePlayers,
    saveProgress,
    layers,
    hideUnlockedFt,
    hideUnlockedWatch,
    hideCollectedRelics,
    mapUnlockedView,
  ]);

  // Counts for Map Options panel (with unlocked/collected denominators when save loaded)
  const counts = useMemo(() => {
    const { min, max } = MAP_AREAS[area];
    const inBounds = (wx: number, wy: number) =>
      wx >= min.x && wx <= max.x && wy >= min.y && wy <= max.y;

    const skillFruitsCount = skillFruitsData.filter((x) => inBounds(x.x, x.y)).length;
    const peachesCount = peachesData.filter((x) => inBounds(x.x, x.y)).length;

    const fallback = {
      fastTravel: 137,
      fastTravelUnlocked: 0,
      watchtowers: 20,
      watchtowersUnlocked: 0,
      towers: 13,
      dungeons: 170,
      relics: 360,
      relicsCollected: 0,
      alphaPals: 65,
      bosses: 21,
      predatorPals: 29,
      bountyTargets: 33,
      camps: 59,
      ruins: 106,
      journals: 64,
      skillFruits: skillFruitsCount,
      peaches: peachesCount,
    };
    if (!poiData) return fallback;

    const ft = poiData.fastTravel.filter((x) => inBounds(x.x, x.y));
    const ftStatuesList = ft.filter((x) => x.kind !== 'watchtower');
    const watchList = ft.filter((x) => x.kind === 'watchtower');
    const relicsList = poiData.relics.filter((x) => inBounds(x.x, x.y));

    const ftUnlocked = ftStatuesList.filter(
      (x) =>
        mapUnlockedView ||
        saveProgress.unlockedFt.has(normalizeFlagId(x.key)) ||
        saveProgress.unlockedFt.has(normalizeFlagId(x.id)),
    ).length;

    const watchUnlocked = watchList.filter(
      (x) =>
        mapUnlockedView ||
        saveProgress.unlockedFt.has(normalizeFlagId(x.key)) ||
        saveProgress.unlockedFt.has(normalizeFlagId(x.id)),
    ).length;

    const relicsCollected = relicsList.filter(
      (x) => mapUnlockedView || saveProgress.collectedRelics.has(normalizeFlagId(x.key)),
    ).length;

    let alpha = 0;
    let boss = 0;
    let predator = 0;
    let bounty = 0;
    for (const b of poiData.bosses) {
      if (!inBounds(b.x, b.y)) continue;
      if (b.spawnType === 'alpha') alpha++;
      else if (b.spawnType === 'boss') boss++;
      else if (b.spawnType === 'predator') predator++;
      else if (b.spawnType === 'bounty') bounty++;
      else boss++;
    }

    return {
      fastTravel: ftStatuesList.length,
      fastTravelUnlocked: ftUnlocked,
      watchtowers: watchList.length,
      watchtowersUnlocked: watchUnlocked,
      towers: poiData.towers.filter((x) => inBounds(x.x, x.y)).length,
      dungeons: poiData.dungeons.filter((x) => inBounds(x.x, x.y)).length,
      relics: relicsList.length,
      relicsCollected,
      alphaPals: alpha,
      bosses: boss,
      predatorPals: predator,
      bountyTargets: bounty,
      camps: poiData.camps.filter((x) => inBounds(x.x, x.y)).length,
      ruins: poiData.ruins.filter((x) => inBounds(x.x, x.y)).length,
      journals: poiData.notes.filter((x) => inBounds(x.x, x.y)).length,
      skillFruits: skillFruitsCount,
      peaches: peachesCount,
    };
  }, [poiData, skillFruitsData, peachesData, area, saveProgress, mapUnlockedView]);

  // Refs so Three.js event listeners never hold stale React state closures
  const sceneCtxRef = useRef<SceneContext | null>(null);
  const markersRef = useRef<SelectedMarker[]>(markers);
  const areaRef = useRef<MapArea>(area);
  const is3DRef = useRef<boolean>(is3D);
  const layersRef = useRef<LayerOptions>(layers);
  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const isPickingRef = useRef<boolean>(isPickingOnMap);
  const pickTargetRef = useRef<PlacementRequest | null>(pickTarget);
  const cursorPickRef = useRef<typeof cursorPickPreview>(cursorPickPreview);
  const bpPanelTabRef = useRef<BlueprintPanelTab>(bpPanelTab);

  markersRef.current = markers;
  areaRef.current = area;
  is3DRef.current = is3D;
  layersRef.current = layers;
  hoveredIdRef.current = hoveredMarker?.marker.id ?? null;
  selectedIdRef.current = selectedMarker?.id ?? null;
  isPickingRef.current = isPickingOnMap;
  pickTargetRef.current = pickTarget;
  cursorPickRef.current = cursorPickPreview;
  bpPanelTabRef.current = bpPanelTab;

  // Helper to load and cache image for 2D canvas
  const getCanvasImage = useCallback((src: string): HTMLImageElement | null => {
    const cache = imageCacheRef.current;
    const existing = cache.get(src);
    if (existing) {
      return existing.complete && existing.naturalWidth > 0 ? existing : null;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      request2dRedrawRef.current();
    };
    img.src = src;
    cache.set(src, img);
    return null;
  }, []);

  // Synchronized 2D overlay drawing (always reads fresh refs)
  const draw2dOverlay = useCallback(() => {
    const canvas = canvas2dRef.current;
    const ctx = sceneCtxRef.current;
    if (!canvas || !ctx) return;

    const g = canvas.getContext('2d');
    if (!g) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;

    g.save();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    const camera = ctx.camera;
    const activeArea = areaRef.current;
    const active3D = is3DRef.current;
    const activeLayers = layersRef.current;
    const activeMarkers = markersRef.current;
    const projVec = new THREE.Vector3();

    // 1. Subtle island boundary stroke
    if (activeArea === 'MainMap') {
      g.beginPath();
      let first = true;
      for (const pt of MAIN_BOUNDARY_COORDS) {
        const [sx, sz] = worldToSceneXZ(pt.wx, pt.wy, activeArea);
        const sy = active3D ? ctx.sampleHeightY(sx, sz) + 0.5 : 0;
        projVec.set(sx, sy, sz).project(camera);
        if (projVec.z > -1 && projVec.z < 1) {
          const px = (projVec.x * 0.5 + 0.5) * w;
          const py = (-projVec.y * 0.5 + 0.5) * h;
          if (first) {
            g.moveTo(px, py);
            first = false;
          } else {
            g.lineTo(px, py);
          }
        }
      }
      g.closePath();
      g.lineWidth = 1.4;
      g.strokeStyle = 'rgba(56, 189, 248, 0.28)';
      g.stroke();
    }

    // 2. Origin (0,0) authentic compass rose
    if (activeLayers.origin) {
      const origWorld = gameToWorld(0, 0);
      const [ox, oz] = worldToSceneXZ(origWorld.wx, origWorld.wy, activeArea);
      const oy = active3D ? ctx.sampleHeightY(ox, oz) + 1 : 0;
      projVec.set(ox, oy, oz).project(camera);
      if (projVec.z > -1 && projVec.z < 1) {
        const px = (projVec.x * 0.5 + 0.5) * w;
        const py = (-projVec.y * 0.5 + 0.5) * h;

        const compassImg = getCanvasImage(MAP_ICONS.origin);
        if (compassImg) {
          g.save();
          g.shadowColor = 'rgba(0,0,0,0.7)';
          g.shadowBlur = 8;
          g.drawImage(compassImg, px - 24, py - 24, 48, 48);
          g.restore();
        } else {
          g.strokeStyle = '#ef4444';
          g.lineWidth = 2;
          g.beginPath();
          g.moveTo(px - 14, py);
          g.lineTo(px + 14, py);
          g.stroke();
        }
      }
    }

    const baseSprite = getCanvasImage(MAP_ICONS.base);

    // 3. Draw all active markers
    for (const m of activeMarkers) {
      const [sx, sz] = worldToSceneXZ(m.wx, m.wy, activeArea);
      const sy = active3D ? ctx.sampleHeightY(sx, sz) + 2.0 : 0.2;
      projVec.set(sx, sy, sz).project(camera);

      if (projVec.z < -1 || projVec.z > 1) continue;

      const px = (projVec.x * 0.5 + 0.5) * w;
      const py = (-projVec.y * 0.5 + 0.5) * h;

      if (px < -48 || px > w + 48 || py < -48 || py > h + 48) continue;

      const isActive = m.id === hoveredIdRef.current || m.id === selectedIdRef.current;

      if (m.category === 'base') {
        drawBaseMarker(g, px, py, isActive, baseSprite);
      } else if (m.category === 'ruin') {
        drawAncientRuinArrow(g, px, py, isActive);
      } else if (m.category === 'player') {
        // Offset pin tip slightly upward if overlapping a base marker at exact coords
        drawPlayerPin(g, px, py - (m.isApproxLocation ? 8 : 0), isActive);
      } else if (
        m.category === 'alpha' ||
        m.category === 'boss' ||
        m.category === 'predator'
      ) {
        const radius = isActive ? 16 : 13.5;
        const ringColor =
          m.category === 'alpha' ? '#ef4444' : m.category === 'boss' ? '#a855f7' : '#38bdf8';

        g.beginPath();
        g.arc(px, py, radius, 0, Math.PI * 2);
        g.fillStyle = '#0f172a';
        g.fill();

        if (m.iconSrc) {
          const img = getCanvasImage(m.iconSrc);
          if (img) {
            g.save();
            g.beginPath();
            g.arc(px, py, radius - 1.5, 0, Math.PI * 2);
            g.clip();
            g.drawImage(
              img,
              px - (radius - 1.5),
              py - (radius - 1.5),
              (radius - 1.5) * 2,
              (radius - 1.5) * 2,
            );
            g.restore();
          }
        }

        g.beginPath();
        g.arc(px, py, radius, 0, Math.PI * 2);
        g.lineWidth = isActive ? 3 : 2;
        g.strokeStyle = ringColor;
        g.stroke();
      } else {
        const iconSize =
          m.category === 'fast_travel'
            ? isActive
              ? 28
              : 24
            : m.category === 'note' || m.category === 'peach'
              ? isActive
                ? 26
                : 22
              : m.category === 'skill_fruit'
                ? isActive
                  ? 22
                  : 18
                : isActive
                  ? 25
                  : 21;
        if (m.iconSrc) {
          const img = getCanvasImage(m.iconSrc);
          if (img) {
            g.save();
            if (m.unlocked && (m.category === 'fast_travel' || m.category === 'watchtower')) {
              g.shadowColor = 'rgba(56, 189, 248, 0.75)';
              g.shadowBlur = 6;
            }
            g.drawImage(img, px - iconSize / 2, py - iconSize / 2, iconSize, iconSize);
            g.restore();
          } else {
            g.beginPath();
            g.arc(px, py, 4.5, 0, Math.PI * 2);
            g.fillStyle = m.unlocked ? '#34d399' : '#60a5fa';
            g.fill();
          }
        }
      }

      // Labels when toggled on
      if (activeLayers.labels) {
        g.font =
          m.category === 'base' || m.category === 'player'
            ? '600 11px "Plus Jakarta Sans", sans-serif'
            : '500 10px "Plus Jakarta Sans", sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'top';
        const txt = m.title;
        const tw = g.measureText(txt).width;
        const ly = m.category === 'base' ? py + 28 : m.category === 'player' ? py + 4 : py + 14;
        g.fillStyle = 'rgba(10, 15, 29, 0.88)';
        g.fillRect(px - tw / 2 - 4, ly, tw + 8, 14);
        g.fillStyle = m.category === 'player' ? '#7dd3fc' : m.category === 'base' ? '#93c5fd' : '#f8fafc';
        g.fillText(txt, px, ly + 2);
      }
    }

    // 4. Draw live placement preview marker (locked or tracking cursor)
    const lockedPick = pickTargetRef.current;
    if (lockedPick) {
      const [sx, sz] = worldToSceneXZ(lockedPick.wx, lockedPick.wy, activeArea);
      const sy = active3D ? ctx.sampleHeightY(sx, sz) + 2.0 : 0.25;
      projVec.set(sx, sy, sz).project(camera);
      if (projVec.z >= -1 && projVec.z <= 1) {
        const px = (projVec.x * 0.5 + 0.5) * w;
        const py = (-projVec.y * 0.5 + 0.5) * h;
        drawPlacementMarker(
          g,
          px,
          py,
          lockedPick.gameX,
          lockedPick.gameY,
          'locked',
          lockedPick.label,
          baseSprite,
        );
      }
    }

    const cursorPick = cursorPickRef.current;
    if (isPickingRef.current && cursorPick) {
      const [sx, sz] = worldToSceneXZ(cursorPick.wx, cursorPick.wy, activeArea);
      const sy = active3D ? ctx.sampleHeightY(sx, sz) + 2.0 : 0.25;
      projVec.set(sx, sy, sz).project(camera);
      if (projVec.z >= -1 && projVec.z <= 1) {
        const px = (projVec.x * 0.5 + 0.5) * w;
        const py = (-projVec.y * 0.5 + 0.5) * h;
        drawPlacementMarker(
          g,
          px,
          py,
          cursorPick.gameX,
          cursorPick.gameY,
          'cursor',
          'Drop here',
          baseSprite,
        );
      }
    }

    g.restore();
  }, [getCanvasImage]);

  const draw2dOverlayRef = useRef(draw2dOverlay);
  draw2dOverlayRef.current = draw2dOverlay;
  request2dRedrawRef.current = () => {
    sceneCtxRef.current?.requestRender();
  };

  // Trigger redraw whenever markers/layers/hover/selection change
  useEffect(() => {
    sceneCtxRef.current?.requestRender();
  }, [markers, layers, hoveredMarker, selectedMarker, area, is3D]);

  // Helper to smoothly focus on a world coordinate
  const focusWorldPoint = useCallback((wx: number, wy: number, zoomDistance?: number) => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    const [sx, sz] = worldToSceneXZ(wx, wy, areaRef.current);
    if (is3DRef.current) {
      const sy = ctx.sampleHeightY(sx, sz);
      const d = zoomDistance ?? 85;
      ctx.transitionTo(new THREE.Vector3(sx, sy + d * 0.8, sz + d * 0.85), new THREE.Vector3(sx, sy, sz));
    } else {
      const h = zoomDistance ?? 95;
      ctx.transitionTo(new THREE.Vector3(sx, h, sz), new THREE.Vector3(sx, 0, sz));
    }
  }, []);

  // Initialize Three.js WebGL terrain and camera ONCE
  useEffect(() => {
    const container = mountRef.current;
    const overlayCanvas = canvas2dRef.current;
    if (!container) return;

    const initialW = container.clientWidth || 1000;
    const initialH = container.clientHeight || 680;
    const syncOverlaySize = (w: number, h: number) => {
      if (!overlayCanvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      overlayCanvas.width = Math.max(1, Math.floor(w * dpr));
      overlayCanvas.height = Math.max(1, Math.floor(h * dpr));
      overlayCanvas.style.width = `${w}px`;
      overlayCanvas.style.height = `${h}px`;
    };
    syncOverlaySize(initialW, initialH);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(initialW, initialH);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0c1728');
    scene.fog = new THREE.FogExp2('#0c1728', 0.00125);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(46, initialW / Math.max(1, initialH), 0.5, 2500);
    camera.position.set(0, 420, 0);

    const controls = new OrbitControls(camera, container);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 20;
    controls.maxDistance = 760;
    controls.target.set(0, 0, 0);
    controls.screenSpacePanning = true;
    controls.enableRotate = false;
    controls.maxPolarAngle = 0.0001;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };

    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 1.05);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffedd5, 1.65);
    sun.position.set(200, 260, 160);
    scene.add(sun);

    // Ocean water plane
    const waterGeo = new THREE.PlaneGeometry(WORLD_SPAN * 2.5, WORLD_SPAN * 2.5);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x0c2540,
      roughness: 0.14,
      metalness: 0.8,
    });
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.position.y = -0.5;
    waterMesh.visible = false;
    scene.add(waterMesh);

    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const projVec = new THREE.Vector3();

    let frameId = 0;
    let needsRender = true;
    const requestRender = () => {
      needsRender = true;
    };

    let transitionStart: {
      fromPos: THREE.Vector3;
      toPos: THREE.Vector3;
      fromTar: THREE.Vector3;
      toTar: THREE.Vector3;
      startTime: number;
      duration: number;
    } | null = null;

    const transitionTo = (toPos: THREE.Vector3, toTar: THREE.Vector3, duration = 600) => {
      transitionStart = {
        fromPos: camera.position.clone(),
        toPos: toPos.clone(),
        fromTar: controls.target.clone(),
        toTar: toTar.clone(),
        startTime: performance.now(),
        duration,
      };
      requestRender();
    };

    const ctx: SceneContext = {
      scene,
      camera,
      controls,
      renderer,
      terrainMesh: null,
      terrainHeights: null,
      waterMesh,
      sampleHeightY: (sx: number, sz: number) => {
        if (!ctx.terrainHeights || !is3DRef.current) return 0;
        const u = THREE.MathUtils.clamp(sx / WORLD_SPAN + 0.5, 0, 1);
        const v = THREE.MathUtils.clamp(sz / WORLD_SPAN + 0.5, 0, 1);
        const gx = Math.min(TERRAIN_SEGMENTS - 1, Math.floor(u * (TERRAIN_SEGMENTS - 1)));
        const gz = Math.min(TERRAIN_SEGMENTS - 1, Math.floor(v * (TERRAIN_SEGMENTS - 1)));
        return (ctx.terrainHeights[gz * TERRAIN_SEGMENTS + gx] || 0) * 1.6;
      },
      requestRender,
      transitionTo,
      setTerrainMode: (use3D: boolean) => {
        waterMesh.visible = use3D;
        controls.enableRotate = use3D;
        controls.maxPolarAngle = use3D ? Math.PI * 0.485 : 0.0001;
        controls.mouseButtons = {
          LEFT: use3D ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN,
          MIDDLE: THREE.MOUSE.DOLLY,
          RIGHT: THREE.MOUSE.ROTATE,
        };
        const mesh = ctx.terrainMesh;
        if (mesh && ctx.terrainHeights) {
          const geo = mesh.geometry;
          const pos = geo.attributes.position as THREE.BufferAttribute;
          const scale = use3D ? 1.6 : 0.0001;
          for (let i = 0; i < pos.count; i++) {
            pos.setY(i, ctx.terrainHeights[i] * scale);
          }
          pos.needsUpdate = true;
          geo.computeVertexNormals();
        }
        requestRender();
      },
    };
    sceneCtxRef.current = ctx;

    // Trigger redraw on orbit/pan/zoom
    controls.addEventListener('change', () => {
      needsRender = true;
    });

    const animate = (time: number) => {
      frameId = requestAnimationFrame(animate);

      if (transitionStart) {
        const elapsed = time - transitionStart.startTime;
        const t = Math.min(1, elapsed / transitionStart.duration);
        const ease = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
        camera.position.lerpVectors(transitionStart.fromPos, transitionStart.toPos, ease);
        controls.target.lerpVectors(transitionStart.fromTar, transitionStart.toTar, ease);
        controls.update();
        if (t >= 1) transitionStart = null;
        needsRender = true;
      } else {
        controls.update();
      }

      if (needsRender) {
        renderer.render(scene, camera);
        draw2dOverlayRef.current();
        needsRender = false;

        const polar = controls.getPolarAngle();
        setHudPitch(is3DRef.current ? (polar * 180) / Math.PI : 0);
        setCameraAzimuth(controls.getAzimuthalAngle());
        const dist = Math.max(1, camera.position.distanceTo(controls.target));
        setHudZoom(Math.max(0.5, Math.min(8.0, 420 / dist)));
      }
    };
    frameId = requestAnimationFrame(animate);

    // Hit-test helper using fresh refs
    const findHitMarker = (
      mouseX: number,
      mouseY: number,
      rect: DOMRect,
      radius: number,
    ): SelectedMarker | null => {
      const list = markersRef.current;
      // Search in reverse so top-drawn Player/Base pins win hits
      for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        const [sx, sz] = worldToSceneXZ(m.wx, m.wy, areaRef.current);
        const sy = is3DRef.current ? ctx.sampleHeightY(sx, sz) + 2.0 : 0.2;
        projVec.set(sx, sy, sz).project(camera);
        if (projVec.z < -1 || projVec.z > 1) continue;
        const px = (projVec.x * 0.5 + 0.5) * rect.width;
        const py = (-projVec.y * 0.5 + 0.5) * rect.height;
        const hitPy = m.category === 'player' ? py - 10 : py;
        const hitR = m.category === 'base' ? 24 : radius;
        if (Math.hypot(mouseX - px, mouseY - hitPy) <= hitR) {
          return m;
        }
      }
      return null;
    };

    let isDragging = false;
    let downPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
      isDragging = false;
      // Cancel any running transition when user interacts
      transitionStart = null;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 4) {
        isDragging = true;
      }

      const rect = container.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      // Update live cursor coordinates (raycast terrain mesh first in 3D for true elevation)
      pointer.x = (mouseX / Math.max(1, rect.width)) * 2 - 1;
      pointer.y = -(mouseY / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hitPoint = new THREE.Vector3();
      let gotHit = false;
      if (is3DRef.current && ctx.terrainMesh) {
        const hits = raycaster.intersectObject(ctx.terrainMesh, false);
        if (hits.length > 0) {
          hitPoint.copy(hits[0].point);
          gotHit = true;
        }
      }
      if (!gotHit) {
        gotHit = Boolean(raycaster.ray.intersectPlane(groundPlane, hitPoint));
      }
      if (gotHit) {
        const wCoord = sceneXZToWorld(hitPoint.x, hitPoint.z, areaRef.current);
        const gCoord = worldToGame(wCoord.wx, wCoord.wy);
        setHudCoords(gCoord);
        if (isPickingRef.current) {
          setCursorPickPreview({ wx: wCoord.wx, wy: wCoord.wy, gameX: gCoord.x, gameY: gCoord.y });
          requestRender();
        }
      }

      if (isPickingRef.current) {
        container.style.cursor = 'crosshair';
        setHoveredMarker(null);
        return;
      }

      const found = findHitMarker(mouseX, mouseY, rect, 16);
      if (found) {
        container.style.cursor = 'pointer';
        setHoveredMarker({ marker: found, px: mouseX, py: mouseY });
      } else {
        container.style.cursor = is3DRef.current ? 'grab' : 'default';
        setHoveredMarker(null);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (isDragging) return;
      const rect = container.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      // Click anywhere on map to place/move base!
      if (isPickingRef.current) {
        pointer.x = (mouseX / Math.max(1, rect.width)) * 2 - 1;
        pointer.y = -(mouseY / Math.max(1, rect.height)) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hitPoint = new THREE.Vector3();
        let gotHit = false;
        if (is3DRef.current && ctx.terrainMesh) {
          const hits = raycaster.intersectObject(ctx.terrainMesh, false);
          if (hits.length > 0) {
            hitPoint.copy(hits[0].point);
            gotHit = true;
          }
        }
        if (!gotHit) {
          gotHit = Boolean(raycaster.ray.intersectPlane(groundPlane, hitPoint));
        }
        if (gotHit) {
          const wCoord = sceneXZToWorld(hitPoint.x, hitPoint.z, areaRef.current);
          const gCoord = worldToGame(wCoord.wx, wCoord.wy);
          const elevCm = Math.round(ctx.sampleHeightY(hitPoint.x, hitPoint.z) * 180 + 2000);
          setPickTarget({
            wx: wCoord.wx,
            wy: wCoord.wy,
            wz: elevCm,
            gameX: gCoord.x,
            gameY: gCoord.y,
            yawDeg: 0,
            label: bpPanelTabRef.current === 'move' ? 'Move destination' : 'New base location',
          });
          requestRender();
        }
        return;
      }

      const clicked = findHitMarker(mouseX, mouseY, rect, 18);
      if (clicked && clicked.category === 'base') {
        const baseId = clicked.id.replace(/^base-/, '');
        setSelectedBaseId(baseId);
        setBpPanelTab('actions');
        setBpPanelOpen(true);
        setSelectedMarker(null);
        return;
      }
      setSelectedMarker(clicked);
    };

    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerup', onPointerUp);

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 600;
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      syncOverlaySize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      envTex.dispose();
      waterGeo.dispose();
      waterMat.dispose();
      if (ctx.terrainMesh) {
        ctx.terrainMesh.geometry.dispose();
        (ctx.terrainMesh.material as THREE.Material).dispose();
      }
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneCtxRef.current = null;
    };
  }, []);

  // Load terrain textures for active map area
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    let cancelled = false;
    setLoadingTerrain(true);

    const cfg = MAP_AREAS[area];
    const gridCount = 1 << cfg.zoom;
    const tilePx = 256;
    const totalPx = gridCount * tilePx;

    (async () => {
      const colorCanvas = document.createElement('canvas');
      colorCanvas.width = totalPx;
      colorCanvas.height = totalPx;
      const cCtx = colorCanvas.getContext('2d')!;
      cCtx.fillStyle = '#0e2238';
      cCtx.fillRect(0, 0, totalPx, totalPx);

      const demCanvas = document.createElement('canvas');
      demCanvas.width = totalPx;
      demCanvas.height = totalPx;
      const dCtx = demCanvas.getContext('2d', { willReadFrequently: true })!;
      dCtx.fillStyle = '#61a800';
      dCtx.fillRect(0, 0, totalPx, totalPx);

      const jobs: Promise<void>[] = [];
      for (let x = 0; x < gridCount; x++) {
        for (let y = 0; y < gridCount; y++) {
          jobs.push(
            (async () => {
              const [satImg, demImg] = await Promise.all([
                loadImage(`/assets/maps/${cfg.tileDir}/${cfg.zoom}/${x}/${y}.webp`),
                loadImage(`/assets/maps/dem/${cfg.tileDir}/${cfg.zoom}/${x}/${y}.png`),
              ]);
              if (satImg) cCtx.drawImage(satImg, x * tilePx, y * tilePx, tilePx, tilePx);
              if (demImg) dCtx.drawImage(demImg, x * tilePx, y * tilePx, tilePx, tilePx);
            })(),
          );
        }
      }
      await Promise.all(jobs);
      if (cancelled || !sceneCtxRef.current) return;

      const demPixels = dCtx.getImageData(0, 0, totalPx, totalPx).data;

      if (ctx.terrainMesh) {
        ctx.scene.remove(ctx.terrainMesh);
        ctx.terrainMesh.geometry.dispose();
        const oldMat = ctx.terrainMesh.material as THREE.MeshStandardMaterial;
        oldMat.map?.dispose();
        oldMat.dispose();
        ctx.terrainMesh = null;
      }

      const geo = new THREE.PlaneGeometry(WORLD_SPAN, WORLD_SPAN, TERRAIN_SEGMENTS, TERRAIN_SEGMENTS);
      geo.rotateX(-Math.PI / 2);

      const posAttr = geo.attributes.position as THREE.BufferAttribute;
      const heights = new Float32Array(posAttr.count);
      const areaWidthMeters = (cfg.max.y - cfg.min.y) / 100;
      const metersToScene = WORLD_SPAN / areaWidthMeters;

      for (let i = 0; i < posAttr.count; i++) {
        const u = THREE.MathUtils.clamp(posAttr.getX(i) / WORLD_SPAN + 0.5, 0, 1);
        const v = THREE.MathUtils.clamp(posAttr.getZ(i) / WORLD_SPAN + 0.5, 0, 1);
        const px = Math.min(totalPx - 1, Math.floor(u * (totalPx - 1)));
        const py = Math.min(totalPx - 1, Math.floor(v * (totalPx - 1)));
        const o = (py * totalPx + px) * 4;
        const elevM = decodeDemElevationMeters(demPixels[o], demPixels[o + 1]);
        heights[i] = Math.max(-1.8, elevM * metersToScene * 2.2);
      }

      const initialScale = is3DRef.current ? 1.6 : 0.0001;
      for (let i = 0; i < posAttr.count; i++) {
        posAttr.setY(i, heights[i] * initialScale);
      }
      posAttr.needsUpdate = true;
      geo.computeVertexNormals();

      const mapTex = new THREE.CanvasTexture(colorCanvas);
      mapTex.colorSpace = THREE.SRGBColorSpace;
      mapTex.anisotropy = 8;
      mapTex.needsUpdate = true;

      const mat = new THREE.MeshStandardMaterial({
        map: mapTex,
        roughness: 0.9,
        metalness: 0.02,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      ctx.terrainMesh = mesh;
      ctx.terrainHeights = heights;
      ctx.scene.add(mesh);

      setLoadingTerrain(false);
      ctx.requestRender();
    })();

    return () => {
      cancelled = true;
    };
  }, [area]);

  // Focus base passed from Guild view
  useEffect(() => {
    if (!focusBaseCoord) return;
    focusWorldPoint(focusBaseCoord.wx, focusBaseCoord.wy, 90);
    onClearFocus?.();
  }, [focusBaseCoord, focusWorldPoint, onClearFocus]);

  // Mode switch
  const toggle2D3D = () => {
    const nextIs3D = !is3D;
    setIs3D(nextIs3D);
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    ctx.setTerrainMode(nextIs3D);
    if (nextIs3D) {
      ctx.transitionTo(
        new THREE.Vector3(ctx.controls.target.x, 220, ctx.controls.target.z + 250),
        new THREE.Vector3(ctx.controls.target.x, 0, ctx.controls.target.z),
      );
    } else {
      ctx.transitionTo(
        new THREE.Vector3(ctx.controls.target.x, 420, ctx.controls.target.z),
        new THREE.Vector3(ctx.controls.target.x, 0, ctx.controls.target.z),
      );
    }
  };

  const handleResetCompass = () => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    if (is3D) {
      ctx.transitionTo(
        new THREE.Vector3(ctx.controls.target.x, 220, ctx.controls.target.z + 250),
        new THREE.Vector3(ctx.controls.target.x, 0, ctx.controls.target.z),
      );
    } else {
      ctx.transitionTo(
        new THREE.Vector3(ctx.controls.target.x, 420, ctx.controls.target.z),
        new THREE.Vector3(ctx.controls.target.x, 0, ctx.controls.target.z),
      );
    }
  };

  const handleFitCenter = () => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    if (is3D) {
      ctx.transitionTo(new THREE.Vector3(0, 225, 255), new THREE.Vector3(0, 0, 0));
    } else {
      ctx.transitionTo(new THREE.Vector3(0, 420, 0), new THREE.Vector3(0, 0, 0));
    }
  };

  const handleZoom = (direction: 'in' | 'out') => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    const factor = direction === 'in' ? 0.72 : 1.38;
    const dir = new THREE.Vector3().subVectors(ctx.camera.position, ctx.controls.target);
    dir.multiplyScalar(factor);
    const len = dir.length();
    if (len >= ctx.controls.minDistance && len <= ctx.controls.maxDistance) {
      ctx.camera.position.copy(ctx.controls.target).add(dir);
      ctx.controls.update();
      ctx.requestRender();
    }
  };

  const handleShowAll = () => {
    setLayers({
      origin: true,
      players: true,
      bases: true,
      labels: true,
      fastTravel: true,
      watchtowers: true,
      towerBosses: true,
      dungeons: true,
      ancientRuins: true,
      relics: true,
      journals: true,
      skillFruits: true,
      peaches: true,
      alphaPals: true,
      bosses: true,
      predatorPals: true,
      bountyTargets: true,
      camps: true,
    });
    setHideUnlockedFt(false);
    setHideUnlockedWatch(false);
    setHideCollectedRelics(false);
    if (world) {
      setLoadedPlayerIds(world.players.map((p) => p.id));
      setLoadedGuildIds(world.guilds.map((g) => g.id));
    }
  };

  const handleHideAll = () => {
    setLayers({
      origin: false,
      players: false,
      bases: false,
      labels: false,
      fastTravel: false,
      watchtowers: false,
      towerBosses: false,
      dungeons: false,
      ancientRuins: false,
      relics: false,
      journals: false,
      skillFruits: false,
      peaches: false,
      alphaPals: false,
      bosses: false,
      predatorPals: false,
      bountyTargets: false,
      camps: false,
    });
  };

  const toggleSection = (section: string) => {
    setCollapsedSections((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  // Load player selection handler
  const handleSelectPlayerDropdown = (playerId: string) => {
    if (!playerId) {
      setLoadedPlayerIds([]);
      return;
    }
    if (playerId === '__ALL__') {
      setLoadedPlayerIds(allPlayers.map((p) => p.id));
      setLayers((p) => ({ ...p, players: true }));
      const first = allPlayers[0];
      if (first) focusWorldPoint(first.wx, first.wy, 100);
      return;
    }
    setLoadedPlayerIds([playerId]);
    setLayers((p) => ({ ...p, players: true }));
    const target = allPlayers.find((p) => p.id === playerId);
    if (target) {
      focusWorldPoint(target.wx, target.wy, 95);
    }
  };

  // Load guild/bases selection handler
  const handleSelectGuildDropdown = (guildId: string) => {
    if (!guildId) {
      setLoadedGuildIds([]);
      return;
    }
    if (guildId === '__ALL__') {
      setLoadedGuildIds((world?.guilds ?? []).map((g) => g.id));
      setLayers((p) => ({ ...p, bases: true }));
      const first = allBases[0];
      if (first) focusWorldPoint(first.wx, first.wy, 110);
      return;
    }
    setLoadedGuildIds([guildId]);
    setLayers((p) => ({ ...p, bases: true }));
    const firstBase = allBases.find((b) => b.guildId === guildId);
    if (firstBase) {
      focusWorldPoint(firstBase.wx, firstBase.wy, 95);
    }
  };

  const loadedPlayerEntries = useMemo(
    () => allPlayers.filter((p) => loadedPlayerIds.includes(p.id)),
    [allPlayers, loadedPlayerIds],
  );

  const selectedPlayerValue =
    loadedPlayerIds.length === 0
      ? ''
      : loadedPlayerIds.length === allPlayers.length && allPlayers.length > 1
        ? '__ALL__'
        : loadedPlayerIds[0];

  const selectedGuildValue =
    loadedGuildIds.length === 0
      ? ''
      : loadedGuildIds.length === (world?.guilds.length ?? 0) && (world?.guilds.length ?? 0) > 1
        ? '__ALL__'
        : loadedGuildIds[0];

  return (
    <div className="relative h-[calc(100vh-2.75rem)] w-full select-none overflow-hidden bg-[#0a0f1d]">
      {/* Three.js WebGL Mount Container */}
      <div ref={mountRef} className="h-full w-full" />

      {/* Synchronized High-DPI 2D Canvas Overlay */}
      <canvas ref={canvas2dRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      {/* Loading Overlay */}
      {loadingTerrain && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#0a0f1d]/80">
          <div className="rounded-lg border border-blue-500/30 bg-[#111827] px-5 py-3 text-center shadow-xl">
            <div className="text-xs font-semibold text-blue-300">Loading Map Terrain…</div>
            <div className="mt-1 font-mono text-[10px] text-slate-400">
              {area === 'MainMap' ? 'Palpagos Islands' : 'World Tree'} · Satellite tiles + DEM
            </div>
          </div>
        </div>
      )}

      {/* 1. Top-Center Map Switcher Pill */}
      <div className="pointer-events-auto absolute top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-[#1e2638] bg-[#0c121e]/92 p-1 shadow-2xl backdrop-blur-md">
        <button
          type="button"
          onClick={() => setArea('MainMap')}
          className={`rounded-md px-3.5 py-1 text-xs font-semibold transition-all ${
            area === 'MainMap'
              ? 'bg-[#582ea8] text-white shadow-md'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          Palpagos Islands
        </button>
        <button
          type="button"
          onClick={() => setArea('Tree')}
          className={`rounded-md px-3.5 py-1 text-xs font-semibold transition-all ${
            area === 'Tree'
              ? 'bg-[#582ea8] text-white shadow-md'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          The World Tree
        </button>
      </div>

      {/* 2. Floating Quick-Toggle Strip (Top-Left, shifts right smoothly when Base Blueprint panel is open) */}
      <div
        className="pointer-events-auto absolute top-3 z-20 flex flex-col gap-1.5 transition-all duration-200"
        style={{ left: bpPanelOpen ? '360px' : '12px' }}
      >
        <button
          type="button"
          title="Base Blueprints (Copy / Export / Import / Move)"
          aria-pressed={bpPanelOpen}
          onClick={() => {
            setBpPanelOpen((prev) => !prev);
            if (bpPanelOpen) setIsPickingOnMap(false);
          }}
          className={`flex h-8 w-8 items-center justify-center rounded-md border shadow-lg backdrop-blur-md transition-colors ${
            bpPanelOpen
              ? 'border-sky-400/70 bg-[#0c253d] ring-1 ring-sky-400/30'
              : 'border-[#1e2738] bg-[#0c121e]/90 hover:border-sky-500/50'
          }`}
        >
          <img src={MAP_ICONS.base} alt="Base Blueprints" className="h-5 w-5 object-contain" />
        </button>

        <button
          type="button"
          title="Toggle Journals / Notes"
          aria-pressed={layers.journals}
          onClick={() => setLayers((p) => ({ ...p, journals: !p.journals }))}
          className={`flex h-8 w-8 items-center justify-center rounded-md border shadow-lg backdrop-blur-md transition-colors ${
            layers.journals
              ? 'border-emerald-500/60 bg-[#0f2420]'
              : 'border-[#1e2738] bg-[#0c121e]/90 hover:border-emerald-500/40'
          }`}
        >
          <img src={MAP_ICONS.journal} alt="Journals" className="h-5 w-5 object-contain" />
        </button>

        <button
          type="button"
          title="Toggle Relics / Lifmunk Effigies"
          aria-pressed={layers.relics}
          onClick={() => setLayers((p) => ({ ...p, relics: !p.relics }))}
          className={`flex h-8 w-8 items-center justify-center rounded-md border shadow-lg backdrop-blur-md transition-colors ${
            layers.relics
              ? 'border-emerald-500/60 bg-[#0f2420]'
              : 'border-[#1e2738] bg-[#0c121e]/90 hover:border-emerald-500/40'
          }`}
        >
          <img src={MAP_ICONS.relic} alt="Relics" className="h-5 w-5 object-contain" />
        </button>

        {world && (
          <>
            <button
              type="button"
              title={hideUnlockedFt ? 'Show unlocked Fast Travel' : 'Hide unlocked Fast Travel'}
              aria-pressed={hideUnlockedFt}
              onClick={() => {
                setHideUnlockedFt((prev) => {
                  const next = !prev;
                  if (next) {
                    setLayers((p) => (p.fastTravel ? p : { ...p, fastTravel: true }));
                  }
                  return next;
                });
              }}
              className={`relative flex h-8 w-8 items-center justify-center rounded-md border shadow-lg backdrop-blur-md transition-colors ${
                hideUnlockedFt
                  ? 'border-sky-400/70 bg-[#0c253d] text-sky-300 ring-1 ring-sky-400/30'
                  : 'border-[#1e2738] bg-[#0c121e]/90 text-slate-300 hover:text-white'
              }`}
            >
              <img
                src="/assets/items/t_icon_compass_ftunlockmap.webp"
                alt=""
                className={`h-4.5 w-4.5 object-contain ${hideUnlockedFt ? 'opacity-65' : 'opacity-90'}`}
              />
              {hideUnlockedFt && (
                <EyeOff className="absolute right-0.5 bottom-0.5 h-2.5 w-2.5 rounded-full bg-[#0c121e] text-sky-300" />
              )}
            </button>

            <button
              type="button"
              title={hideUnlockedWatch ? 'Show unlocked Watchtowers' : 'Hide unlocked Watchtowers'}
              aria-pressed={hideUnlockedWatch}
              onClick={() => {
                setHideUnlockedWatch((prev) => {
                  const next = !prev;
                  if (next) {
                    setLayers((p) => (p.watchtowers ? p : { ...p, watchtowers: true }));
                  }
                  return next;
                });
              }}
              className={`relative flex h-8 w-8 items-center justify-center rounded-md border shadow-lg backdrop-blur-md transition-colors ${
                hideUnlockedWatch
                  ? 'border-sky-400/70 bg-[#0c253d] text-sky-300 ring-1 ring-sky-400/30'
                  : 'border-[#1e2738] bg-[#0c121e]/90 text-slate-300 hover:text-white'
              }`}
            >
              <img
                src="/assets/items/t_icon_compass_fttower.webp"
                alt=""
                className={`h-4.5 w-4.5 object-contain ${hideUnlockedWatch ? 'opacity-65' : 'opacity-90'}`}
              />
              {hideUnlockedWatch && (
                <EyeOff className="absolute right-0.5 bottom-0.5 h-2.5 w-2.5 rounded-full bg-[#0c121e] text-sky-300" />
              )}
            </button>

            <button
              type="button"
              title={hideCollectedRelics ? 'Show collected Relics' : 'Hide collected Relics'}
              aria-pressed={hideCollectedRelics}
              onClick={() => {
                setHideCollectedRelics((prev) => {
                  const next = !prev;
                  if (next) {
                    setLayers((p) => (p.relics ? p : { ...p, relics: true }));
                  }
                  return next;
                });
              }}
              className={`relative flex h-8 w-8 items-center justify-center rounded-md border shadow-lg backdrop-blur-md transition-colors ${
                hideCollectedRelics
                  ? 'border-emerald-400/70 bg-[#0f2420] text-emerald-300 ring-1 ring-emerald-400/30'
                  : 'border-[#1e2738] bg-[#0c121e]/90 text-slate-300 hover:text-white'
              }`}
            >
              <img
                src="/assets/items/t_icon_compass_relic.webp"
                alt=""
                className={`h-4.5 w-4.5 object-contain ${hideCollectedRelics ? 'opacity-65' : 'opacity-90'}`}
              />
              {hideCollectedRelics && (
                <EyeOff className="absolute right-0.5 bottom-0.5 h-2.5 w-2.5 rounded-full bg-[#0c121e] text-emerald-300" />
              )}
            </button>
          </>
        )}
      </div>

      {/* 3. Top-Right "Map Options" Panel */}
      {optionsOpen && (
        <aside
          aria-label="Map Options"
          className="pointer-events-auto absolute top-3 right-14 z-20 flex max-h-[calc(100%-5.75rem)] w-72 flex-col rounded-lg border border-[#1e2738] bg-[#0c101a]/95 text-slate-200 shadow-2xl backdrop-blur-md"
        >
          {/* Header */}
          <div className="border-b border-[#1a2336] p-3 pb-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold tracking-wide text-sky-400">Map Options</h2>
              <div className="flex items-center gap-1">
                {world && (
                  <button
                    type="button"
                    onClick={() => setMapUnlockedView((v) => !v)}
                    title="Preview full unlocked map flags"
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider transition-colors ${
                      mapUnlockedView
                        ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                        : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    {mapUnlockedView ? (
                      <Unlock className="h-3 w-3" />
                    ) : (
                      <Lock className="h-3 w-3" />
                    )}
                    <span>{mapUnlockedView ? 'Unlocked' : 'Unlock'}</span>
                  </button>
                )}
                <button
                  type="button"
                  title="Close Map Options"
                  aria-label="Close Map Options"
                  onClick={() => setOptionsOpen(false)}
                  className="rounded p-1 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="mt-2 flex items-center justify-between text-xs text-slate-300">
              <button
                type="button"
                onClick={handleShowAll}
                className="flex items-center gap-1.5 hover:text-white"
              >
                <Eye className="h-3.5 w-3.5 text-sky-400" />
                <span>Show all</span>
              </button>
              <button
                type="button"
                onClick={handleHideAll}
                className="flex items-center gap-1.5 hover:text-white"
              >
                <EyeOff className="h-3.5 w-3.5 text-slate-400" />
                <span>Hide all</span>
              </button>
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 space-y-3 overflow-y-auto p-3 text-xs">
            {/* General */}
            <div>
              <div className="flex items-center justify-between font-semibold text-slate-200">
                <span>General</span>
                <button
                  type="button"
                  onClick={() => toggleSection('general')}
                  className="rounded p-0.5 text-slate-400 hover:text-white"
                >
                  {collapsedSections.general ? (
                    <Plus className="h-3.5 w-3.5" />
                  ) : (
                    <Minus className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              {!collapsedSections.general && (
                <div className="mt-1.5 grid grid-cols-2 gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, origin: !p.origin }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.origin ? 'text-white' : 'text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <img src={MAP_ICONS.origin} alt="" className="h-4 w-4 shrink-0 object-contain" />
                    <span className="truncate">Origin</span>
                  </button>

                  {world && (
                    <button
                      type="button"
                      onClick={() => setLayers((p) => ({ ...p, players: !p.players }))}
                      className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                        layers.players ? 'text-white' : 'text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      <img src={MAP_ICONS.player} alt="" className="h-4 w-4 shrink-0 object-contain" />
                      <span className="truncate">Players</span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {visiblePlayers.length}/{allPlayers.length}
                      </span>
                    </button>
                  )}

                  {world && (
                    <button
                      type="button"
                      onClick={() => setLayers((p) => ({ ...p, bases: !p.bases }))}
                      className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                        layers.bases ? 'text-white' : 'text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      <img src={MAP_ICONS.base} alt="" className="h-4 w-4 shrink-0 object-contain" />
                      <span className="truncate">Bases</span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {visibleBases.length}/{allBases.length}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, labels: !p.labels }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.labels ? 'text-white' : 'text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <img src={MAP_ICONS.labels} alt="" className="h-4 w-4 shrink-0 object-contain" />
                    <span className="truncate">Labels</span>
                  </button>
                </div>
              )}
            </div>

            <div className="h-px bg-[#1a2336]" />

            {/* Locations */}
            <div>
              <div className="flex items-center justify-between font-semibold text-slate-200">
                <span>Locations</span>
                <button
                  type="button"
                  onClick={() => toggleSection('locations')}
                  className="rounded p-0.5 text-slate-400 hover:text-white"
                >
                  {collapsedSections.locations ? (
                    <Plus className="h-3.5 w-3.5" />
                  ) : (
                    <Minus className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              {!collapsedSections.locations && (
                <div className="mt-1.5 grid grid-cols-2 gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, fastTravel: !p.fastTravel }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.fastTravel ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img
                      src="/assets/items/t_icon_compass_ftunlockmap.webp"
                      alt=""
                      className="h-4 w-4 shrink-0 object-contain"
                    />
                    <span className="truncate">Fast Travel</span>
                    <span className="font-mono text-[10px] text-slate-400">
                      {world ? `${counts.fastTravelUnlocked}/${counts.fastTravel}` : counts.fastTravel}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, watchtowers: !p.watchtowers }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.watchtowers ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img
                      src="/assets/items/t_icon_compass_fttower.webp"
                      alt=""
                      className="h-4 w-4 shrink-0 object-contain"
                    />
                    <span className="truncate">Watchtower</span>
                    <span className="font-mono text-[10px] text-slate-400">
                      {world ? `${counts.watchtowersUnlocked}/${counts.watchtowers}` : counts.watchtowers}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, towerBosses: !p.towerBosses }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.towerBosses ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img
                      src="/assets/items/t_icon_compass_tower.webp"
                      alt=""
                      className="h-4 w-4 shrink-0 object-contain"
                    />
                    <span className="truncate">Tower Bosses</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, dungeons: !p.dungeons }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.dungeons ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img
                      src="/assets/items/t_icon_compass_dungeon.webp"
                      alt=""
                      className="h-4 w-4 shrink-0 object-contain"
                    />
                    <span className="truncate">Dungeons</span>
                    <span className="font-mono text-[10px] text-slate-400">{counts.dungeons}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, ancientRuins: !p.ancientRuins }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.ancientRuins ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <AncientRuinsChevronIcon className="h-4 w-4" />
                    <span className="truncate">Ancient Ruins</span>
                    <span className="font-mono text-[10px] text-slate-400">{counts.ruins}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="h-px bg-[#1a2336]" />

            {/* Collectibles */}
            <div>
              <div className="flex items-center justify-between font-semibold text-slate-200">
                <span>Collectibles</span>
                <button
                  type="button"
                  onClick={() => toggleSection('collectibles')}
                  className="rounded p-0.5 text-slate-400 hover:text-white"
                >
                  {collapsedSections.collectibles ? (
                    <Plus className="h-3.5 w-3.5" />
                  ) : (
                    <Minus className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              {!collapsedSections.collectibles && (
                <div className="mt-1.5 grid grid-cols-2 gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, relics: !p.relics }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.relics ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img
                      src="/assets/items/t_icon_compass_relic.webp"
                      alt=""
                      className="h-4 w-4 shrink-0 object-contain"
                    />
                    <span className="truncate">Relics</span>
                    <span className="font-mono text-[10px] text-slate-400">
                      {world ? `${counts.relicsCollected}/${counts.relics}` : counts.relics}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, journals: !p.journals }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.journals ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img src={MAP_ICONS.journal} alt="" className="h-4 w-4 shrink-0 object-contain" />
                    <span className="truncate">Journals</span>
                    <span className="font-mono text-[10px] text-slate-400">{counts.journals}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, skillFruits: !p.skillFruits }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.skillFruits ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img
                      src={MAP_ICONS.skillFruit}
                      alt=""
                      className="h-4 w-4 shrink-0 object-contain"
                    />
                    <span className="truncate">Skill Fruits</span>
                    <span className="font-mono text-[10px] text-slate-400">{counts.skillFruits}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, peaches: !p.peaches }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.peaches ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img
                      src={MAP_ICONS.peach}
                      alt=""
                      className="h-4 w-4 shrink-0 object-contain"
                    />
                    <span className="truncate">Kinship Peaches</span>
                    <span className="font-mono text-[10px] text-slate-400">{counts.peaches}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="h-px bg-[#1a2336]" />

            {/* Points of Interest */}
            <div>
              <div className="flex items-center justify-between font-semibold text-slate-200">
                <span>Points of Interest</span>
                <button
                  type="button"
                  onClick={() => toggleSection('poi')}
                  className="rounded p-0.5 text-slate-400 hover:text-white"
                >
                  {collapsedSections.poi ? (
                    <Plus className="h-3.5 w-3.5" />
                  ) : (
                    <Minus className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              {!collapsedSections.poi && (
                <div className="mt-1.5 grid grid-cols-2 gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, alphaPals: !p.alphaPals }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.alphaPals ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img src={MAP_ICONS.alphaPal} alt="" className="h-4 w-4 shrink-0 rounded-full object-cover" />
                    <span className="truncate">Alpha Pals</span>
                    <span className="font-mono text-[10px] text-slate-400">{counts.alphaPals}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, bosses: !p.bosses }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.bosses ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img src={MAP_ICONS.boss} alt="" className="h-4 w-4 shrink-0 object-contain" />
                    <span className="truncate">Bosses</span>
                    <span className="font-mono text-[10px] text-slate-400">{counts.bosses}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, predatorPals: !p.predatorPals }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.predatorPals ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img
                      src={MAP_ICONS.predator}
                      alt=""
                      className="h-4 w-4 shrink-0 object-contain brightness-0 invert drop-shadow-[0_0_2px_rgba(56,189,248,0.9)]"
                    />
                    <span className="truncate">Predator Pals</span>
                    <span className="font-mono text-[10px] text-slate-400">{counts.predatorPals}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, bountyTargets: !p.bountyTargets }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.bountyTargets ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img
                      src={MAP_ICONS.bounty}
                      alt=""
                      className="h-4 w-4 shrink-0 object-contain"
                    />
                    <span className="truncate">Bounty Targets</span>
                    <span className="font-mono text-[10px] text-slate-400">{counts.bountyTargets}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLayers((p) => ({ ...p, camps: !p.camps }))}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors ${
                      layers.camps ? 'text-white' : 'text-slate-500'
                    }`}
                  >
                    <img src={MAP_ICONS.camp} alt="" className="h-4 w-4 shrink-0 object-contain" />
                    <span className="truncate">Camps</span>
                    <span className="font-mono text-[10px] text-slate-400">{counts.camps}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Save File Controls: Hide unlocked/collected, Load Player, Load Guild/Bases, Loaded Players */}
            {world && (
              <>
                <div className="grid grid-cols-2 gap-1.5 rounded-md border border-[#1e2738] bg-[#101624] p-1.5 text-[11px]">
                  <button
                    type="button"
                    aria-pressed={hideUnlockedFt && hideUnlockedWatch}
                    onClick={() => {
                      const next = !(hideUnlockedFt && hideUnlockedWatch);
                      setHideUnlockedFt(next);
                      setHideUnlockedWatch(next);
                      if (next) {
                        setLayers((p) => ({ ...p, fastTravel: true, watchtowers: true }));
                      }
                    }}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 transition-colors ${
                      hideUnlockedFt && hideUnlockedWatch
                        ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/30'
                        : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <img
                      src="/assets/items/t_icon_compass_ftunlockmap.webp"
                      alt=""
                      className="h-3.5 w-3.5 shrink-0 object-contain"
                    />
                    <span className="truncate">Hide unlocked</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={hideCollectedRelics}
                    onClick={() => {
                      setHideCollectedRelics((prev) => {
                        const next = !prev;
                        if (next) {
                          setLayers((p) => (p.relics ? p : { ...p, relics: true }));
                        }
                        return next;
                      });
                    }}
                    className={`flex items-center gap-1.5 rounded px-1.5 py-1 transition-colors ${
                      hideCollectedRelics
                        ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/30'
                        : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <img
                      src="/assets/items/t_icon_compass_relic.webp"
                      alt=""
                      className="h-3.5 w-3.5 shrink-0 object-contain"
                    />
                    <span className="truncate">Hide collected</span>
                  </button>
                </div>

                {/* Load Player Dropdown */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-200">
                    <Users className="h-3.5 w-3.5 text-slate-400" />
                    <span>Load Player</span>
                  </div>
                  <div className="relative">
                    <select
                      aria-label="Load Player"
                      value={selectedPlayerValue}
                      onChange={(e) => handleSelectPlayerDropdown(e.target.value)}
                      className="w-full appearance-none rounded-md border border-[#582ea8]/70 bg-[#111726] py-1.5 pr-7 pl-2.5 text-xs text-white focus:border-purple-400 focus:outline-none"
                    >
                      <option value="">Select a player…</option>
                      {allPlayers.length > 1 && (
                        <option value="__ALL__">All players ({allPlayers.length})</option>
                      )}
                      {allPlayers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.palCount} pals)
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute top-1/2 right-2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  </div>
                </div>

                {/* Load Guild / Bases Dropdown */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-200">
                    <Building2 className="h-3.5 w-3.5 text-slate-400" />
                    <span>Load Guild/Bases</span>
                  </div>
                  <div className="relative">
                    <select
                      aria-label="Load Guild or Bases"
                      value={selectedGuildValue}
                      onChange={(e) => handleSelectGuildDropdown(e.target.value)}
                      className="w-full appearance-none rounded-md border border-[#2a364d] bg-[#111726] py-1.5 pr-7 pl-2.5 text-xs text-white focus:border-sky-400 focus:outline-none"
                    >
                      <option value="">Select a guild…</option>
                      {world.guilds.length > 1 && (
                        <option value="__ALL__">All guilds ({allBases.length} bases)</option>
                      )}
                      {world.guilds.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name} ({g.bases.length} {g.bases.length === 1 ? 'base' : 'bases'})
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute top-1/2 right-2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  </div>
                  <p className="text-[10px] text-slate-500">
                    Select a guild to load its bases on the map
                  </p>
                </div>

                {/* Quick Focus Bases List */}
                {mapBaseInfos.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="flex items-center justify-between font-semibold text-slate-200">
                      <span className="flex items-center gap-1.5">
                        <Crosshair className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Quick Focus Bases</span>
                        <span className="font-mono text-[10px] font-normal text-slate-400">
                          ({mapBaseInfos.length})
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleSection('quickBases')}
                        className="rounded p-0.5 text-slate-400 hover:text-white"
                      >
                        {collapsedSections.quickBases ? (
                          <Plus className="h-3.5 w-3.5" />
                        ) : (
                          <Minus className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                    {!collapsedSections.quickBases && (
                      <div className="space-y-1.5">
                        {mapBaseInfos.map((b) => {
                          const isSelected = activeBaseInfo?.baseId === b.baseId && bpPanelOpen;
                          return (
                            <button
                              key={b.baseId}
                              type="button"
                              onClick={() => {
                                setLayers((prev) => ({ ...prev, bases: true }));
                                setLoadedGuildIds((prev) =>
                                  prev.includes(b.guildId) ? prev : [...prev, b.guildId],
                                );
                                setSelectedBaseId(b.baseId);
                                setBpPanelTab('actions');
                                setBpPanelOpen(true);
                                focusWorldPoint(b.wx, b.wy, 85);
                              }}
                              className={`w-full rounded-md border px-2.5 py-2 text-left transition-colors ${
                                isSelected
                                  ? 'border-emerald-400/70 bg-emerald-500/12'
                                  : 'border-[#1e2738] bg-[#161c2c] hover:border-emerald-400/50 hover:bg-[#1a2235]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-xs font-bold text-white">
                                  {b.name}
                                </span>
                                <span className="shrink-0 font-mono text-[10px] text-emerald-300">
                                  Focus
                                </span>
                              </div>
                              <div className="mt-0.5 truncate font-mono text-[10px] text-slate-300 tabular-nums">
                                {b.guildName} · Lv.{b.level} · {b.storageCount}{' '}
                                {b.storageCount === 1 ? 'chest' : 'chests'}
                              </div>
                              <div className="mt-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                                Location: {b.gameX}, {b.gameY}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Loaded Players List */}
                {loadedPlayerEntries.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="flex items-center justify-between font-semibold text-slate-200">
                      <span>Loaded Players</span>
                      <button
                        type="button"
                        onClick={() => toggleSection('loadedPlayers')}
                        className="rounded p-0.5 text-slate-400 hover:text-white"
                      >
                        {collapsedSections.loadedPlayers ? (
                          <Plus className="h-3.5 w-3.5" />
                        ) : (
                          <Minus className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                    {!collapsedSections.loadedPlayers && (
                      <div className="space-y-1.5">
                        {loadedPlayerEntries.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => focusWorldPoint(p.wx, p.wy, 85)}
                            className="w-full rounded-md border border-[#1e2738] bg-[#161c2c] px-2.5 py-2 text-left transition-colors hover:border-sky-500/50 hover:bg-[#1a2235]"
                          >
                            <div className="text-xs font-bold text-white">{p.name}</div>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-300 tabular-nums">
                              Level: {p.level} | HP: {p.hp}
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                              Location: {p.gameX}, {p.gameY}
                              {p.isApproxLocation ? ' (near base)' : ''}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Bottom Guide Box (only when no loaded players cluttering) */}
          {!world && (
            <div className="border-t border-[#1a2336] p-3 pt-2.5 text-[11px] leading-relaxed text-slate-400">
              <p>Click on the map to see detailed coordinates.</p>
              <p className="mt-0.5">Turn on 3D with the 3D button in the map controls.</p>
              <div className="mt-2 flex items-center gap-2">
                <span className="inline-flex h-5 w-4 items-center justify-center rounded border border-slate-600 bg-slate-800 text-[10px]">
                  <span className="h-2 w-1.5 rounded-tr bg-sky-400" />
                </span>
                <span>In 3D, right-click and drag to rotate and tilt the camera.</span>
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <span className="rounded bg-slate-800 px-1 py-0.5 font-mono text-[10px] text-slate-300">
                  Ctrl
                </span>
                <span className="text-slate-400">+</span>
                <span className="inline-flex h-5 w-4 items-center justify-center rounded border border-slate-600 bg-slate-800 text-[10px]">
                  <span className="h-2 w-1.5 rounded-tl bg-sky-400" />
                </span>
                <span>Ctrl + left-click and drag does the same.</span>
              </div>
            </div>
          )}
        </aside>
      )}

      {/* 4. Right Controls Toolbar */}
      <div className="pointer-events-auto absolute top-3 right-3 z-30 flex flex-col items-center gap-1.5 rounded-lg border border-[#1e2738] bg-[#0c121e]/92 p-1 shadow-2xl backdrop-blur-md">
        <button
          type="button"
          title="Zoom in"
          onClick={() => handleZoom('in')}
          className="flex h-7 w-7 items-center justify-center rounded text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <Plus className="h-4 w-4" />
        </button>

        <button
          type="button"
          title="Zoom out"
          onClick={() => handleZoom('out')}
          className="flex h-7 w-7 items-center justify-center rounded text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <Minus className="h-4 w-4" />
        </button>

        <div className="h-px w-5 bg-[#1e2738]" />

        {/* Compass */}
        <button
          type="button"
          title="Reset compass orientation (North up)"
          onClick={handleResetCompass}
          className="relative flex h-7 w-7 items-center justify-center rounded hover:bg-slate-800"
        >
          <div
            className="flex h-5 w-5 items-center justify-center transition-transform duration-100"
            style={{ transform: `rotate(${-cameraAzimuth}rad)` }}
          >
            <div className="relative flex h-full w-full items-center justify-center">
              <div className="absolute top-0 h-2.5 w-0 border-r-[3px] border-b-[9px] border-l-[3px] border-r-transparent border-b-red-500 border-l-transparent" />
              <div className="absolute bottom-0 h-2.5 w-0 border-t-[9px] border-r-[3px] border-l-[3px] border-t-slate-400 border-r-transparent border-l-transparent" />
            </div>
          </div>
        </button>

        {/* Fit / Center */}
        <button
          type="button"
          title="Fit / Center Map"
          onClick={handleFitCenter}
          className="flex h-7 w-7 items-center justify-center rounded text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>

        <div className="h-px w-5 bg-[#1e2738]" />

        {/* 2D / 3D toggle */}
        <button
          type="button"
          title={is3D ? 'Switch to 2D Map' : 'Switch to 3D Map'}
          onClick={toggle2D3D}
          className="flex h-7 w-7 items-center justify-center rounded text-xs font-bold text-white hover:bg-slate-800"
        >
          {is3D ? '3D' : '2D'}
        </button>

        {/* Layers Panel toggle */}
        <button
          type="button"
          title="Toggle Map Options Panel"
          onClick={() => setOptionsOpen((p) => !p)}
          className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
            optionsOpen
              ? 'bg-blue-600/20 text-blue-300'
              : 'text-slate-400 hover:bg-slate-800 hover:text-white'
          }`}
        >
          <Layers className="h-4 w-4" />
        </button>
      </div>

      {/* 5. Bottom-Right HUD Box */}
      <div className="pointer-events-none absolute right-3 bottom-3 z-20 rounded-md border border-white/10 bg-black/75 px-3 py-2 text-right font-mono text-xs tabular-nums text-white/90 shadow-2xl backdrop-blur-sm">
        <div>
          Coords: {hudCoords.x}, {hudCoords.y}
        </div>
        <div>Zoom: {hudZoom.toFixed(2)}</div>
        <div>Pitch: {is3D ? hudPitch.toFixed(1) : '0.0'}</div>
      </div>

      {/* 6. Left-Side Docked Base Blueprint Panel (Copy / Export / Import / Paste / Move Anywhere) */}
      {bpPanelOpen && (
        <MapBaseBlueprintPanel
          world={world}
          allBases={mapBaseInfos}
          selectedBase={activeBaseInfo}
          activeTab={bpPanelTab}
          readOnlyMode={readOnlyMode}
          pickTarget={pickTarget}
          isPickingOnMap={isPickingOnMap}
          onChangeTab={setBpPanelTab}
          onSelectBase={setSelectedBaseId}
          onTogglePickOnMap={(active) => {
            setIsPickingOnMap(active);
            if (!active) setCursorPickPreview(null);
            sceneCtxRef.current?.requestRender();
          }}
          onUpdatePickTarget={(next) => {
            setPickTarget(next);
            sceneCtxRef.current?.requestRender();
          }}
          onFocusCoords={focusWorldPoint}
          onUpdateWorld={onUpdateWorld}
          onOpenGuild={onOpenGuild}
          onNotify={onNotify}
          onClose={() => {
            setBpPanelOpen(false);
            setIsPickingOnMap(false);
            setCursorPickPreview(null);
            setPickTarget(null);
          }}
          worldToGame={worldToGame}
          gameToWorld={gameToWorld}
        />
      )}

      {/* 7. Selected Marker Inspector Card (non-base markers, top-left beside quick-toggle strip) */}
      {selectedMarker && !bpPanelOpen && (
        <div className="pointer-events-auto absolute top-3 left-14 z-30 w-72 rounded-lg border border-[#2a364d] bg-[#0c101a]/95 p-3 text-white shadow-2xl backdrop-blur-md">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              {selectedMarker.iconSrc && (
                <img
                  src={selectedMarker.iconSrc}
                  alt=""
                  className="h-6 w-6 rounded-full object-contain"
                />
              )}
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
                  {selectedMarker.subtitle}
                </div>
                <div className="text-sm font-bold text-white">{selectedMarker.title}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedMarker(null)}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-1.5 font-mono text-[11px] text-slate-300">
            <div className="rounded bg-[#162033] px-2 py-1">X: {selectedMarker.gameX}</div>
            <div className="rounded bg-[#162033] px-2 py-1">Y: {selectedMarker.gameY}</div>
          </div>

          {selectedMarker.meta && (
            <div className="mt-2 text-[11px] text-slate-300">{selectedMarker.meta}</div>
          )}

          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => focusWorldPoint(selectedMarker.wx, selectedMarker.wy, 85)}
              className="flex flex-1 items-center justify-center gap-1.5 rounded bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-500"
            >
              <Crosshair className="h-3 w-3" />
              Focus
            </button>
            {selectedMarker.category === 'base' && onOpenGuild && (
              <button
                type="button"
                onClick={onOpenGuild}
                className="flex flex-1 items-center justify-center gap-1.5 rounded border border-blue-500/40 bg-blue-600/15 px-2.5 py-1 text-xs font-semibold text-blue-200 hover:bg-blue-600/25"
              >
                <Shield className="h-3 w-3" />
                Open Guild
              </button>
            )}
          </div>
        </div>
      )}

      {/* 7. Hover Tooltip */}
      {hoveredMarker && !selectedMarker && (
        <div
          className="pointer-events-none absolute z-30 rounded-md border border-[#2a364d] bg-[#0c101a]/95 px-2.5 py-1.5 text-xs text-white shadow-xl backdrop-blur-md"
          style={{
            left: hoveredMarker.px + 14,
            top: Math.max(12, hoveredMarker.py - 28),
          }}
        >
          <div className="font-semibold text-white">{hoveredMarker.marker.title}</div>
          <div className="font-mono text-[10px] text-slate-400">
            {hoveredMarker.marker.subtitle} · ({hoveredMarker.marker.gameX},{' '}
            {hoveredMarker.marker.gameY})
          </div>
        </div>
      )}
    </div>
  );
}
