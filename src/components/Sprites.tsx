import { useEffect, useState } from 'react';
import {
  ELEMENT_COLORS,
  ELEMENT_ICON_MAP,
  getEntityMeta,
} from '../assets/entities';
import type { PalElement, PalInstance } from '../types/palstudio';
import {
  getCategoryFallback,
  resolveEntityAsset,
  resolveItemAsset,
} from '../utils/assetResolver';

interface EntitySpriteProps {
  entityId: string;
  sizeClass?: string;
  roundedClass?: string;
  instance?: PalInstance;
  showTooltip?: boolean;
  className?: string;
}

type ImageTier = 'local' | 'remote' | 'fallback';

export function EntitySprite({
  entityId,
  sizeClass = 'w-12 h-12',
  roundedClass = 'rounded-full',
  instance,
  showTooltip = false,
  className = '',
}: EntitySpriteProps) {
  const meta = getEntityMeta(entityId);
  const resolved = resolveEntityAsset(entityId);
  const fallbackSrc = getCategoryFallback(resolved.category === 'npc' ? 'npc' : 'pal');
  const [tier, setTier] = useState<ImageTier>('local');
  const [fallbackFailed, setFallbackFailed] = useState(false);

  useEffect(() => {
    setTier('local');
    setFallbackFailed(false);
  }, [entityId, resolved.src, resolved.remoteSrc]);

  const src =
    tier === 'local'
      ? resolved.src
      : tier === 'remote' && resolved.remoteSrc
        ? resolved.remoteSrc
        : fallbackSrc;

  const statusLabel =
    resolved.status === 'verified'
      ? 'Verified'
      : resolved.status === 'base_fallback'
        ? 'Base Icon'
        : resolved.status === 'fallback'
          ? 'Fallback'
          : 'Missing';
  const statusClass =
    resolved.status === 'verified'
      ? 'text-emerald-400'
      : resolved.status === 'base_fallback'
        ? 'text-sky-400'
        : resolved.status === 'fallback'
          ? 'text-amber-400'
          : 'text-red-400';

  return (
    <div className={`group/sprite relative shrink-0 ${sizeClass} ${className}`}>
      <div
        className={`flex h-full w-full items-center justify-center overflow-hidden bg-slate-200/70 dark:bg-[#191d27] ${roundedClass}`}
      >
        {fallbackFailed ? (
          <span className="truncate px-1 font-mono text-[9px] font-semibold uppercase text-slate-500 dark:text-slate-300">
            {(resolved.friendlyName || meta.name || entityId).slice(0, 4)}
          </span>
        ) : (
          <img
            src={src}
            alt={resolved.friendlyName || meta.name}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => {
              if (tier === 'local' && resolved.remoteSrc && resolved.remoteSrc !== resolved.src) {
                setTier('remote');
              } else if (tier !== 'fallback') {
                setTier('fallback');
              } else {
                setFallbackFailed(true);
              }
            }}
            className="h-full w-full object-contain p-0.5"
          />
        )}
      </div>

      {showTooltip && (
        <div
          role="tooltip"
          className="pointer-events-none absolute left-1/2 top-full z-40 mt-1.5 hidden w-56 -translate-x-1/2 rounded-lg border border-slate-300 bg-white p-2 text-left shadow-xl group-hover/sprite:block dark:border-slate-700 dark:bg-[#11151d]"
        >
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
              {instance?.nickname || resolved.friendlyName || meta.name}
            </span>
            <span className={`font-mono text-[9px] font-bold uppercase ${statusClass}`}>
              {statusLabel}
            </span>
          </div>
          <div className="mt-0.5 truncate font-mono text-[9px] text-slate-500 dark:text-slate-400">
            {resolved.rawId || entityId}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
            {meta.paldeckId} · {meta.elements.join(' / ') || 'Human'}
            {instance ? ` · Lv. ${instance.level}` : ''}
          </div>
          {instance && (
            <div className="mt-1 border-t border-slate-200 pt-1 font-mono text-[10px] tabular-nums text-slate-500 dark:border-slate-800 dark:text-slate-300">
              IV {instance.ivs.hp}/{instance.ivs.attack}/{instance.ivs.defense} · {instance.rank}★
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface ItemSpriteProps {
  itemId: string;
  sizeClass?: string;
  className?: string;
}

export function ItemSprite({
  itemId,
  sizeClass = 'w-10 h-10',
  className = '',
}: ItemSpriteProps) {
  const resolved = resolveItemAsset(itemId);
  const fallbackSrc = getCategoryFallback('item');
  const [tier, setTier] = useState<ImageTier>('local');
  const [fallbackFailed, setFallbackFailed] = useState(false);

  useEffect(() => {
    setTier('local');
    setFallbackFailed(false);
  }, [itemId, resolved.src, resolved.remoteSrc]);

  const src =
    tier === 'local'
      ? resolved.src
      : tier === 'remote' && resolved.remoteSrc
        ? resolved.remoteSrc
        : fallbackSrc;

  if (fallbackFailed) {
    return (
      <span
        title={`${resolved.friendlyName} (${resolved.rawId})`}
        className={`inline-flex shrink-0 items-center justify-center rounded bg-slate-200 font-mono text-[9px] font-semibold text-slate-600 dark:bg-[#1f2636] dark:text-slate-300 ${sizeClass} ${className}`}
      >
        {(resolved.friendlyName || itemId).slice(0, 2).toUpperCase()}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={resolved.friendlyName}
      title={`${resolved.friendlyName} (${resolved.rawId}) · ${resolved.status.toUpperCase()}`}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        if (tier === 'local' && resolved.remoteSrc && resolved.remoteSrc !== resolved.src) {
          setTier('remote');
        } else if (tier !== 'fallback') {
          setTier('fallback');
        } else {
          setFallbackFailed(true);
        }
      }}
      className={`shrink-0 object-contain ${sizeClass} ${className}`}
    />
  );
}

interface ElementIconProps {
  element: PalElement;
  sizeClass?: string;
  className?: string;
}

export function ElementIcon({
  element,
  sizeClass = 'w-4 h-4',
  className = '',
}: ElementIconProps) {
  const [failed, setFailed] = useState(false);
  const src = ELEMENT_ICON_MAP[element];

  useEffect(() => {
    setFailed(false);
  }, [element, src]);

  if (!src || failed) {
    return (
      <span
        aria-label={element}
        className={`inline-block shrink-0 rounded-full ${sizeClass} ${className}`}
        style={{ backgroundColor: ELEMENT_COLORS[element] ?? '#94a3b8' }}
      />
    );
  }

  return (
    <img
      src={src}
      alt={element}
      title={element}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`shrink-0 object-contain ${sizeClass} ${className}`}
    />
  );
}
