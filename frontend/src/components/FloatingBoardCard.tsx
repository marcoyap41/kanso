'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  animate,
  motion,
  useDragControls,
  useMotionValue,
  useSpring,
  useTransform,
  useVelocity,
  type PanInfo,
} from 'framer-motion';

export const SCALE_PRESETS = [
  { label: 'S', value: 0.82 },
  { label: 'M', value: 1.0 },
  { label: 'L', value: 1.24 },
] as const;

export const MIN_CARD_SCALE = 0.7;
export const MAX_CARD_SCALE = 1.5;

function clampScale(val: number): number {
  return Math.max(MIN_CARD_SCALE, Math.min(MAX_CARD_SCALE, val));
}

interface FloatingBoardCardProps {
  /** Current persisted/default target coordinates */
  targetX: number;
  targetY: number;
  /** Whether the card starts from (0,0) with a radial pop-in animation */
  radialOrigin?: boolean;
  /** Stagger index for float phase and pop-in delay */
  index?: number;
  /** Whether Drag Mode is currently enabled */
  dragMode: boolean;
  /** Viewport/canvas element used to compute soft bounce boundaries */
  canvasRef: React.RefObject<HTMLDivElement | null>;
  /** Called once the card finishes gliding/bouncing to its new resting spot */
  onCommitPosition: (x: number, y: number) => void;
  /** Uniform continuous scale factor (preserves original box resolution) */
  cardScale?: number;
  accentColor?: string;
  onCommitScale?: (scale: number) => void;
  /** Optional SVG tether line rendered in sync with this card's x/y MotionValues */
  tether?: {
    color: string;
    isHovered: boolean;
    isHighlighted: boolean;
    delay?: number;
  };
  /** Base inline styles (excluding transform/x/y/rotate/scale) */
  style?: React.CSSProperties;
  className?: string;
  role?: string;
  tabIndex?: number;
  onClick?: () => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  children: React.ReactNode;
}

const EDGE_PADDING = 20;
const WALL_BOUNCE_RESTITUTION = 0.72;
const SPACE_DRAG_PER_SECOND = 0.28; // Long, weightless outer-space glide
const STOP_SPEED_THRESHOLD = 14; // px/s
const THROW_SPEED_THRESHOLD = 110; // px/s

