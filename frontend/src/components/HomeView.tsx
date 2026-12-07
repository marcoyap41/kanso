'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ExternalLink,
  Layers,
  Move,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { formatKansoDate, formatTimerClock } from '@/lib/time';
import { FloatingBoardCard } from './FloatingBoardCard';
import type {
  CardSize,
  FocusSelection,
  PomodoroPhase,
  PomodoroPreset,
  Project,
  Subtask,
  Task,
  TaskBoard,
  TimerMode,
  User,
} from '@/types/kanso';

interface HomeViewProps {
  user: User;
  boards: TaskBoard[];
  activeBoard: TaskBoard | null;
  activeProject: Project | null;
  activeTask: Task | null;
  activeSubtask: Subtask | null;
  isWorkingMode: boolean;
  onChooseFocusForWork: (next: FocusSelection) => void;
  onRefresh: () => Promise<void>;
  onExitWorkingMode: () => void;
  timerMode: TimerMode;
  pomodoroPreset: PomodoroPreset;
  pomodoroPhase: PomodoroPhase;
  customWorkMinutes: number;
  customBreakMinutes: number;
  displaySeconds: number;
  isRunning: boolean;
  hasActiveSession: boolean;
  onToggleRun: () => void;
  onEndSession: () => void;
  onResetTimer: () => void;
  onChangeTimerConfig: (cfg: {
    mode?: TimerMode;
    preset?: PomodoroPreset;
    customWork?: number;
    customBreak?: number;
  }) => void;
  onCompleteTarget: () => void;
  onPopoutOverlay: () => void;
  onGoToTaskManagement: () => void;
}