export function FloatingBoardCard({
  targetX,
  targetY,
  radialOrigin = false,
  index = 0,
  dragMode,
  canvasRef,
  onCommitPosition,
  cardScale = 1.0,
  accentColor,
  onCommitScale,
  tether,
  style,
  className = '',
  role,
  tabIndex,
  onClick,
  onKeyDown,
  onMouseEnter,
  onMouseLeave,
  children,
}: FloatingBoardCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const dragControls = useDragControls();
  const x = useMotionValue(radialOrigin ? 0 : targetX);
  const y = useMotionValue(radialOrigin ? 0 : targetY);

  // Continuous uniform scale with smooth spring interpolation
  const targetScaleMotion = useMotionValue(radialOrigin ? 0.35 : cardScale);
  const smoothScale = useSpring(targetScaleMotion, {
    stiffness: 260,
    damping: 24,
    mass: 0.65,
  });

  // Velocity-reactive banking/tilt when dragged or floating through space
  const vxMotion = useVelocity(x);
  const rawRotate = useTransform(vxMotion, [-1800, 0, 1800], [-8.5, 0, 8.5]);
  const rotate = useSpring(rawRotate, { stiffness: 220, damping: 22 });

  const [isDragging, setIsDragging] = useState(false);
  const [isCoasting, setIsCoasting] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [liveScaleReadout, setLiveScaleReadout] = useState(cardScale);

  const isDraggingRef = useRef(false);
  const isCoastingRef = useRef(false);
  const isResizingRef = useRef(false);
  const resizeStartRef = useRef<{
    clientX: number;
    clientY: number;
    startScale: number;
  } | null>(null);
  const flightIdRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const activeAnimsRef = useRef<Array<{ stop: () => void }>>([]);
  const samplesRef = useRef<Array<{ t: number; x: number; y: number }>>([]);
  const hasMountedRef = useRef(false);

  function stopPhysicsAndAnimations() {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    for (const anim of activeAnimsRef.current) {
      try {
        anim.stop();
      } catch {
        // ignore
      }
    }
    activeAnimsRef.current = [];
  }

  // Sync external cardScale prop into the smooth spring MotionValue
  useEffect(() => {
    if (isResizingRef.current) return;
    const clamped = clampScale(cardScale);
    setLiveScaleReadout(clamped);
    if (!hasMountedRef.current && radialOrigin) {
      const timer = window.setTimeout(() => {
        targetScaleMotion.set(clamped);
      }, index * 40);
      return () => window.clearTimeout(timer);
    }
    targetScaleMotion.set(clamped);
  }, [cardScale, radialOrigin, index, targetScaleMotion]);

  // Animate to targetX/targetY on mount (radial pop-in) or when reset/resized externally
  useEffect(() => {
    if (isDraggingRef.current || isCoastingRef.current) return;
    stopPhysicsAndAnimations();

    const isInitial = !hasMountedRef.current;
    hasMountedRef.current = true;

    if (isInitial && !radialOrigin) {
      x.set(targetX);
      y.set(targetY);
      return;
    }

    const transition = {
      type: 'spring' as const,
      stiffness: 270,
      damping: 22,
      delay: isInitial && radialOrigin ? index * 0.04 : 0,
    };

    const animX = animate(x, targetX, transition);
    const animY = animate(y, targetY, transition);
    activeAnimsRef.current = [animX, animY];
  }, [targetX, targetY, radialOrigin, index, x, y]);

  useEffect(() => {
    return () => {
      stopPhysicsAndAnimations();
    };
  }, []);

  function computeSafeBounds() {
    const curX = x.get();
    const curY = y.get();
    const canvasEl = canvasRef.current;
    const cardEl = cardRef.current;

    if (!canvasEl || !cardEl) {
      return {
        minX: curX - 500,
        maxX: curX + 500,
        minY: curY - 350,
        maxY: curY + 350,
      };
    }

    const canvasRect = canvasEl.getBoundingClientRect();
    const cardRect = cardEl.getBoundingClientRect();

    const rawMinX = curX - (cardRect.left - (canvasRect.left + EDGE_PADDING));
    const rawMaxX = curX + (canvasRect.right - EDGE_PADDING - cardRect.right);
    const rawMinY = curY - (cardRect.top - (canvasRect.top + EDGE_PADDING));
    const rawMaxY = curY + (canvasRect.bottom - EDGE_PADDING - cardRect.bottom);

    return {
      minX: Math.min(rawMinX, rawMaxX),
      maxX: Math.max(rawMinX, rawMaxX),
      minY: Math.min(rawMinY, rawMaxY),
      maxY: Math.max(rawMinY, rawMaxY),
    };
  }

  function handleDragStart() {
    if (isResizingRef.current) return;
    flightIdRef.current += 1;
    stopPhysicsAndAnimations();
    isCoastingRef.current = false;
    isDraggingRef.current = true;
    setIsCoasting(false);
    setIsDragging(true);
    samplesRef.current = [{ t: performance.now(), x: x.get(), y: y.get() }];
  }

  function handleDrag() {
    if (isResizingRef.current) return;
    const now = performance.now();
    const samples = samplesRef.current;
    samples.push({ t: now, x: x.get(), y: y.get() });
    while (samples.length > 2 && now - samples[0].t > 100) {
      samples.shift();
    }
  }

  function getReleaseVelocity(info: PanInfo): { vx: number; vy: number } {
    const now = performance.now();
    const samples = samplesRef.current;
    let sampleVx = 0;
    let sampleVy = 0;

    if (samples.length >= 2) {
      const oldest = samples[0];
      const latest = samples[samples.length - 1];
      const dtSec = (latest.t - oldest.t) / 1000;
      if (dtSec > 0.004 && now - latest.t < 90) {
        sampleVx = (latest.x - oldest.x) / dtSec;
        sampleVy = (latest.y - oldest.y) / dtSec;
      }
    }

    const infoVx = info.velocity.x || 0;
    const infoVy = info.velocity.y || 0;
    const sampleSpeed = Math.hypot(sampleVx, sampleVy);
    const infoSpeed = Math.hypot(infoVx, infoVy);

    return sampleSpeed >= infoSpeed
      ? { vx: sampleVx, vy: sampleVy }
      : { vx: infoVx, vy: infoVy };
  }

  function handleDragEnd(
    _event: MouseEvent | TouchEvent | PointerEvent,
    info: PanInfo
  ) {
    if (isResizingRef.current) return;
    isDraggingRef.current = false;
    setIsDragging(false);

    const thisFlightId = ++flightIdRef.current;
    const bounds = computeSafeBounds();
    let px = x.get();
    let py = y.get();

    const release = getReleaseVelocity(info);
    samplesRef.current = [];
    const rawSpeed = Math.hypot(release.vx, release.vy);

    if (rawSpeed < THROW_SPEED_THRESHOLD) {
      const clampedX = Math.max(bounds.minX, Math.min(bounds.maxX, px));
      const clampedY = Math.max(bounds.minY, Math.min(bounds.maxY, py));

      if (Math.abs(clampedX - px) < 0.5 && Math.abs(clampedY - py) < 0.5) {
        onCommitPosition(Math.round(clampedX), Math.round(clampedY));
        return;
      }

      isCoastingRef.current = true;
      setIsCoasting(true);
      const settleTransition = {
        type: 'spring' as const,
        stiffness: 280,
        damping: 28,
        mass: 0.7,
      };
      const animX = animate(x, clampedX, settleTransition);
      const animY = animate(y, clampedY, settleTransition);
      activeAnimsRef.current = [animX, animY];

      Promise.all([animX, animY]).then(() => {
        if (flightIdRef.current !== thisFlightId) return;
        isCoastingRef.current = false;
        setIsCoasting(false);
        onCommitPosition(Math.round(x.get()), Math.round(y.get()));
      });
      return;
    }

    // High-speed flick/throw: outer-space floating inertia with elastic wall bounces
    const boost = rawSpeed > 700 ? 1.25 : 1.08;
    let vx = release.vx * boost;
    let vy = release.vy * boost;

    isCoastingRef.current = true;
    setIsCoasting(true);

    let lastTime = performance.now();

    const step = (now: number) => {
      if (flightIdRef.current !== thisFlightId) return;

      const dt = Math.min(0.032, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      px += vx * dt;
      py += vy * dt;

      if (px < bounds.minX) {
        px = bounds.minX;
        vx = Math.abs(vx) * WALL_BOUNCE_RESTITUTION;
      } else if (px > bounds.maxX) {
        px = bounds.maxX;
        vx = -Math.abs(vx) * WALL_BOUNCE_RESTITUTION;
      }

      if (py < bounds.minY) {
        py = bounds.minY;
        vy = Math.abs(vy) * WALL_BOUNCE_RESTITUTION;
      } else if (py > bounds.maxY) {
        py = bounds.maxY;
        vy = -Math.abs(vy) * WALL_BOUNCE_RESTITUTION;
      }

      const decay = Math.pow(SPACE_DRAG_PER_SECOND, dt);
      vx *= decay;
      vy *= decay;

      x.set(px);
      y.set(py);

      if (Math.hypot(vx, vy) < STOP_SPEED_THRESHOLD) {
        rafRef.current = null;
        isCoastingRef.current = false;
        setIsCoasting(false);
        onCommitPosition(Math.round(px), Math.round(py));
        return;
      }

      rafRef.current = window.requestAnimationFrame(step);
    };

    rafRef.current = window.requestAnimationFrame(step);
  }

  // Continuous corner drag-to-resize handlers
  function handleResizePointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const current = clampScale(targetScaleMotion.get());
    isResizingRef.current = true;
    setIsResizing(true);
    resizeStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startScale: current,
    };
    setLiveScaleReadout(current);
  }

  function handleResizePointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    if (!isResizingRef.current || !resizeStartRef.current) return;
    e.stopPropagation();
    const { clientX, clientY, startScale } = resizeStartRef.current;
    const diagonalDelta = (e.clientX - clientX + (e.clientY - clientY)) * 0.5;
    const next = clampScale(startScale + diagonalDelta / 170);
    targetScaleMotion.set(next);
    setLiveScaleReadout(next);
  }

  function handleResizePointerEnd(e: React.PointerEvent<HTMLButtonElement>) {
    if (!isResizingRef.current) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const finalScale = Math.round(clampScale(targetScaleMotion.get()) * 100) / 100;
    isResizingRef.current = false;
    resizeStartRef.current = null;
    setIsResizing(false);
    setLiveScaleReadout(finalScale);
    onCommitScale?.(finalScale);
  }

  function handlePresetSelect(presetVal: number) {
    targetScaleMotion.set(presetVal);
    setLiveScaleReadout(presetVal);
    onCommitScale?.(presetVal);
  }

  const floatDuration = 3.1 + (index % 4) * 0.45;
  const floatDelay = (index % 5) * 0.25;

  return (
    <>
      {tether && (
        <svg
          className="pointer-events-none absolute left-1/2 top-1/2 w-[1px] h-[1px] overflow-visible"
          aria-hidden="true"
        >
          <motion.line
            x1={0}
            y1={44}
            x2={x}
            y2={y}
            stroke={tether.color}
            strokeWidth={
              isDragging || isCoasting || tether.isHovered
                ? 2
                : tether.isHighlighted
                  ? 1.6
                  : 1.25
            }
            strokeDasharray="4 5"
            strokeLinecap="round"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{
              pathLength: 1,
              opacity:
                isDragging || isCoasting || tether.isHovered
                  ? 0.85
                  : tether.isHighlighted
                    ? 0.55
                    : 0.28,
            }}
            exit={{ opacity: 0 }}
            transition={{
              duration: 0.35,
              delay: tether.delay ?? 0,
            }}
          />
        </svg>
      )}

      <motion.div
        ref={cardRef}
        drag={dragMode}
        dragControls={dragControls}
        dragListener={false}
        dragMomentum={false}
        dragElastic={0.14}
        onPointerDown={(e) => {
          if (!dragMode || isResizingRef.current) return;
          if ((e.target as HTMLElement | null)?.closest('[data-no-drag="true"]')) {
            return;
          }
          dragControls.start(e);
        }}
        onDragStart={handleDragStart}
        onDrag={handleDrag}
        onDragEnd={handleDragEnd}
        role={dragMode ? undefined : role}
        tabIndex={dragMode ? -1 : tabIndex}
        onClick={dragMode ? undefined : onClick}
        onKeyDown={dragMode ? undefined : onKeyDown}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        initial={radialOrigin ? { opacity: 0 } : undefined}
        animate={radialOrigin ? { opacity: 1 } : undefined}
        exit={
          radialOrigin
            ? { x: 0, y: 0, scale: 0.35, opacity: 0 }
            : undefined
        }
        transition={{
          opacity: { duration: 0.25, delay: radialOrigin ? index * 0.04 : 0 },
        }}
        style={{
          ...style,
          x,
          y,
          scale: smoothScale,
          rotate: dragMode || isCoasting ? rotate : 0,
          zIndex:
            isDragging || isResizing
              ? 45
              : isCoasting
                ? 35
                : style?.zIndex,
          touchAction: dragMode ? 'none' : undefined,
        }}
        className={`${className} ${
          dragMode
            ? isDragging
              ? '!cursor-grabbing select-none ring-1 ring-white/35'
              : '!cursor-grab select-none ring-1 ring-white/15'
            : ''
        }`}
      >
        <motion.div
          animate={
            dragMode && !isDragging && !isCoasting && !isResizing
              ? { y: [0, -5, 0], scale: 1 }
              : { y: 0, scale: isDragging ? 1.04 : 1 }
          }
          whileHover={
            !dragMode && radialOrigin ? { scale: 1.04 } : undefined
          }
          transition={
            dragMode && !isDragging && !isCoasting && !isResizing
              ? {
                  y: {
                    duration: floatDuration,
                    delay: floatDelay,
                    repeat: Infinity,
                    ease: 'easeInOut',
                  },
                  scale: { type: 'spring', stiffness: 320, damping: 24 },
                }
              : { type: 'spring', stiffness: 320, damping: 24 }
          }
          className={dragMode ? 'pointer-events-none select-none' : undefined}
        >
          {children}
        </motion.div>

        {dragMode && onCommitScale && (
          <>
            {/* S / M / L Presets + Live Scale Readout */}
            <div
              data-no-drag="true"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="pointer-events-auto absolute -top-3.5 right-3 z-20 inline-flex items-center gap-0.5 rounded-full border border-white/20 bg-[#121216]/95 p-0.5 backdrop-blur-xl shadow-[0_6px_18px_rgba(0,0,0,0.7)]"
              role="group"
              aria-label="Board scale presets"
            >
              {SCALE_PRESETS.map((opt) => {
                const active = Math.abs(liveScaleReadout - opt.value) <= 0.03;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => handlePresetSelect(opt.value)}
                    style={
                      active && accentColor
                        ? { backgroundColor: accentColor, color: '#0A0A0C' }
                        : undefined
                    }
                    className={`h-5 min-w-[20px] rounded-full px-1.5 text-[10px] font-mono font-bold transition ${
                      active
                        ? accentColor
                          ? ''
                          : 'bg-white text-[#0A0A0C]'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
              <span className="px-1.5 text-[9px] font-mono text-zinc-400 tabular-nums select-none">
                {liveScaleReadout.toFixed(2)}x
              </span>
            </div>

            {/* Continuous Corner Drag-to-Resize Handle */}
            <button
              type="button"
              data-no-drag="true"
              onPointerDown={handleResizePointerDown}
              onPointerMove={handleResizePointerMove}
              onPointerUp={handleResizePointerEnd}
              onPointerCancel={handleResizePointerEnd}
              onClick={(e) => e.stopPropagation()}
              title="Drag to smoothly resize"
              aria-label="Drag to resize board"
              style={
                isResizing && accentColor
                  ? {
                      borderColor: accentColor,
                      backgroundColor: `${accentColor}30`,
                    }
                  : undefined
              }
              className="pointer-events-auto absolute -bottom-2.5 -right-2.5 z-30 flex h-6 w-6 cursor-nwse-resize items-center justify-center rounded-full border border-white/25 bg-[#121216]/95 text-zinc-300 hover:border-white/60 hover:text-white shadow-[0_6px_16px_rgba(0,0,0,0.75)] transition-colors"
            >
              <svg
                width="10"
                height="10"
                viewBox="0 0 10 10"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M2.5 7.5L7.5 2.5M5.5 7.5L7.5 5.5"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </>
        )}
      </motion.div>
    </>
  );
}