const ASIAN_CHAR_RE = /[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/g;

function getEffectiveNameLength(displayName: string): number {
  const asianCount = (displayName.match(ASIAN_CHAR_RE) || []).length;
  const otherCount = displayName.length - asianCount;
  return otherCount + asianCount * 1.75;
}

/**
 * Radial coordinates (relative to viewport center) for up to 5 Task Boards
 * so they dynamically expand around longer usernames without overlapping text.
 */
function getRadialSlot(
  index: number,
  total: number,
  effectiveNameLen: number,
  viewportWidth: number
): { x: number; y: number } {
  const extraX = Math.min(
    180,
    Math.max(0, Math.round((effectiveNameLen - 4) * 14))
  );
  const extraY = Math.min(
    60,
    Math.max(0, Math.round((effectiveNameLen - 6) * 5))
  );
  const maxSafeX = Math.max(305, Math.floor(viewportWidth / 2) - 132);
  const clampX = (rawX: number) =>
    Math.sign(rawX) * Math.min(Math.abs(rawX), maxSafeX);

  if (total === 1) {
    return { x: 0, y: 215 + extraY };
  }
  if (total === 2) {
    return {
      x: clampX(index === 0 ? -(320 + extraX) : 320 + extraX),
      y: 15,
    };
  }
  if (total === 3) {
    const slots = [
      {
        x: clampX(-(315 + Math.round(extraX * 0.8))),
        y: -155 - Math.round(extraY * 0.5),
      },
      {
        x: clampX(315 + Math.round(extraX * 0.8)),
        y: -155 - Math.round(extraY * 0.5),
      },
      { x: 0, y: 215 + extraY },
    ];
    return slots[index] || { x: 0, y: 215 + extraY };
  }
  if (total === 4) {
    const slots = [
      {
        x: clampX(-(315 + Math.round(extraX * 0.8))),
        y: -165 - Math.round(extraY * 0.5),
      },
      {
        x: clampX(315 + Math.round(extraX * 0.8)),
        y: -165 - Math.round(extraY * 0.5),
      },
      {
        x: clampX(-(350 + extraX)),
        y: 95 + Math.round(extraY * 0.4),
      },
      {
        x: clampX(350 + extraX),
        y: 95 + Math.round(extraY * 0.4),
      },
    ];
    return slots[index] || { x: 0, y: 215 + extraY };
  }
  const slots5 = [
    {
      x: clampX(-(315 + Math.round(extraX * 0.8))),
      y: -175 - Math.round(extraY * 0.5),
    },
    {
      x: clampX(315 + Math.round(extraX * 0.8)),
      y: -175 - Math.round(extraY * 0.5),
    },
    { x: clampX(-(365 + extraX)), y: 45 },
    { x: clampX(365 + extraX), y: 45 },
    { x: 0, y: 225 + extraY },
  ];
  return slots5[index] || { x: 0, y: 225 + extraY };
}

const REEL_VARIANTS = {
  enter: (dir: number) => ({
    y: dir >= 0 ? '115%' : '-115%',
    opacity: 0,
    rotateX: dir >= 0 ? -35 : 35,
    filter: 'blur(3px)',
  }),
  center: {
    y: '0%',
    opacity: 1,
    rotateX: 0,
    filter: 'blur(0px)',
  },
  exit: (dir: number) => ({
    y: dir >= 0 ? '-115%' : '115%',
    opacity: 0,
    rotateX: dir >= 0 ? 35 : -35,
    filter: 'blur(3px)',
  }),
};

function getHeaderBadgeStyle(color?: string) {
  if (color && color.startsWith('#') && color.length === 7) {
    return {
      color: color,
      backgroundColor: `${color}25`,
      borderColor: `${color}60`,
      boxShadow: `0 0 16px -2px ${color}35`,
    };
  }
  return {
    color: color || '#FFFFFF',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderColor: 'rgba(255, 255, 255, 0.35)',
    boxShadow: '0 0 16px -2px rgba(255, 255, 255, 0.25)',
  };
}

export function HomeView({
  user,
  boards,
  activeBoard,
  activeProject,
  activeTask,
  activeSubtask,
  isWorkingMode,
  onChooseFocusForWork,
  onRefresh,
  onExitWorkingMode,
  timerMode,
  pomodoroPreset,
  pomodoroPhase,
  customWorkMinutes,
  customBreakMinutes,
  displaySeconds,
  isRunning,
  hasActiveSession,
  onToggleRun,
  onEndSession,
  onResetTimer,
  onChangeTimerConfig,
  onCompleteTarget,
  onPopoutOverlay,
  onGoToTaskManagement,
}: HomeViewProps) {
  const [boardsSpreadOpen, setBoardsSpreadOpen] = useState(false);
  const [inspectingBoardId, setInspectingBoardId] = useState<number | null>(
    null
  );
  const [setTimerOpen, setSetTimerOpen] = useState(false);
  const [hoveredBoardId, setHoveredBoardId] = useState<number | null>(null);
  const [highlightPickerOpen, setHighlightPickerOpen] = useState(false);
  const [dragMode, setDragMode] = useState(false);
  const [resettingPositions, setResettingPositions] = useState(false);
  const [localHomePositions, setLocalHomePositions] = useState<
    Record<number, { x: number; y: number } | null>
  >({});
  const [localSpotlightPositions, setLocalSpotlightPositions] = useState<
    Record<number, { x: number; y: number } | null>
  >({});
  const [localBoardSizes, setLocalBoardSizes] = useState<
    Record<number, CardSize>
  >({});
  const [localProjectSizes, setLocalProjectSizes] = useState<
    Record<number, CardSize>
  >({});
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [togglingHighlightKey, setTogglingHighlightKey] = useState<
    string | null
  >(null);
  const [openPathDropdown, setOpenPathDropdown] = useState<
    'project' | 'task' | 'subtask' | null
  >(null);

  // Lottery / slot-machine reel state for hovering choices in the split board view
  const [[reelState, reelDirection], setReelTuple] = useState<
    [{ key: string; text: string } | null, number]
  >([null, 1]);
  const lastOrderRef = useRef<number>(0);

  const { dayName, formattedDate } = formatKansoDate(new Date());
  const displayName = user.name || user.username || user.email.split('@')[0];
  const effectiveNameLen = getEffectiveNameLength(displayName);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440
  );

  useEffect(() => {
    const handleResize = () => setViewportWidth(window.innerWidth);
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Close spread automatically when entering working mode
  useEffect(() => {
    if (isWorkingMode) {
      setBoardsSpreadOpen(false);
      setInspectingBoardId(null);
      setHighlightPickerOpen(false);
      setDragMode(false);
    } else {
      setOpenPathDropdown(null);
    }
  }, [isWorkingMode]);

  useEffect(() => {
    if (inspectingBoardId !== null) {
      setDragMode(false);
    }
  }, [inspectingBoardId]);

  useEffect(() => {
    if (!highlightPickerOpen && !dragMode) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (highlightPickerOpen) {
        setHighlightPickerOpen(false);
      } else if (dragMode) {
        setDragMode(false);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [highlightPickerOpen, dragMode]);

  useEffect(() => {
    setOpenPathDropdown(null);
  }, [activeProject?.id, activeTask?.id, activeSubtask?.id]);

  async function handleToggleTaskDone(task: Task) {
    const nextCompleted = !task.completed;
    await api.updateTask(task.id, { completed: nextCompleted });
    const subsToUpdate = task.subtasks.filter(
      (s) => s.completed !== nextCompleted
    );
    if (subsToUpdate.length > 0) {
      await Promise.all(
        subsToUpdate.map((s) =>
          api.updateSubtask(s.id, { completed: nextCompleted })
        )
      );
    }
    await onRefresh();
  }

  async function handleToggleSubtaskDone(subtask: Subtask) {
    await api.updateSubtask(subtask.id, { completed: !subtask.completed });
    await onRefresh();
  }

  async function handleToggleBoardHighlight(board: TaskBoard) {
    const key = `board-${board.id}`;
    if (togglingHighlightKey === key) return;
    setTogglingHighlightKey(key);
    try {
      await api.updateBoard(board.id, { highlighted: !board.highlighted });
      await onRefresh();
    } finally {
      setTogglingHighlightKey(null);
    }
  }

  async function handleToggleProjectHighlight(project: Project) {
    const key = `project-${project.id}`;
    if (togglingHighlightKey === key) return;
    setTogglingHighlightKey(key);
    try {
      await api.updateProject(project.id, {
        highlighted: !project.highlighted,
      });
      await onRefresh();
    } finally {
      setTogglingHighlightKey(null);
    }
  }

  const highlightedGroups = boards
    .map((board) => ({
      board,
      isBoardHighlighted: Boolean(board.highlighted),
      projects: board.projects.filter((p) => Boolean(p.highlighted)),
    }))
    .filter((group) => group.isBoardHighlighted || group.projects.length > 0);
  const totalHighlighted = highlightedGroups.reduce(
    (sum, group) =>
      sum + (group.isBoardHighlighted ? 1 : 0) + group.projects.length,
    0
  );

  function getBoardSize(board: TaskBoard): CardSize {
    return localBoardSizes[board.id] ?? board.card_size ?? 'md';
  }

  function getProjectSize(project: Project): CardSize {
    return localProjectSizes[project.id] ?? project.card_size ?? 'md';
  }

  async function handleChangeBoardSize(board: TaskBoard, next: CardSize) {
    if (getBoardSize(board) === next) return;
    setLocalBoardSizes((prev) => ({ ...prev, [board.id]: next }));
    try {
      await api.updateBoard(board.id, { card_size: next });
      await onRefresh();
    } catch (err) {
      console.error('Failed to update board size:', err);
    }
  }

  async function handleChangeProjectSize(project: Project, next: CardSize) {
    if (getProjectSize(project) === next) return;
    setLocalProjectSizes((prev) => ({ ...prev, [project.id]: next }));
    try {
      await api.updateProject(project.id, { card_size: next });
      await onRefresh();
    } catch (err) {
      console.error('Failed to update project size:', err);
    }
  }

  function getBoardHomePos(
    board: TaskBoard,
    defaultSlot: { x: number; y: number }
  ): { x: number; y: number } {
    if (Object.prototype.hasOwnProperty.call(localHomePositions, board.id)) {
      return localHomePositions[board.id] ?? defaultSlot;
    }
    if (typeof board.home_x === 'number' && typeof board.home_y === 'number') {
      return { x: board.home_x, y: board.home_y };
    }
    return defaultSlot;
  }

  function getBoardSpotlightPos(board: TaskBoard): { x: number; y: number } {
    if (
      Object.prototype.hasOwnProperty.call(localSpotlightPositions, board.id)
    ) {
      return localSpotlightPositions[board.id] ?? { x: 0, y: 0 };
    }
    if (
      typeof board.spotlight_x === 'number' &&
      typeof board.spotlight_y === 'number'
    ) {
      return { x: board.spotlight_x, y: board.spotlight_y };
    }
    return { x: 0, y: 0 };
  }

  async function handleCommitHomePosition(
    boardId: number,
    nextX: number,
    nextY: number
  ) {
    setLocalHomePositions((prev) => ({
      ...prev,
      [boardId]: { x: nextX, y: nextY },
    }));
    try {
      await api.updateBoard(boardId, { home_x: nextX, home_y: nextY });
      await onRefresh();
    } catch (err) {
      console.error('Failed to save board position:', err);
    }
  }

  async function handleCommitSpotlightPosition(
    boardId: number,
    nextX: number,
    nextY: number
  ) {
    setLocalSpotlightPositions((prev) => ({
      ...prev,
      [boardId]: { x: nextX, y: nextY },
    }));
    try {
      await api.updateBoard(boardId, {
        spotlight_x: nextX,
        spotlight_y: nextY,
      });
      await onRefresh();
    } catch (err) {
      console.error('Failed to save spotlight position:', err);
    }
  }

  const hasCustomPositions = boards.some((board) => {
    const hasHome = Object.prototype.hasOwnProperty.call(
      localHomePositions,
      board.id
    )
      ? localHomePositions[board.id] !== null
      : typeof board.home_x === 'number' && typeof board.home_y === 'number';
    const hasSpotlight = Object.prototype.hasOwnProperty.call(
      localSpotlightPositions,
      board.id
    )
      ? localSpotlightPositions[board.id] !== null
      : typeof board.spotlight_x === 'number' &&
        typeof board.spotlight_y === 'number';
    return hasHome || hasSpotlight;
  });

  async function handleResetPositions() {
    if (resettingPositions) return;
    setResettingPositions(true);
    const cleared: Record<number, null> = {};
    for (const b of boards) {
      cleared[b.id] = null;
    }
    setLocalHomePositions(cleared);
    setLocalSpotlightPositions(cleared);
    try {
      await Promise.all(
        boards.map((b) =>
          api.updateBoard(b.id, {
            home_x: null,
            home_y: null,
            spotlight_x: null,
            spotlight_y: null,
          })
        )
      );
      await onRefresh();
      setLocalHomePositions({});
      setLocalSpotlightPositions({});
    } catch (err) {
      console.error('Failed to reset board positions:', err);
    } finally {
      setResettingPositions(false);
    }
  }

  // Reset slot-machine reel whenever switching inspected boards
  useEffect(() => {
    lastOrderRef.current = 0;
    setReelTuple([null, 1]);
  }, [inspectingBoardId]);

  function triggerReel(key: string, text: string, orderIndex: number) {
    setReelTuple(([prev]) => {
      if (prev?.key === key) return [prev, 1];
      const dir = orderIndex >= lastOrderRef.current ? 1 : -1;
      lastOrderRef.current = orderIndex;
      return [{ key, text }, dir];
    });
  }

  function clearReel() {
    setReelTuple(([prev]) => (prev === null ? [null, 1] : [null, -1]));
  }

  const inspectingBoard =
    boards.find((b) => b.id === inspectingBoardId) || null;

  const isTargetCompleted = activeSubtask
    ? activeSubtask.completed
    : activeTask
      ? activeTask.completed
      : false;

  // Build deterministic sequential hover indices for vertical reel direction
  let runningOrder = 0;
  const projectOrderMap = new Map<number, number>();
  const taskOrderMap = new Map<number, number>();
  const subtaskOrderMap = new Map<number, number>();
  if (inspectingBoard) {
    for (const proj of inspectingBoard.projects) {
      projectOrderMap.set(proj.id, ++runningOrder);
      for (const task of proj.tasks) {
        taskOrderMap.set(task.id, ++runningOrder);
        for (const sub of task.subtasks) {
          subtaskOrderMap.set(sub.id, ++runningOrder);
        }
      }
    }
  }

  return (
    <div
      ref={canvasRef}
      className="relative flex flex-col items-center justify-center min-h-[calc(100vh-96px)] px-6 py-10 overflow-hidden"
    >
      {!isWorkingMode && !inspectingBoard && boards.length > 0 && (
        <div className="absolute top-5 right-6 sm:top-7 sm:right-10 z-30 flex items-center gap-2">
          <AnimatePresence>
            {dragMode && hasCustomPositions && (
              <motion.button
                key="reset-positions-btn"
                type="button"
                initial={{ opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 8 }}
                disabled={resettingPositions}
                onClick={() => void handleResetPositions()}
                title="Reset all board positions to default"
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] hover:border-white/35 hover:text-white px-3.5 py-2 text-xs font-medium text-zinc-300 backdrop-blur-xl transition disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </motion.button>
            )}
          </AnimatePresence>
          <button
            type="button"
            onClick={() => setDragMode((prev) => !prev)}
            aria-pressed={dragMode}
            title={
              dragMode
                ? 'Exit Drag Mode'
                : 'Drag and throw task boards to reposition them'
            }
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium backdrop-blur-xl transition-all ${
              dragMode
                ? 'border-white/60 bg-white text-[#0A0A0C] shadow-[0_0_24px_rgba(255,255,255,0.28)]'
                : 'border-white/15 bg-white/[0.04] text-zinc-400 hover:border-white/35 hover:text-white'
            }`}
          >
            <Move className="w-3.5 h-3.5" />
            <span>{dragMode ? 'Done dragging' : 'Drag mode'}</span>
          </button>
        </div>
      )}

      {isWorkingMode && (
        <button
          type="button"
          onClick={() => {
            setBoardsSpreadOpen(false);
            setInspectingBoardId(null);
            onExitWorkingMode();
          }}
          title="Back to main Home page"
          aria-label="Back to main Home page"
          className="absolute top-5 right-6 sm:top-7 sm:right-10 z-30 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/[0.04] hover:border-white/40 hover:text-white text-zinc-400 transition"
        >
          <X className="w-4 h-4" />
        </button>
      )}
      <AnimatePresence mode="wait">
        {!isWorkingMode && !inspectingBoard ? (
          <motion.div
            key="home-idle"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="relative w-full max-w-5xl flex flex-col items-center justify-center min-h-[540px]"
          >
            {/* Stage 1: Centered Greeting + Circular Expandable PLAY Trigger */}
            <div className="relative z-20 text-center flex flex-col items-center">
              {/* Glowing Minimal Emblem */}
              <div
                aria-hidden="true"
                className="mb-3 flex items-center justify-center drop-shadow-[0_0_14px_rgba(255,255,255,0.75)]"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                  <rect x="4" y="4" width="4.5" height="7" rx="1" fill="#FFFFFF" />
                  <rect x="10.5" y="4" width="3.5" height="12" rx="1" fill="#FFFFFF" />
                  <rect x="16" y="7" width="4" height="5" rx="1" fill="#FFFFFF" />
                  <circle cx="6.2" cy="15.5" r="1.7" fill="#FFFFFF" />
                  <circle cx="17.8" cy="16.5" r="1.4" fill="#FFFFFF" />
                </svg>
              </div>

              <p className="text-[11px] font-mono tracking-[0.22em] uppercase text-zinc-500">
                {dayName} // {formattedDate}
              </p>

              <p className="mt-2.5 text-sm sm:text-base text-zinc-400 font-medium tracking-wide">
                —Make it yours
              </p>

              {/* Six subtle dots */}
              <div
                aria-hidden="true"
                className="mt-2 mb-3 flex items-center justify-center gap-1.5"
              >
                {Array.from({ length: 6 }).map((_, i) => (
                  <span
                    key={i}
                    className="h-1 w-1 rounded-full bg-zinc-500/80"
                  />
                ))}
              </div>

              <h1
                className={`font-bold tracking-[-0.04em] leading-[1.03] text-white inline-flex items-center justify-center ${
                  effectiveNameLen > 13
                    ? 'text-3xl sm:text-5xl'
                    : effectiveNameLen > 9
                      ? 'text-4xl sm:text-6xl'
                      : 'text-5xl sm:text-7xl'
                }`}
              >
                <span>Hello, {displayName}</span>
                <span
                  aria-hidden="true"
                  className={`inline-block w-[3px] sm:w-[4px] bg-white rounded-[1px] shadow-[0_0_12px_rgba(255,255,255,0.9)] animate-kanso-caret ml-2.5 shrink-0 ${
                    effectiveNameLen > 13
                      ? 'h-8 sm:h-11'
                      : effectiveNameLen > 9
                        ? 'h-9 sm:h-12'
                        : 'h-10 sm:h-14'
                  }`}
                />
              </h1>

              {/* Circular Expandable PLAY Button [hover: start working out] */}
              <div className="mt-9">
                <button
                  type="button"
                  onClick={() => {
                    setInspectingBoardId(null);
                    setBoardsSpreadOpen((prev) => !prev);
                  }}
                  aria-expanded={boardsSpreadOpen}
                  aria-label="start working out"
                  className="group relative inline-flex items-center justify-center gap-0 hover:gap-3 rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-100 h-14 min-w-[3.5rem] px-5 font-semibold shadow-[0_0_40px_rgba(255,255,255,0.2)] transition-all duration-300"
                >
                  {boardsSpreadOpen ? (
                    <X className="w-5 h-5 shrink-0" />
                  ) : (
                    <Play className="w-5 h-5 fill-[#0A0A0C] shrink-0" />
                  )}
                  <span className="max-w-0 overflow-hidden whitespace-nowrap text-sm font-bold tracking-tight opacity-0 group-hover:max-w-[180px] group-hover:opacity-100 transition-all duration-300">
                    {boardsSpreadOpen
                      ? boards.length === 0
                        ? 'close'
                        : 'close boards'
                      : 'start working out'}
                  </span>
                </button>
              </div>

              {/* Idle Home Spotlight: Quick access to Highlighted Boards & Projects */}
              <AnimatePresence>
                {!boardsSpreadOpen && boards.length > 0 && (
                  <motion.div
                    key="home-highlights-spotlight"
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                    className="mt-8 w-full max-w-3xl flex flex-col items-center"
                  >
                    {totalHighlighted > 0 ? (
                      <>
                        <div className="mb-3 flex items-center gap-2.5">
                          <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.22em] text-zinc-500">
                            <Sparkles className="w-3 h-3 text-zinc-400" />
                            <span>Highlighted</span>
                          </span>
                          <span
                            aria-hidden="true"
                            className="h-1 w-1 rounded-full bg-zinc-700"
                          />
                          <button
                            type="button"
                            onClick={() => setHighlightPickerOpen(true)}
                            className="text-[11px] font-medium text-zinc-400 hover:text-white transition"
                          >
                            Manage
                          </button>
                        </div>

                        <div className="flex flex-wrap items-start justify-center gap-3 w-full">
                          {highlightedGroups.map(
                            ({ board, isBoardHighlighted, projects }, idx) => {
                              const projCount = board.projects.length;
                              const spotPos = getBoardSpotlightPos(board);
                              const boardSize = getBoardSize(board);
                              const spotSizeClasses =
                                boardSize === 'sm'
                                  ? 'min-w-[185px] max-w-[240px] px-3 py-2'
                                  : boardSize === 'lg'
                                    ? 'min-w-[290px] max-w-[400px] px-4 py-3.5'
                                    : 'min-w-[230px] max-w-[320px] px-3.5 py-2.5';
                              return (
                                <FloatingBoardCard
                                  key={`hl-group-${board.id}`}
                                  targetX={spotPos.x}
                                  targetY={spotPos.y}
                                  index={idx}
                                  dragMode={dragMode}
                                  canvasRef={canvasRef}
                                  size={boardSize}
                                  accentColor={board.color}
                                  onChangeSize={(next) =>
                                    void handleChangeBoardSize(board, next)
                                  }
                                  onCommitPosition={(nx, ny) =>
                                    void handleCommitSpotlightPosition(
                                      board.id,
                                      nx,
                                      ny
                                    )
                                  }
                                  style={{
                                    borderColor: isBoardHighlighted
                                      ? `${board.color}65`
                                      : `${board.color}42`,
                                    boxShadow: isBoardHighlighted
                                      ? `0 12px 32px -12px rgba(0,0,0,0.85), 0 0 26px -10px ${board.color}55`
                                      : `0 12px 32px -12px rgba(0,0,0,0.85), 0 0 20px -12px ${board.color}38`,
                                  }}
                                  className={`${spotSizeClasses} rounded-2xl border bg-[#121216]/90 backdrop-blur-xl text-left transition-all`}
                                >
                                  {/* Task Board Header */}
                                  <div className="group/hl-board flex items-center justify-between gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setInspectingBoardId(board.id)
                                      }
                                      className="flex-1 min-w-0 inline-flex items-center gap-2.5 text-left"
                                    >
                                      {isBoardHighlighted ? (
                                        <span
                                          className="flex h-5 w-5 items-center justify-center rounded-full shrink-0"
                                          style={{
                                            backgroundColor: `${board.color}20`,
                                          }}
                                        >
                                          <Sparkles
                                            className="w-3 h-3"
                                            style={{ color: board.color }}
                                          />
                                        </span>
                                      ) : (
                                        <span
                                          className="h-2.5 w-2.5 rounded-full shrink-0 ml-1"
                                          style={{
                                            backgroundColor: board.color,
                                            boxShadow: `0 0 8px ${board.color}85`,
                                          }}
                                        />
                                      )}
                                      <span className="min-w-0 flex flex-col">
                                        <span
                                          className={`font-semibold text-white leading-tight truncate ${
                                            boardSize === 'sm'
                                              ? 'text-[11px]'
                                              : boardSize === 'lg'
                                                ? 'text-sm'
                                                : 'text-xs'
                                          }`}
                                        >
                                          {board.name}
                                        </span>
                                        {projects.length === 0 && (
                                          <span className="text-[10px] font-mono text-zinc-500 leading-tight mt-0.5">
                                            Board · {projCount}{' '}
                                            {projCount === 1
                                              ? 'project'
                                              : 'projects'}
                                          </span>
                                        )}
                                      </span>
                                      <ArrowRight className="w-3.5 h-3.5 text-zinc-500 group-hover/hl-board:text-white group-hover/hl-board:translate-x-0.5 transition ml-auto shrink-0" />
                                    </button>

                                    {isBoardHighlighted && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleToggleBoardHighlight(
                                            board
                                          );
                                        }}
                                        disabled={
                                          togglingHighlightKey ===
                                          `board-${board.id}`
                                        }
                                        title={`Remove ${board.name} from highlights`}
                                        aria-label={`Remove ${board.name} from highlights`}
                                        className="rounded-lg p-1 text-zinc-600 opacity-0 group-hover/hl-board:opacity-100 hover:bg-white/10 hover:text-zinc-200 transition shrink-0"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>

                                  {/* Highlighted Projects grouped under this Task Board */}
                                  {projects.length > 0 && (
                                    <div className="mt-2.5 pt-2 border-t border-white/[0.07] space-y-1.5">
                                      {projects.map((project) => {
                                        const defaultTask =
                                          project.tasks.find(
                                            (t) => !t.completed
                                          ) ||
                                          project.tasks[0] ||
                                          null;
                                        const openTasks = project.tasks.filter(
                                          (t) => !t.completed
                                        ).length;
                                        const projSize =
                                          getProjectSize(project);

                                        return (
                                          <div
                                            key={`hl-project-${project.id}`}
                                            className={`group/hl-proj flex items-center gap-1 rounded-xl border border-white/[0.06] bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.07] pl-2.5 pr-1.5 transition ${
                                              projSize === 'sm'
                                                ? 'py-1'
                                                : projSize === 'lg'
                                                  ? 'py-2.5'
                                                  : 'py-1.5'
                                            }`}
                                          >
                                            <button
                                              type="button"
                                              onClick={() => {
                                                if (defaultTask) {
                                                  onChooseFocusForWork({
                                                    boardId: board.id,
                                                    projectId: project.id,
                                                    taskId: defaultTask.id,
                                                    subtaskId: null,
                                                  });
                                                } else {
                                                  setInspectingBoardId(
                                                    board.id
                                                  );
                                                }
                                              }}
                                              className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left"
                                            >
                                              <span className="inline-flex items-center gap-1.5 min-w-0">
                                                <Sparkles
                                                  className="w-2.5 h-2.5 shrink-0"
                                                  style={{
                                                    color: board.color,
                                                  }}
                                                />
                                                <span
                                                  className={`text-zinc-200 group-hover/hl-proj:text-white truncate ${
                                                    projSize === 'sm'
                                                      ? 'text-[11px] font-medium'
                                                      : projSize === 'lg'
                                                        ? 'text-sm font-semibold'
                                                        : 'text-xs font-medium'
                                                  }`}
                                                >
                                                  {project.name}
                                                </span>
                                              </span>
                                              <span className="inline-flex items-center gap-1.5 shrink-0">
                                                <span className="rounded-full border border-white/10 bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-mono text-zinc-400">
                                                  {openTasks} left
                                                </span>
                                                <Play className="w-2.5 h-2.5 text-zinc-500 group-hover/hl-proj:text-white fill-current transition" />
                                              </span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                void handleToggleProjectHighlight(
                                                  project
                                                );
                                              }}
                                              disabled={
                                                togglingHighlightKey ===
                                                `project-${project.id}`
                                              }
                                              title={`Remove ${project.name} from highlights`}
                                              aria-label={`Remove ${project.name} from highlights`}
                                              className="rounded-md p-1 text-zinc-600 opacity-0 group-hover/hl-proj:opacity-100 hover:bg-white/10 hover:text-zinc-200 transition shrink-0"
                                            >
                                              <X className="w-2.5 h-2.5" />
                                            </button>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </FloatingBoardCard>
                              );
                            }
                          )}
                        </div>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setHighlightPickerOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.025] hover:border-white/25 hover:bg-white/[0.06] px-3.5 py-1.5 text-[11px] font-medium text-zinc-500 hover:text-zinc-200 transition"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Highlight boards or projects</span>
                      </button>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Stage 2A: Radial Spread of Task Boards OR Empty Taskboard Prompt */}
            <AnimatePresence>
              {boardsSpreadOpen && boards.length === 0 ? (
                <motion.div
                  initial={{ opacity: 0, y: 16, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.96 }}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  className="relative z-20 mt-8 w-full max-w-md rounded-3xl border border-white/15 bg-[#121216]/95 backdrop-blur-xl p-6 text-center shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
                >
                  <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-2xl border border-white/15 bg-white/[0.06]">
                    <Layers className="w-4 h-4 text-zinc-200" />
                  </div>
                  <h2 className="text-base font-semibold tracking-wide text-white">
                    No task boards yet—
                  </h2>
                  <div
                    aria-hidden="true"
                    className="mt-2 mb-3 flex items-center justify-center gap-1.5"
                  >
                    {Array.from({ length: 6 }).map((_, i) => (
                      <span
                        key={i}
                        className="h-1 w-1 rounded-full bg-zinc-500/80"
                      />
                    ))}
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Create a task board in Task Management to organize your
                    projects and focus sessions.
                  </p>
                  <button
                    type="button"
                    onClick={onGoToTaskManagement}
                    className="mt-5 inline-flex items-center gap-2 rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 px-5 py-2.5 text-xs font-semibold transition"
                  >
                    <span>Add Task Board</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </motion.div>
              ) : boardsSpreadOpen ? (
                <>
                  {/* Desktop radial spread */}
                  <div className="hidden lg:block pointer-events-none absolute inset-0 z-10">
                    {boards.slice(0, 5).map((board, idx, list) => {
                      const slot = getRadialSlot(
                        idx,
                        list.length,
                        effectiveNameLen,
                        viewportWidth
                      );
                      const targetPos = getBoardHomePos(board, slot);
                      const boardSize = getBoardSize(board);
                      const radialGeom =
                        boardSize === 'sm'
                          ? {
                              widthClass: 'w-44 p-3',
                              marginLeft: '-88px',
                              marginTop: '-42px',
                              titleClass: 'text-xs',
                              pillClass: 'px-2 py-0.5 text-[10px]',
                            }
                          : boardSize === 'lg'
                            ? {
                                widthClass: 'w-72 p-5',
                                marginLeft: '-144px',
                                marginTop: '-66px',
                                titleClass: 'text-base',
                                pillClass: 'px-3 py-1 text-xs',
                              }
                            : {
                                widthClass: 'w-56 p-4',
                                marginLeft: '-112px',
                                marginTop: '-52px',
                                titleClass: 'text-sm',
                                pillClass: 'px-2.5 py-0.5 text-[11px]',
                              };
                      const projectLabel = `${board.projects.length} ${
                        board.projects.length === 1 ? 'project' : 'projects'
                      }`;
                      const isHovered = hoveredBoardId === board.id;
                      const isHighlighted = Boolean(board.highlighted);

                      return (
                        <FloatingBoardCard
                          key={board.id}
                          targetX={targetPos.x}
                          targetY={targetPos.y}
                          radialOrigin
                          index={idx}
                          dragMode={dragMode}
                          canvasRef={canvasRef}
                          size={boardSize}
                          accentColor={board.color}
                          onChangeSize={(next) =>
                            void handleChangeBoardSize(board, next)
                          }
                          onCommitPosition={(nx, ny) =>
                            void handleCommitHomePosition(board.id, nx, ny)
                          }
                          tether={{
                            color: board.color,
                            isHovered,
                            isHighlighted,
                            delay: idx * 0.04,
                          }}
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setHoveredBoardId(null);
                            setInspectingBoardId(board.id);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setHoveredBoardId(null);
                              setInspectingBoardId(board.id);
                            }
                          }}
                          onMouseEnter={() => setHoveredBoardId(board.id)}
                          onMouseLeave={() =>
                            setHoveredBoardId((prev) =>
                              prev === board.id ? null : prev
                            )
                          }
                          style={{
                            left: '50%',
                            top: '50%',
                            marginLeft: radialGeom.marginLeft,
                            marginTop: radialGeom.marginTop,
                            borderColor: isHovered
                              ? `${board.color}90`
                              : isHighlighted
                                ? `${board.color}80`
                                : `${board.color}38`,
                            boxShadow: isHighlighted
                              ? `0 20px 60px rgba(0,0,0,0.75), 0 0 30px -8px ${board.color}55`
                              : '0 20px 60px rgba(0,0,0,0.75)',
                          }}
                          className={`group/board pointer-events-auto absolute ${radialGeom.widthClass} cursor-pointer rounded-2xl border bg-[#121216]/95 hover:bg-[#191920] text-left backdrop-blur-xl transition-all`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{
                                backgroundColor: board.color,
                                boxShadow: `0 0 6px ${board.color}60`,
                              }}
                            />
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-mono text-zinc-500">
                                {projectLabel}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleBoardHighlight(board);
                                }}
                                disabled={
                                  togglingHighlightKey === `board-${board.id}`
                                }
                                title={
                                  isHighlighted
                                    ? 'Remove board highlight'
                                    : 'Highlight board on Home'
                                }
                                aria-label={
                                  isHighlighted
                                    ? `Remove highlight from ${board.name}`
                                    : `Highlight ${board.name}`
                                }
                                className={`rounded-md p-1 transition ${
                                  isHighlighted
                                    ? 'opacity-100'
                                    : 'opacity-0 group-hover/board:opacity-100 text-zinc-500 hover:text-white'
                                } hover:bg-white/10`}
                                style={
                                  isHighlighted
                                    ? { color: board.color }
                                    : undefined
                                }
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <p
                            className={`${radialGeom.titleClass} font-bold text-white truncate`}
                          >
                            {board.name}
                          </p>
                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            {board.projects.length > 0 ? (
                              board.projects.map((proj) => {
                                const isProjHighlighted = Boolean(
                                  proj.highlighted
                                );
                                return (
                                  <span
                                    key={proj.id}
                                    style={
                                      isProjHighlighted
                                        ? {
                                            borderColor: `${board.color}65`,
                                            backgroundColor: `${board.color}1C`,
                                          }
                                        : undefined
                                    }
                                    className={`inline-flex items-center gap-1 max-w-full truncate rounded-full border ${radialGeom.pillClass} ${
                                      isProjHighlighted
                                        ? 'text-white font-medium'
                                        : 'border-white/10 bg-white/[0.06] text-zinc-300'
                                    }`}
                                  >
                                    {isProjHighlighted && (
                                      <Sparkles
                                        className="w-2.5 h-2.5 shrink-0"
                                        style={{ color: board.color }}
                                      />
                                    )}
                                    <span className="truncate">{proj.name}</span>
                                  </span>
                                );
                              })
                            ) : (
                              <span className="rounded-full border border-white/[0.06] bg-white/[0.03] px-2.5 py-0.5 text-[11px] text-zinc-500">
                                No projects yet
                              </span>
                            )}
                          </div>
                        </FloatingBoardCard>
                      );
                    })}
                  </div>

                  {/* Tablet / Mobile responsive grid below center */}
                  <motion.div
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 12 }}
                    className="lg:hidden relative z-20 mt-8 w-full max-w-md grid grid-cols-1 sm:grid-cols-2 gap-3"
                  >
                    {boards.slice(0, 5).map((board) => {
                      const projectLabel = `${board.projects.length} ${
                        board.projects.length === 1 ? 'project' : 'projects'
                      }`;
                      const isHighlighted = Boolean(board.highlighted);
                      const boardSize = getBoardSize(board);
                      const radialGeom =
                        boardSize === 'sm'
                          ? {
                              titleClass: 'text-xs',
                              pillClass: 'px-2 py-0.5 text-[10px]',
                            }
                          : boardSize === 'lg'
                            ? {
                                titleClass: 'text-base',
                                pillClass: 'px-3 py-1 text-xs',
                              }
                            : {
                                titleClass: 'text-sm',
                                pillClass: 'px-2.5 py-0.5 text-[11px]',
                              };
                      return (
                        <div
                          key={board.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => setInspectingBoardId(board.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setInspectingBoardId(board.id);
                            }
                          }}
                          style={{
                            borderColor: isHighlighted
                              ? `${board.color}80`
                              : `${board.color}38`,
                            boxShadow: isHighlighted
                              ? `0 0 24px -8px ${board.color}50`
                              : undefined,
                          }}
                          className={`cursor-pointer rounded-2xl border bg-[#121216]/95 hover:!border-white/40 text-left transition ${
                            boardSize === 'sm'
                              ? 'p-3'
                              : boardSize === 'lg'
                                ? 'sm:col-span-2 p-5'
                                : 'p-4'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{
                                backgroundColor: board.color,
                                boxShadow: `0 0 6px ${board.color}60`,
                              }}
                            />
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-mono text-zinc-500">
                                {projectLabel}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleBoardHighlight(board);
                                }}
                                disabled={
                                  togglingHighlightKey === `board-${board.id}`
                                }
                                title={
                                  isHighlighted
                                    ? 'Remove board highlight'
                                    : 'Highlight board on Home'
                                }
                                aria-label={
                                  isHighlighted
                                    ? `Remove highlight from ${board.name}`
                                    : `Highlight ${board.name}`
                                }
                                className="rounded-md p-1 text-zinc-500 hover:bg-white/10 hover:text-white transition"
                                style={
                                  isHighlighted
                                    ? { color: board.color }
                                    : undefined
                                }
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <p
                            className={`${radialGeom.titleClass} font-bold text-white truncate`}
                          >
                            {board.name}
                          </p>
                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            {board.projects.length > 0 ? (
                              board.projects.map((proj) => {
                                const isProjHighlighted = Boolean(
                                  proj.highlighted
                                );
                                return (
                                  <span
                                    key={proj.id}
                                    style={
                                      isProjHighlighted
                                        ? {
                                            borderColor: `${board.color}65`,
                                            backgroundColor: `${board.color}1C`,
                                          }
                                        : undefined
                                    }
                                    className={`inline-flex items-center gap-1 max-w-full truncate rounded-full border ${radialGeom.pillClass} ${
                                      isProjHighlighted
                                        ? 'text-white font-medium'
                                        : 'border-white/10 bg-white/[0.06] text-zinc-300'
                                    }`}
                                  >
                                    {isProjHighlighted && (
                                      <Sparkles
                                        className="w-2.5 h-2.5 shrink-0"
                                        style={{ color: board.color }}
                                      />
                                    )}
                                    <span className="truncate">{proj.name}</span>
                                  </span>
                                );
                              })
                            ) : (
                              <span className="rounded-full border border-white/[0.06] bg-white/[0.03] px-2.5 py-0.5 text-[11px] text-zinc-500">
                                No projects yet
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </motion.div>
                </>
              ) : null}
            </AnimatePresence>
          </motion.div>
        ) : !isWorkingMode && inspectingBoard ? (
          /* Stage 2B: Smooth Split View — Left: Task Board & Project HUD Cards | Right: "What are we working on—" + HUD Caret Reel */
          <motion.div
            key={`home-board-${inspectingBoard.id}`}
            initial={{ opacity: 0, y: 18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -18, scale: 0.98 }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start py-4"
          >
            {/* Left Side: Task Board + Prominent Project Boxes */}
            <div className="lg:col-span-7 space-y-6">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      clearReel();
                      setInspectingBoardId(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] hover:border-white/35 px-3.5 py-1.5 text-xs font-medium text-zinc-300 hover:text-white transition shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>All boards</span>
                  </button>

                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="h-3 w-3 rounded-full shrink-0"
                      style={{
                        backgroundColor: inspectingBoard.color,
                        boxShadow: `0 0 7px ${inspectingBoard.color}60`,
                      }}
                    />
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-[-0.03em] text-white truncate">
                      {inspectingBoard.name}
                    </h2>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div
                    role="group"
                    aria-label="Board card size"
                    className="inline-flex items-center gap-0.5 rounded-full border border-white/15 bg-white/[0.04] p-0.5"
                  >
                    {(['sm', 'md', 'lg'] as const).map((opt) => {
                      const active = getBoardSize(inspectingBoard) === opt;
                      const label =
                        opt === 'sm' ? 'S' : opt === 'md' ? 'M' : 'L';
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            void handleChangeBoardSize(inspectingBoard, opt)
                          }
                          style={
                            active
                              ? {
                                  backgroundColor: inspectingBoard.color,
                                  color: '#0A0A0C',
                                }
                              : undefined
                          }
                          title={`Set board size to ${label}`}
                          className={`h-6 min-w-[24px] rounded-full px-2 text-[10px] font-mono font-bold transition ${
                            active
                              ? ''
                              : 'text-zinc-400 hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      void handleToggleBoardHighlight(inspectingBoard)
                    }
                    disabled={
                      togglingHighlightKey === `board-${inspectingBoard.id}`
                    }
                    style={
                      inspectingBoard.highlighted
                        ? {
                            borderColor: `${inspectingBoard.color}70`,
                            backgroundColor: `${inspectingBoard.color}1A`,
                            color: inspectingBoard.color,
                          }
                        : undefined
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition shrink-0 ${
                      inspectingBoard.highlighted
                        ? ''
                        : 'border-white/15 bg-white/[0.04] text-zinc-400 hover:border-white/35 hover:text-white'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {inspectingBoard.highlighted
                        ? 'Highlighted'
                        : 'Highlight'}
                    </span>
                  </button>
                </div>
              </div>

              {inspectingBoard.projects.length === 0 ? (
                <div className="rounded-3xl border border-dashed border-white/15 bg-white/[0.02] p-10 text-center">
                  <p className="text-sm text-zinc-400 mb-4">
                    No projects inside{' '}
                    <strong className="text-white">
                      {inspectingBoard.name}
                    </strong>{' '}
                    yet.
                  </p>
                  <button
                    type="button"
                    onClick={onGoToTaskManagement}
                    className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 px-5 py-2 text-xs font-semibold transition"
                  >
                    Add in Task Management
                  </button>
                </div>
              ) : (
                <div
                  onMouseLeave={clearReel}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-4"
                >
                  {inspectingBoard.projects.map((project) => {
                    const projectOrder = projectOrderMap.get(project.id) ?? 1;
                    const defaultTask =
                      project.tasks.find((t) => !t.completed) ||
                      project.tasks[0] ||
                      null;

                    const isProjectHighlighted = Boolean(project.highlighted);
                    const projectSize = getProjectSize(project);
                    const projectBoxSizeClass =
                      projectSize === 'sm'
                        ? 'p-4'
                        : projectSize === 'lg'
                          ? 'sm:col-span-2 p-6 sm:p-7'
                          : 'p-5 sm:p-6';
                    const projectTitleSizeClass =
                      projectSize === 'sm'
                        ? 'text-lg'
                        : projectSize === 'lg'
                          ? 'text-2xl sm:text-3xl'
                          : 'text-xl sm:text-2xl';

                    return (
                      <div
                        key={project.id}
                        onMouseEnter={() =>
                          triggerReel(
                            `proj-${project.id}`,
                            project.name,
                            projectOrder
                          )
                        }
                        style={{
                          borderColor: isProjectHighlighted
                            ? `${inspectingBoard.color}80`
                            : `${inspectingBoard.color}30`,
                          boxShadow: isProjectHighlighted
                            ? `0 20px 60px rgba(0,0,0,0.45), 0 0 34px -10px ${inspectingBoard.color}55`
                            : '0 20px 60px rgba(0,0,0,0.45)',
                        }}
                        className={`group/box rounded-3xl border hover:!border-white/35 ${projectBoxSizeClass} transition-all flex flex-col justify-between ${
                          isProjectHighlighted
                            ? 'bg-white/[0.06] hover:bg-white/[0.075]'
                            : 'bg-white/[0.035] hover:bg-white/[0.05]'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-3.5">
                            <div
                              className={`h-1.5 rounded-full transition-all duration-300 ${
                                isProjectHighlighted
                                  ? 'w-14 group-hover/box:w-20'
                                  : 'w-10 group-hover/box:w-16'
                              }`}
                              style={{ backgroundColor: inspectingBoard.color }}
                            />
                            <div className="flex items-center gap-1.5">
                              <div
                                role="group"
                                aria-label={`${project.name} size`}
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.03] p-0.5 opacity-70 group-hover/box:opacity-100 transition"
                              >
                                {(['sm', 'md', 'lg'] as const).map((opt) => {
                                  const active = projectSize === opt;
                                  const label =
                                    opt === 'sm'
                                      ? 'S'
                                      : opt === 'md'
                                        ? 'M'
                                        : 'L';
                                  return (
                                    <button
                                      key={opt}
                                      type="button"
                                      onClick={() =>
                                        void handleChangeProjectSize(
                                          project,
                                          opt
                                        )
                                      }
                                      style={
                                        active
                                          ? {
                                              backgroundColor:
                                                inspectingBoard.color,
                                              color: '#0A0A0C',
                                            }
                                          : undefined
                                      }
                                      title={`Set ${project.name} size to ${label}`}
                                      className={`h-5 min-w-[20px] rounded-full px-1.5 text-[10px] font-mono font-bold transition ${
                                        active
                                          ? ''
                                          : 'text-zinc-500 hover:text-white'
                                      }`}
                                    >
                                      {label}
                                    </button>
                                  );
                                })}
                              </div>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleProjectHighlight(project);
                                }}
                                disabled={
                                  togglingHighlightKey ===
                                  `project-${project.id}`
                                }
                                title={
                                  isProjectHighlighted
                                    ? 'Remove project highlight'
                                    : 'Highlight project on Home'
                                }
                                aria-label={
                                  isProjectHighlighted
                                    ? `Remove highlight from ${project.name}`
                                    : `Highlight ${project.name}`
                                }
                                style={
                                  isProjectHighlighted
                                    ? {
                                        color: inspectingBoard.color,
                                        borderColor: `${inspectingBoard.color}55`,
                                        backgroundColor: `${inspectingBoard.color}18`,
                                      }
                                    : undefined
                                }
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
                                  isProjectHighlighted
                                    ? ''
                                    : 'border-white/10 bg-white/[0.03] text-zinc-500 opacity-70 group-hover/box:opacity-100 hover:border-white/30 hover:text-white'
                                }`}
                              >
                                <Sparkles className="w-3 h-3" />
                                {isProjectHighlighted && (
                                  <span>Highlighted</span>
                                )}
                              </button>
                            </div>
                          </div>

                          <button
                            type="button"
                            onMouseEnter={() =>
                              triggerReel(
                                `proj-${project.id}`,
                                project.name,
                                projectOrder
                              )
                            }
                            onClick={() => {
                              if (defaultTask) {
                                onChooseFocusForWork({
                                  boardId: inspectingBoard.id,
                                  projectId: project.id,
                                  taskId: defaultTask.id,
                                  subtaskId: null,
                                });
                              } else {
                                onGoToTaskManagement();
                              }
                            }}
                            className="w-full text-left group/proj focus:outline-none"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <h3
                                className={`${projectTitleSizeClass} font-bold tracking-[-0.02em] text-white leading-snug group-hover/proj:text-zinc-100 transition`}
                              >
                                {project.name}
                              </h3>
                              <span className="mt-1 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 text-[11px] text-zinc-400 shrink-0">
                                {project.tasks.length}{' '}
                                {project.tasks.length === 1 ? 'task' : 'tasks'}
                              </span>
                            </div>
                            {project.description && (
                              <p className="mt-1.5 text-xs text-zinc-500 line-clamp-2">
                                {project.description}
                              </p>
                            )}
                          </button>

                          {/* Interactive Tasks & Optional Subtasks inside Project Box */}
                          <div
                            className={`border-t border-white/[0.08] ${
                              projectSize === 'sm'
                                ? 'mt-3 pt-2.5 space-y-1.5'
                                : projectSize === 'lg' &&
                                    project.tasks.length > 1
                                  ? 'mt-5 pt-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5'
                                  : 'mt-4 pt-3.5 space-y-2'
                            }`}
                          >
                            {project.tasks.length === 0 ? (
                              <p className="text-xs text-zinc-600">
                                No tasks added yet.
                              </p>
                            ) : (
                              project.tasks.map((task) => {
                                const taskOrder =
                                  taskOrderMap.get(task.id) ?? projectOrder;

                                return (
                                  <div
                                    key={task.id}
                                    className="rounded-xl border border-white/[0.08] bg-[#0B0B0F] hover:border-white/25 hover:bg-white/[0.05] transition"
                                  >
                                    <div
                                      onMouseEnter={(e) => {
                                        e.stopPropagation();
                                        triggerReel(
                                          `task-${task.id}`,
                                          `${project.name} > ${task.title}`,
                                          taskOrder
                                        );
                                      }}
                                      className="w-full flex items-center gap-2.5 px-3 py-2.5"
                                    >
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleToggleTaskDone(task);
                                        }}
                                        title={
                                          task.completed
                                            ? 'Unmark task as done'
                                            : 'Mark task as done'
                                        }
                                        aria-label={
                                          task.completed
                                            ? `Unmark ${task.title} as done`
                                            : `Mark ${task.title} as done`
                                        }
                                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                                          task.completed
                                            ? 'border-emerald-400 bg-emerald-400 text-[#0A0A0C]'
                                            : 'border-white/30 hover:border-white'
                                        }`}
                                      >
                                        {task.completed && (
                                          <Check className="w-3 h-3 stroke-[3]" />
                                        )}
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          onChooseFocusForWork({
                                            boardId: inspectingBoard.id,
                                            projectId: project.id,
                                            taskId: task.id,
                                            subtaskId: null,
                                          })
                                        }
                                        className="flex-1 min-w-0 flex items-center justify-between gap-2.5 text-left group/task"
                                      >
                                        <span
                                          className={`text-sm font-medium truncate transition ${
                                            task.completed
                                              ? 'line-through text-zinc-500'
                                              : 'text-zinc-200 group-hover/task:text-white'
                                          }`}
                                        >
                                          {task.title}
                                        </span>
                                        <Play className="w-3 h-3 text-zinc-500 group-hover/task:text-white fill-current shrink-0 transition" />
                                      </button>
                                    </div>

                                    {task.subtasks.length > 0 && (
                                      <div className="px-3 pb-2.5 pt-1 border-t border-white/[0.05] space-y-1">
                                        {task.subtasks.map((sub) => {
                                          const subOrder =
                                            subtaskOrderMap.get(sub.id) ??
                                            taskOrder;

                                          return (
                                            <div
                                              key={sub.id}
                                              onMouseEnter={(e) => {
                                                e.stopPropagation();
                                                triggerReel(
                                                  `sub-${sub.id}`,
                                                  `${project.name} > ${task.title} > ${sub.title}`,
                                                  subOrder
                                                );
                                              }}
                                              className="group/sub w-full flex items-center gap-2 rounded-lg px-2 py-1 text-xs text-zinc-400 hover:bg-white/[0.06] hover:text-white transition"
                                            >
                                              <span
                                                aria-hidden="true"
                                                className="text-zinc-500 select-none shrink-0"
                                              >
                                                •
                                              </span>

                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  void handleToggleSubtaskDone(
                                                    sub
                                                  );
                                                }}
                                                title={
                                                  sub.completed
                                                    ? 'Unmark subtask as done'
                                                    : 'Mark subtask as done'
                                                }
                                                aria-label={
                                                  sub.completed
                                                    ? `Unmark ${sub.title} as done`
                                                    : `Mark ${sub.title} as done`
                                                }
                                                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition ${
                                                  sub.completed
                                                    ? 'border-emerald-400 bg-emerald-400 text-[#0A0A0C]'
                                                    : 'border-white/25 hover:border-white'
                                                }`}
                                              >
                                                {sub.completed && (
                                                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                                                )}
                                              </button>

                                              <button
                                                type="button"
                                                onClick={() =>
                                                  onChooseFocusForWork({
                                                    boardId: inspectingBoard.id,
                                                    projectId: project.id,
                                                    taskId: task.id,
                                                    subtaskId: sub.id,
                                                  })
                                                }
                                                className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left"
                                              >
                                                <span
                                                  className={`truncate ${
                                                    sub.completed
                                                      ? 'line-through text-zinc-600'
                                                      : ''
                                                  }`}
                                                >
                                                  {sub.title}
                                                </span>
                                                <Play className="w-2.5 h-2.5 text-zinc-500 group-hover/sub:text-white fill-current shrink-0 transition" />
                                              </button>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Side: "What are we working on—" + Dark Translucent Reel Bar + Active Caret */}
            <div className="lg:col-span-5 lg:sticky lg:top-28 flex flex-col justify-center min-h-[220px] lg:min-h-[440px]">
              <h2 className="text-3xl sm:text-5xl font-bold tracking-[-0.03em] leading-[1.08] text-white">
                What are we
                <br />
                working on—
              </h2>

              {/* Six subtle dots divider */}
              <div
                aria-hidden="true"
                className="mt-3 mb-5 flex items-center gap-1.5"
              >
                {Array.from({ length: 6 }).map((_, i) => (
                  <span
                    key={i}
                    className="h-1 w-1 rounded-full bg-zinc-500/80"
                  />
                ))}
              </div>

              {/* Input-Style Reel Bar with Bold Blinking Vertical Typing Line */}
              <div className="relative min-h-[4.5rem] sm:min-h-[5.25rem] overflow-hidden rounded-2xl bg-white/[0.07] border border-white/15 px-5 py-3 flex items-center [perspective:800px]">
                <AnimatePresence
                  mode="popLayout"
                  custom={reelDirection}
                  initial={false}
                >
                  <motion.div
                    key={reelState?.key ?? 'blank'}
                    custom={reelDirection}
                    variants={REEL_VARIANTS}
                    initial="enter"
                    animate="center"
                    exit="exit"
                    transition={{
                      type: 'spring',
                      stiffness: 380,
                      damping: 28,
                      mass: 0.7,
                    }}
                    className="w-full py-1"
                  >
                    {reelState ? (
                      <div className="text-lg sm:text-2xl font-semibold tracking-wide text-white leading-tight flex flex-wrap items-center gap-x-2 gap-y-1">
                        {reelState.text.split(' > ').map((part, idx, arr) => (
                          <React.Fragment key={idx}>
                            <span
                              className={
                                idx === arr.length - 1
                                  ? 'text-white'
                                  : 'text-zinc-400'
                              }
                            >
                              {part}
                            </span>
                            {idx < arr.length - 1 && (
                              <span
                                className="font-mono text-base sm:text-xl"
                                style={{ color: inspectingBoard.color }}
                              >
                                &gt;
                              </span>
                            )}
                          </React.Fragment>
                        ))}
                        <span
                          aria-hidden="true"
                          className="inline-block w-[3px] h-6 bg-white rounded-[1px] shadow-[0_0_10px_rgba(255,255,255,0.95)] animate-kanso-caret ml-1 shrink-0"
                        />
                      </div>
                    ) : (
                      <div className="flex items-center justify-center w-full">
                        <span
                          aria-hidden="true"
                          className="inline-block w-[3px] h-6 bg-white rounded-[1px] shadow-[0_0_10px_rgba(255,255,255,0.95)] animate-kanso-caret"
                        />
                      </div>
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>

              <p className="mt-2.5 text-[11px] text-zinc-500">
                *Select a project, task, or subtask on the left to initialize
                focus timer
              </p>
            </div>
          </motion.div>
        ) : (
          /* Stage 3: Main Page Working Mode */
          <motion.div
            key="home-working"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.98 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-2xl mx-auto text-center flex flex-col items-center"
          >
            {/* Top directory path: clickable Task Board name -> goes back to choose on task board tab */}
            <div className="flex items-center justify-center mb-3">
              <button
                type="button"
                onClick={() => {
                  setOpenPathDropdown(null);
                  if (activeBoard) {
                    setBoardsSpreadOpen(true);
                    setInspectingBoardId(activeBoard.id);
                  } else {
                    setBoardsSpreadOpen(true);
                  }
                  onExitWorkingMode();
                }}
                title="Open task board selection"
                className="inline-flex items-center gap-2 rounded-full border border-transparent hover:border-white/15 hover:bg-white/[0.04] px-3 py-1 text-xs font-medium text-zinc-400 hover:text-white transition"
              >
                {activeBoard && (
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: activeBoard.color }}
                  />
                )}
                <span>{activeBoard?.name || 'Focus session'}</span>
              </button>
            </div>

            {/* Working on [projectname] > [taskname] > [subtaskname:ifany] + Direct Segment Switcher */}
            <div className="relative flex flex-col items-center">
              <div className="flex flex-wrap items-center justify-center gap-3">
                <h1 className="text-2xl sm:text-4xl font-bold tracking-[-0.02em] text-white flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
                  <span>Working on</span>

                  {activeProject ? (
                    <button
                      type="button"
                      onClick={() =>
                        setOpenPathDropdown((prev) =>
                          prev === 'project' ? null : 'project'
                        )
                      }
                      style={{ color: activeBoard?.color || '#FFFFFF' }}
                      title={`Switch project in ${activeBoard?.name || 'board'}`}
                      className={`rounded-lg px-2 py-0.5 -mx-1 underline-offset-4 transition focus:outline-none ${
                        openPathDropdown === 'project'
                          ? 'bg-white/10 ring-1 ring-white/30 underline font-bold'
                          : 'hover:bg-white/[0.06] hover:underline'
                      }`}
                    >
                      {activeProject.name}
                    </button>
                  ) : (
                    <span style={{ color: activeBoard?.color || '#FFFFFF' }}>
                      Focus Session
                    </span>
                  )}

                  {activeTask && (
                    <>
                      <span className="text-zinc-600 font-mono">&gt;</span>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenPathDropdown((prev) =>
                            prev === 'task' ? null : 'task'
                          )
                        }
                        style={{ color: activeBoard?.color || '#FFFFFF' }}
                        title={`Switch task in ${activeProject?.name || 'project'}`}
                        className={`rounded-lg px-2 py-0.5 -mx-1 underline-offset-4 transition focus:outline-none ${
                          openPathDropdown === 'task'
                            ? 'bg-white/10 ring-1 ring-white/30 underline font-bold'
                            : 'hover:bg-white/[0.06] hover:underline'
                        }`}
                      >
                        {activeTask.title}
                      </button>
                    </>
                  )}

                  {activeSubtask && (
                    <>
                      <span className="text-zinc-600 font-mono">&gt;</span>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenPathDropdown((prev) =>
                            prev === 'subtask' ? null : 'subtask'
                          )
                        }
                        style={{ color: activeBoard?.color || '#FFFFFF' }}
                        title={`Switch subtask in ${activeTask?.title || 'task'}`}
                        className={`rounded-lg px-2 py-0.5 -mx-1 underline-offset-4 transition focus:outline-none ${
                          openPathDropdown === 'subtask'
                            ? 'bg-white/10 ring-1 ring-white/30 underline font-bold'
                            : 'hover:bg-white/[0.06] hover:underline'
                        }`}
                      >
                        {activeSubtask.title}
                      </button>
                    </>
                  )}
                </h1>

                {isTargetCompleted && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Marked as Done</span>
                  </span>
                )}
              </div>

              {/* Six subtle dots divider */}
              <div
                aria-hidden="true"
                className="mt-3 flex items-center justify-center gap-1.5"
              >
                {Array.from({ length: 6 }).map((_, i) => (
                  <span
                    key={i}
                    className="h-1 w-1 rounded-full bg-zinc-500/80"
                  />
                ))}
              </div>

              {/* Inline Direct Directory Switcher Dropdown */}
              <AnimatePresence>
                {openPathDropdown && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.97 }}
                    transition={{ duration: 0.18 }}
                    className="mt-4 w-full max-w-sm rounded-2xl border border-white/15 bg-[#121216]/95 backdrop-blur-xl p-2 shadow-[0_24px_80px_rgba(0,0,0,0.8)] text-left z-40"
                  >
                    {openPathDropdown === 'project' && activeBoard && (
                      <div className="space-y-1">
                        <div className="px-3 py-2 mb-1.5 flex items-center flex-wrap gap-1.5 border-b border-white/10">
                          <span
                            className="px-2 py-0.5 rounded-md font-bold text-xs border"
                            style={getHeaderBadgeStyle(activeBoard.color)}
                          >
                            Projects
                          </span>
                          <span className="font-medium text-zinc-400 text-xs">
                            in
                          </span>
                          <span
                            className="font-bold truncate text-xs"
                            style={{ color: activeBoard.color || '#FFFFFF' }}
                          >
                            {activeBoard.name}
                          </span>
                        </div>
                        {activeBoard.projects.map((proj) => {
                          const targetTask =
                            proj.tasks.find((t) => !t.completed) ||
                            proj.tasks[0] ||
                            null;
                          const isCurrent = proj.id === activeProject?.id;
                          return (
                            <button
                              key={proj.id}
                              type="button"
                              disabled={!targetTask}
                              onClick={() => {
                                if (!targetTask) return;
                                setOpenPathDropdown(null);
                                onChooseFocusForWork({
                                  boardId: activeBoard.id,
                                  projectId: proj.id,
                                  taskId: targetTask.id,
                                  subtaskId: null,
                                });
                              }}
                              className={`w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs transition ${
                                isCurrent
                                  ? 'bg-white text-[#0A0A0C] font-semibold'
                                  : 'text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40'
                              }`}
                            >
                              <span className="truncate">{proj.name}</span>
                              <span
                                className={`text-[10px] font-mono shrink-0 ${
                                  isCurrent ? 'text-zinc-700' : 'text-zinc-500'
                                }`}
                              >
                                {proj.tasks.length}{' '}
                                {proj.tasks.length === 1 ? 'task' : 'tasks'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {openPathDropdown === 'task' &&
                      activeBoard &&
                      activeProject && (
                        <div className="space-y-1 max-h-64 overflow-y-auto">
                          <div className="px-3 py-2 mb-1.5 flex items-center flex-wrap gap-1.5 border-b border-white/10">
                            <span
                              className="px-2 py-0.5 rounded-md font-bold text-xs border"
                              style={getHeaderBadgeStyle(activeBoard?.color)}
                            >
                              Tasks
                            </span>
                            <span className="font-medium text-zinc-400 text-xs">
                              in
                            </span>
                            <span className="font-bold text-white truncate text-xs">
                              {activeProject.name}
                            </span>
                          </div>
                          {activeProject.tasks.map((task) => {
                            const isCurrent =
                              task.id === activeTask?.id && !activeSubtask;
                            return (
                              <div key={task.id} className="space-y-0.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenPathDropdown(null);
                                    onChooseFocusForWork({
                                      boardId: activeBoard.id,
                                      projectId: activeProject.id,
                                      taskId: task.id,
                                      subtaskId: null,
                                    });
                                  }}
                                  className={`w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs transition ${
                                    isCurrent
                                      ? 'bg-white text-[#0A0A0C] font-semibold'
                                      : 'text-zinc-200 hover:bg-white/[0.08]'
                                  }`}
                                >
                                  <span
                                    className={`truncate ${
                                      task.completed ? 'line-through opacity-70' : ''
                                    }`}
                                  >
                                    {task.title}
                                  </span>
                                  {task.subtasks.length > 0 && (
                                    <span
                                      className={`text-[10px] font-mono shrink-0 ${
                                        isCurrent
                                          ? 'text-zinc-700'
                                          : 'text-zinc-500'
                                      }`}
                                    >
                                      {task.subtasks.length} sub
                                    </span>
                                  )}
                                </button>

                                {task.subtasks.length > 0 && (
                                  <div className="pl-4 space-y-0.5">
                                    {task.subtasks.map((sub) => {
                                      const isCurrentSub =
                                        sub.id === activeSubtask?.id;
                                      return (
                                        <button
                                          key={sub.id}
                                          type="button"
                                          onClick={() => {
                                            setOpenPathDropdown(null);
                                            onChooseFocusForWork({
                                              boardId: activeBoard.id,
                                              projectId: activeProject.id,
                                              taskId: task.id,
                                              subtaskId: sub.id,
                                            });
                                          }}
                                          className={`w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] transition ${
                                            isCurrentSub
                                              ? 'bg-white text-[#0A0A0C] font-semibold'
                                              : 'text-zinc-400 hover:bg-white/[0.08] hover:text-white'
                                          }`}
                                        >
                                          <span className="opacity-60">•</span>
                                          <span
                                            className={`truncate ${
                                              sub.completed
                                                ? 'line-through opacity-70'
                                                : ''
                                            }`}
                                          >
                                            {sub.title}
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                    {openPathDropdown === 'subtask' &&
                      activeBoard &&
                      activeProject &&
                      activeTask && (
                        <div className="space-y-1 max-h-64 overflow-y-auto">
                          <div className="px-3 py-2 mb-1.5 flex items-center flex-wrap gap-1.5 border-b border-white/10">
                            <span
                              className="px-2 py-0.5 rounded-md font-bold text-xs border"
                              style={getHeaderBadgeStyle(activeBoard?.color)}
                            >
                              Subtasks
                            </span>
                            <span className="font-medium text-zinc-400 text-xs">
                              in
                            </span>
                            <span className="font-bold text-white truncate text-xs">
                              {activeTask.title}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenPathDropdown(null);
                              onChooseFocusForWork({
                                boardId: activeBoard.id,
                                projectId: activeProject.id,
                                taskId: activeTask.id,
                                subtaskId: null,
                              });
                            }}
                            className="w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs text-zinc-300 hover:bg-white/[0.08] transition"
                          >
                            <span className="truncate">
                              Whole task: {activeTask.title}
                            </span>
                          </button>

                          {activeTask.subtasks.map((sub) => {
                            const isCurrent = sub.id === activeSubtask?.id;
                            return (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => {
                                  setOpenPathDropdown(null);
                                  onChooseFocusForWork({
                                    boardId: activeBoard.id,
                                    projectId: activeProject.id,
                                    taskId: activeTask.id,
                                    subtaskId: sub.id,
                                  });
                                }}
                                className={`w-full flex items-center gap-2 rounded-xl px-3 py-2 text-xs transition ${
                                  isCurrent
                                    ? 'bg-white text-[#0A0A0C] font-semibold'
                                    : 'text-zinc-200 hover:bg-white/[0.08]'
                                }`}
                              >
                                <span className="opacity-60">•</span>
                                <span
                                  className={`truncate ${
                                    sub.completed ? 'line-through opacity-70' : ''
                                  }`}
                                >
                                  {sub.title}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Centered Framed HUD Timer */}
            <div className="my-7 sm:my-9 w-full max-w-md rounded-3xl border border-white/15 bg-white/[0.04] px-8 sm:px-14 py-6 sm:py-8 shadow-[0_0_40px_rgba(255,255,255,0.04)]">
              <div className="text-6xl sm:text-8xl font-mono font-bold tracking-tight text-white tabular-nums leading-none">
                {formatTimerClock(displaySeconds)}
              </div>
              <p className="mt-3 text-xs font-mono text-zinc-400">
                {timerMode === 'pomodoro'
                  ? `Pomodoro ${
                      pomodoroPreset === 'custom'
                        ? `${customWorkMinutes}:${customBreakMinutes}`
                        : pomodoroPreset
                    } · ${pomodoroPhase === 'work' ? 'Focus' : 'Break'}`
                  : 'Normal Timer'}
              </p>
            </div>

            {/* Rounded Pill Action Controls */}
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={onToggleRun}
                aria-label={isRunning ? 'pause' : 'start working'}
                className="group inline-flex items-center justify-center gap-2.5 rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 h-14 px-8 text-sm font-semibold shadow-[0_0_40px_rgba(255,255,255,0.18)] transition"
              >
                {isRunning ? (
                  <>
                    <Pause className="w-4 h-4 fill-[#0A0A0C]" />
                    <span>pause</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-[#0A0A0C]" />
                    <span>start working</span>
                  </>
                )}
              </button>

              {hasActiveSession && (
                <button
                  type="button"
                  onClick={onEndSession}
                  aria-label="end session"
                  className="inline-flex items-center justify-center gap-2 rounded-full border border-rose-400/35 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 h-14 px-6 text-sm font-semibold transition"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>end session</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setSetTimerOpen((prev) => !prev)}
                className={`inline-flex items-center gap-2 rounded-full border h-14 px-6 text-sm font-medium transition ${
                  setTimerOpen
                    ? 'border-white/40 bg-white/[0.12] text-white'
                    : 'border-white/15 bg-white/[0.04] hover:border-white/30 text-zinc-200'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4 text-zinc-400" />
                <span>set timer</span>
              </button>

              <button
                type="button"
                onClick={onResetTimer}
                title="Reset timer"
                aria-label="Reset timer"
                className="inline-flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-white/[0.04] hover:border-white/30 text-zinc-300 hover:text-white transition"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={onPopoutOverlay}
                title="Pop out overlay"
                aria-label="Pop out overlay"
                className="inline-flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-white/[0.04] hover:border-white/30 text-zinc-300 hover:text-white transition"
              >
                <ExternalLink className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={onCompleteTarget}
                disabled={!activeTask}
                title={isTargetCompleted ? 'Unmark as Done' : 'Mark as Done'}
                aria-label={
                  isTargetCompleted ? 'Unmark as Done' : 'Mark as Done'
                }
                className={`inline-flex h-14 w-14 items-center justify-center rounded-full border transition ${
                  isTargetCompleted
                    ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                    : 'border-white/15 bg-white/[0.04] hover:border-emerald-400/45 hover:bg-emerald-500/15 text-zinc-300 hover:text-emerald-300 disabled:opacity-40'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
              </button>
            </div>

            {/* Compact Set Timer Drawer */}
            <AnimatePresence initial={false}>
              {setTimerOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -8, height: 0 }}
                  animate={{ opacity: 1, y: 0, height: 'auto' }}
                  exit={{ opacity: 0, y: -8, height: 0 }}
                  transition={{ duration: 0.22 }}
                  className="w-full max-w-md overflow-hidden mt-5"
                >
                  <div className="rounded-3xl border border-white/15 bg-[#121216] p-5 space-y-4 text-left">
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {(['25:5', '50:10', 'custom'] as PomodoroPreset[]).map(
                        (preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() =>
                              onChangeTimerConfig({ mode: 'pomodoro', preset })
                            }
                            className={`rounded-full px-3.5 py-1.5 text-xs font-medium border transition ${
                              timerMode === 'pomodoro' &&
                              pomodoroPreset === preset
                                ? 'bg-white text-[#0A0A0C] border-white font-semibold'
                                : 'bg-white/[0.04] text-zinc-300 border-white/15 hover:border-white/35'
                            }`}
                          >
                            {preset === 'custom'
                              ? 'Custom'
                              : `Pomodoro ${preset}`}
                          </button>
                        )
                      )}

                      <button
                        type="button"
                        onClick={() => onChangeTimerConfig({ mode: 'normal' })}
                        className={`rounded-full px-3.5 py-1.5 text-xs font-medium border transition ${
                          timerMode === 'normal'
                            ? 'bg-white text-[#0A0A0C] border-white font-semibold'
                            : 'bg-white/[0.04] text-zinc-300 border-white/15 hover:border-white/35'
                        }`}
                      >
                        Normal Timer
                      </button>
                    </div>

                    {timerMode === 'pomodoro' && pomodoroPreset === 'custom' && (
                      <div className="flex items-center justify-center gap-2 text-xs text-zinc-300">
                        <span className="text-zinc-400">Work</span>
                        <input
                          type="number"
                          min={1}
                          max={180}
                          value={customWorkMinutes}
                          onChange={(e) =>
                            onChangeTimerConfig({
                              customWork: Math.max(
                                1,
                                Math.min(180, Number(e.target.value) || 25)
                              ),
                            })
                          }
                          className="w-14 rounded-lg border border-white/15 bg-white/[0.07] px-2 py-1 text-center font-mono text-white focus:outline-none"
                        />
                        <span className="text-zinc-400">: Break</span>
                        <input
                          type="number"
                          min={1}
                          max={60}
                          value={customBreakMinutes}
                          onChange={(e) =>
                            onChangeTimerConfig({
                              customBreak: Math.max(
                                1,
                                Math.min(60, Number(e.target.value) || 5)
                              ),
                            })
                          }
                          className="w-14 rounded-lg border border-white/15 bg-white/[0.07] px-2 py-1 text-center font-mono text-white focus:outline-none"
                        />
                        <span className="text-zinc-400">min</span>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Highlight Picker Modal */}
      <AnimatePresence>
        {highlightPickerOpen && (
          <motion.div
            key="highlight-picker-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setHighlightPickerOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-3xl border border-white/15 bg-[#121216]/95 p-6 shadow-[0_24px_80px_rgba(0,0,0,0.9)]"
            >
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-white/[0.08]">
                <div>
                  <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-zinc-500">
                    HOME SPOTLIGHT
                  </p>
                  <h3 className="mt-1 text-lg font-bold tracking-tight text-white">
                    Highlight Boards &amp; Projects
                  </h3>
                  <p className="mt-1 text-xs text-zinc-400">
                    Pin boards or specific projects to your Home screen for
                    instant focus access.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setHighlightPickerOpen(false)}
                  aria-label="Close highlight picker"
                  className="rounded-full border border-white/10 bg-white/[0.04] p-1.5 text-zinc-400 hover:border-white/30 hover:text-white transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="mt-4 max-h-[55vh] overflow-y-auto space-y-3 pr-1">
                {boards.map((board) => {
                  const isBoardHighlighted = Boolean(board.highlighted);
                  return (
                    <div
                      key={`pick-board-${board.id}`}
                      style={{
                        borderColor: isBoardHighlighted
                          ? `${board.color}65`
                          : 'rgba(255,255,255,0.08)',
                      }}
                      className="rounded-2xl border bg-white/[0.03] p-3.5 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{
                              backgroundColor: board.color,
                              boxShadow: `0 0 6px ${board.color}70`,
                            }}
                          />
                          <span className="text-sm font-semibold text-white truncate">
                            {board.name}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleToggleBoardHighlight(board)}
                          disabled={
                            togglingHighlightKey === `board-${board.id}`
                          }
                          style={
                            isBoardHighlighted
                              ? {
                                  borderColor: `${board.color}70`,
                                  backgroundColor: `${board.color}20`,
                                  color: board.color,
                                }
                              : undefined
                          }
                          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition shrink-0 ${
                            isBoardHighlighted
                              ? ''
                              : 'border-white/15 bg-white/[0.04] text-zinc-400 hover:border-white/35 hover:text-white'
                          }`}
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>
                            {isBoardHighlighted ? 'Highlighted' : 'Highlight'}
                          </span>
                        </button>
                      </div>

                      {board.projects.length > 0 && (
                        <div className="mt-3 pt-2.5 border-t border-white/[0.06] flex flex-wrap gap-1.5">
                          {board.projects.map((proj) => {
                            const isProjHighlighted = Boolean(proj.highlighted);
                            return (
                              <button
                                key={`pick-proj-${proj.id}`}
                                type="button"
                                onClick={() =>
                                  void handleToggleProjectHighlight(proj)
                                }
                                disabled={
                                  togglingHighlightKey === `project-${proj.id}`
                                }
                                style={
                                  isProjHighlighted
                                    ? {
                                        borderColor: `${board.color}75`,
                                        backgroundColor: `${board.color}22`,
                                        color: '#FFFFFF',
                                      }
                                    : undefined
                                }
                                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition ${
                                  isProjHighlighted
                                    ? 'font-medium'
                                    : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:border-white/30 hover:text-white'
                                }`}
                              >
                                <Sparkles
                                  className="w-3 h-3 shrink-0"
                                  style={
                                    isProjHighlighted
                                      ? { color: board.color }
                                      : undefined
                                  }
                                />
                                <span className="max-w-[180px] truncate">
                                  {proj.name}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="mt-5 pt-4 border-t border-white/[0.08] flex items-center justify-between gap-3">
                <span className="text-xs font-mono text-zinc-500">
                  {totalHighlighted} highlighted
                </span>
                <button
                  type="button"
                  onClick={() => setHighlightPickerOpen(false)}
                  className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 px-5 py-2 text-xs font-semibold transition"
                >
                  Done
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
