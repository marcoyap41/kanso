'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import {
  ArrowLeft,
  Calendar as CalendarIcon,
  CalendarPlus,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  CornerDownRight,
  GripVertical,
  Layers,
  Move,
  Play,
  Plus,
  Target,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import {
  formatLoggedDuration,
  formatShortDateLabel,
  parseLocalDateKey,
  toLocalDateKey,
} from '@/lib/time';
import {
  MonthlyTargetsModal,
  computeTargetProgress,
} from './MonthlyTargetsModal';
import { HierarchyPicker } from './HierarchyPicker';
import {
  KansoDateInput,
  KansoTimeInput,
  formatDateKeyDDMMYYYY,
} from './KansoDateTimeInputs';
import { TimeblockModal } from './TimeblockModal';
import { YearCalendarGrid } from './YearCalendarGrid';
import type {
  FocusSelection,
  FocusSession,
  MonthlyTarget,
  Project,
  Subtask,
  Task,
  TaskBoard,
  Timeblock,
  TimerMode,
} from '@/types/kanso';

interface CalendarViewProps {
  boards: TaskBoard[];
  focusSessions: FocusSession[];
  onRefresh: () => Promise<void>;
  onStartWork: (selection: FocusSelection) => void;
  onGoToTaskManagement: () => void;
  onBackHome: () => void;
}

type CalendarMode = 'week' | 'day' | 'month' | 'year';

type CalendarDropPreview =
  | { kind: 'timed'; dateKey: string; time: string }
  | { kind: 'all-day'; dateKey: string }
  | { kind: 'month'; dateKey: string }
  | { kind: 'unschedule' };

interface OptimisticSchedulePatch {
  key: string;
  scheduled_date: string | null;
  scheduled_time: string | null;
  scheduled_duration_minutes?: number | null;
}

const PREVIEW_ITEM_KEY = '__drag-preview__';
const CALENDAR_SPRING = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 38,
  mass: 0.8,
};

interface FlatTask {
  task: Task;
  project: Project;
  board: TaskBoard;
}

type CalendarItem =
  | {
      kind: 'task';
      key: string;
      id: number;
      title: string;
      completed: boolean;
      time_spent_seconds: number;
      scheduled_date?: string | null;
      scheduled_time?: string | null;
      scheduled_duration_minutes?: number | null;
      task: Task;
      subtask?: undefined;
      project: Project;
      board: TaskBoard;
    }
  | {
      kind: 'subtask';
      key: string;
      id: number;
      title: string;
      completed: boolean;
      time_spent_seconds: number;
      scheduled_date?: string | null;
      scheduled_time?: string | null;
      scheduled_duration_minutes?: number | null;
      task: Task;
      subtask: Subtask;
      project: Project;
      board: TaskBoard;
    };

interface PositionedItem {
  id: string;
  startMin: number;
  endMin: number;
  lane: number;
  laneCount: number;
  kind: 'planned' | 'session';
  calendarItem?: CalendarItem;
  session?: FocusSession;
}

const HOUR_HEIGHT = 56;
const HOURS = Array.from({ length: 24 }, (_, idx) => idx);
const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DURATION_PRESETS = [15, 25, 30, 45, 50, 60, 90, 120, 180, 240];

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const d = parseLocalDateKey(dateKey);
  d.setDate(d.getDate() + deltaDays);
  return toLocalDateKey(d);
}

function shiftMonthKey(dateKey: string, deltaMonths: number): string {
  const d = parseLocalDateKey(dateKey);
  const targetDay = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + deltaMonths);
  const daysInTargetMonth = new Date(
    d.getFullYear(),
    d.getMonth() + 1,
    0
  ).getDate();
  d.setDate(Math.min(targetDay, daysInTargetMonth));
  return toLocalDateKey(d);
}

function getMondayWeekStartKey(dateKey: string): string {
  const d = parseLocalDateKey(dateKey);
  const jsDay = d.getDay();
  const diffToMonday = jsDay === 0 ? -6 : 1 - jsDay;
  d.setDate(d.getDate() + diffToMonday);
  return toLocalDateKey(d);
}

function getWeekDateKeys(anchorKey: string): string[] {
  const startKey = getMondayWeekStartKey(anchorKey);
  return Array.from({ length: 7 }, (_, i) => shiftDateKey(startKey, i));
}

function getMonthGridCells(
  anchorKey: string
): { dateKey: string; inMonth: boolean }[] {
  const anchor = parseLocalDateKey(anchorKey);
  const firstOfMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const startKey = getMondayWeekStartKey(toLocalDateKey(firstOfMonth));
  const targetMonth = anchor.getMonth();

  const cells: { dateKey: string; inMonth: boolean }[] = [];
  for (let i = 0; i < 42; i++) {
    const dateKey = shiftDateKey(startKey, i);
    const d = parseLocalDateKey(dateKey);
    cells.push({
      dateKey,
      inMonth: d.getMonth() === targetMonth,
    });
  }

  // Drop trailing 6th row if all 7 days belong to next month
  const lastRow = cells.slice(35);
  if (lastRow.every((c) => !c.inMonth)) {
    return cells.slice(0, 35);
  }
  return cells;
}

function parseTimeToMinutes(timeStr: string): number {
  const [hh, mm] = timeStr.split(':').map(Number);
  return (hh || 0) * 60 + (mm || 0);
}

function formatMinutesToTime(totalMins: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(totalMins)));
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function formatClockTime(dateIso: string): string {
  const d = new Date(dateIso);
  if (Number.isNaN(d.getTime())) return '--:--';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatHourGutter(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

function formatPeriodHeading(mode: CalendarMode, anchorKey: string): string {
  const d = parseLocalDateKey(anchorKey);
  if (mode === 'year') {
    return String(d.getFullYear());
  }
  if (mode === 'day') {
    return d.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  if (mode === 'month') {
    return d.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  }
  const weekKeys = getWeekDateKeys(anchorKey);
  const start = parseLocalDateKey(weekKeys[0]);
  const end = parseLocalDateKey(weekKeys[6]);
  const sameMonth = start.getMonth() === end.getMonth();
  const sameYear = start.getFullYear() === end.getFullYear();

  if (sameMonth) {
    return `${start.toLocaleDateString('en-US', {
      month: 'short',
    })} ${start.getDate()} – ${end.getDate()}, ${end.getFullYear()}`;
  }
  if (sameYear) {
    return `${start.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    })} – ${end.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    })}, ${end.getFullYear()}`;
  }
  return `${start.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })} – ${end.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })}`;
}

/**
 * Assign side-by-side column lanes for overlapping timeline items on a given day.
 */
function buildTimelineItemsForDay(
  slottedItems: CalendarItem[],
  sessions: FocusSession[]
): PositionedItem[] {
  const raw: Array<{
    id: string;
    startMin: number;
    endMin: number;
    kind: 'planned' | 'session';
    calendarItem?: CalendarItem;
    session?: FocusSession;
  }> = [];

  for (const item of slottedItems) {
    if (!item.scheduled_time) continue;
    const startMin = parseTimeToMinutes(item.scheduled_time);
    const dur = item.scheduled_duration_minutes || 60;
    const endMin = Math.min(1440, startMin + Math.max(15, dur));
    raw.push({
      id: item.key,
      startMin,
      endMin,
      kind: 'planned',
      calendarItem: item,
    });
  }

  for (const session of sessions) {
    const start = new Date(session.started_at);
    const startMin = Number.isNaN(start.getTime())
      ? 9 * 60
      : start.getHours() * 60 + start.getMinutes();
    const durMins = Math.max(10, Math.round(session.duration_seconds / 60));
    const endMin = Math.min(1440, Math.max(startMin + 15, startMin + durMins));
    raw.push({
      id: `sess-${session.id}`,
      startMin,
      endMin,
      kind: 'session',
      session,
    });
  }

  raw.sort((a, b) => {
    if (a.startMin !== b.startMin) return a.startMin - b.startMin;
    if (a.kind !== b.kind) return a.kind === 'planned' ? -1 : 1;
    if (a.endMin !== b.endMin) return b.endMin - a.endMin;
    if (
      a.calendarItem &&
      b.calendarItem &&
      a.calendarItem.kind !== b.calendarItem.kind
    ) {
      return a.calendarItem.kind === 'task' ? -1 : 1;
    }
    return 0;
  });

  // Group into connected overlap clusters
  const result: PositionedItem[] = [];
  let cluster: typeof raw = [];
  let clusterEnd = -1;

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const laneEnds: number[] = [];
    const placed: Array<{ item: (typeof raw)[number]; lane: number }> = [];

    for (const entry of cluster) {
      let assigned = -1;
      for (let i = 0; i < laneEnds.length; i++) {
        if (laneEnds[i] <= entry.startMin) {
          assigned = i;
          laneEnds[i] = entry.endMin;
          break;
        }
      }
      if (assigned === -1) {
        assigned = laneEnds.length;
        laneEnds.push(entry.endMin);
      }
      placed.push({ item: entry, lane: assigned });
    }

    const totalLanes = Math.max(1, laneEnds.length);
    for (const p of placed) {
      result.push({
        ...p.item,
        lane: p.lane,
        laneCount: totalLanes,
      });
    }
    cluster = [];
    clusterEnd = -1;
  };

  for (const entry of raw) {
    if (cluster.length === 0 || entry.startMin < clusterEnd) {
      cluster.push(entry);
      clusterEnd = Math.max(clusterEnd, entry.endMin);
    } else {
      flushCluster();
      cluster.push(entry);
      clusterEnd = entry.endMin;
    }
  }
  flushCluster();

  return result;
}

export function CalendarView({
  boards,
  focusSessions,
  onRefresh,
  onStartWork,
  onGoToTaskManagement,
  onBackHome,
}: CalendarViewProps) {
  const todayKey = toLocalDateKey(new Date());
  const [viewMode, setViewMode] = useState<CalendarMode>('week');
  const [selectedDateKey, setSelectedDateKey] = useState<string>(todayKey);
  const [anchorDateKey, setAnchorDateKey] = useState<string>(todayKey);
  const [monthlyTargets, setMonthlyTargets] = useState<MonthlyTarget[]>([]);
  const [targetsModalOpen, setTargetsModalOpen] = useState(false);
  const [targetsModalBoardId, setTargetsModalBoardId] = useState<number | null>(
    null
  );
  const [timeblocks, setTimeblocks] = useState<Timeblock[]>([]);
  const [timeblockModalOpen, setTimeblockModalOpen] = useState(false);
  const [editingTimeblock, setEditingTimeblock] = useState<Timeblock | null>(
    null
  );
  const [tbModalStartDate, setTbModalStartDate] = useState<string>(todayKey);
  const [tbModalEndDate, setTbModalEndDate] = useState<string>(todayKey);
  const [tbModalDefaultMode, setTbModalDefaultMode] = useState<
    'timed' | 'all-day' | 'month'
  >('timed');
  const [tbDragRange, setTbDragRange] = useState<{
    anchor: string;
    current: string;
    active: boolean;
  } | null>(null);
  const tbDragRangeRef = useRef<{
    anchor: string;
    current: string;
    active: boolean;
  } | null>(null);
  const suppressDayClickRef = useRef(false);
  const [nowMinutes, setNowMinutes] = useState<number>(() => {
    const n = new Date();
    return n.getHours() * 60 + n.getMinutes();
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Drag-and-drop rescheduling mode state
  const [isDragMode, setIsDragMode] = useState(false);
  const [draggingItemKey, setDraggingItemKey] = useState<string | null>(null);
  const [dragPreview, setDragPreview] = useState<CalendarDropPreview | null>(
    null
  );
  const [optimisticPatch, setOptimisticPatch] =
    useState<OptimisticSchedulePatch | null>(null);
  const draggingItemKeyRef = useRef<string | null>(null);
  const [unscheduledFilter, setUnscheduledFilter] = useState<
    'all' | 'tasks' | 'subtasks'
  >('all');

  // Floating HUD task/subtask detail popover state (prevents truncation/clipping on cramped slots)
  const [hoveredCalendarItem, setHoveredCalendarItem] = useState<{
    item: CalendarItem;
    rect: { top: number; left: number; bottom: number; width: number };
  } | null>(null);

  // Schedule modal state
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [scheduleMode, setScheduleMode] = useState<
    'existing' | 'new-task' | 'new-subtask'
  >('existing');
  const [modalTaskId, setModalTaskId] = useState<string>('');
  const [modalSubtaskId, setModalSubtaskId] = useState<string>('');
  const [modalProjectId, setModalProjectId] = useState<string>('');
  const [modalNewTaskTitle, setModalNewTaskTitle] = useState('');
  const [modalNewSubtaskTitle, setModalNewSubtaskTitle] = useState('');
  const [modalDate, setModalDate] = useState(todayKey);
  const [modalTime, setModalTime] = useState('');
  const [modalDuration, setModalDuration] = useState<number | null>(null);

  // Manual Focus Session modal state
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [logTaskId, setLogTaskId] = useState<string>('');
  const [logSubtaskId, setLogSubtaskId] = useState<string>('');
  const [logDate, setLogDate] = useState(todayKey);
  const [logStartTime, setLogStartTime] = useState('09:00');
  const [logDurationMins, setLogDurationMins] = useState(25);
  const [logTimerMode, setLogTimerMode] = useState<TimerMode>('pomodoro');

  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const didInitialScrollRef = useRef(false);

  // Keep live current-time line synced every minute
  useEffect(() => {
    const id = window.setInterval(() => {
      const n = new Date();
      setNowMinutes(n.getHours() * 60 + n.getMinutes());
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Scroll timeline cleanly to 06:00 when entering Day/Week timeline
  useEffect(() => {
    if (viewMode === 'month' || viewMode === 'year') {
      didInitialScrollRef.current = false;
      return;
    }
    if (!didInitialScrollRef.current && timelineScrollRef.current) {
      timelineScrollRef.current.scrollTop = 6 * HOUR_HEIGHT;
      didInitialScrollRef.current = true;
    }
  }, [viewMode]);

  // Close open modals on Escape
  useEffect(() => {
    if (!scheduleModalOpen && !logModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setScheduleModalOpen(false);
        setLogModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [scheduleModalOpen, logModalOpen]);

  const flatTasks = useMemo<FlatTask[]>(() => {
    const list: FlatTask[] = [];
    for (const board of boards) {
      for (const project of board.projects) {
        for (const task of project.tasks) {
          list.push({ task, project, board });
        }
      }
    }
    return list;
  }, [boards]);

  const flatCalendarItems = useMemo<CalendarItem[]>(() => {
    const list: CalendarItem[] = [];
    for (const board of boards) {
      for (const project of board.projects) {
        for (const task of project.tasks) {
          list.push({
            kind: 'task',
            key: `task-${task.id}`,
            id: task.id,
            title: task.title,
            completed: task.completed,
            time_spent_seconds: task.time_spent_seconds,
            scheduled_date: task.scheduled_date,
            scheduled_time: task.scheduled_time,
            scheduled_duration_minutes: task.scheduled_duration_minutes,
            task,
            project,
            board,
          });
          for (const sub of task.subtasks) {
            list.push({
              kind: 'subtask',
              key: `subtask-${sub.id}`,
              id: sub.id,
              title: sub.title,
              completed: sub.completed,
              time_spent_seconds: sub.time_spent_seconds,
              scheduled_date: sub.scheduled_date,
              scheduled_time: sub.scheduled_time,
              scheduled_duration_minutes: sub.scheduled_duration_minutes,
              task,
              subtask: sub,
              project,
              board,
            });
          }
        }
      }
    }
    return list;
  }, [boards]);

  const effectiveCalendarItems = useMemo<CalendarItem[]>(() => {
    if (!optimisticPatch) return flatCalendarItems;
    return flatCalendarItems.map((item) => {
      if (item.key !== optimisticPatch.key) return item;
      return {
        ...item,
        scheduled_date: optimisticPatch.scheduled_date,
        scheduled_time: optimisticPatch.scheduled_time,
        scheduled_duration_minutes:
          optimisticPatch.scheduled_duration_minutes !== undefined
            ? optimisticPatch.scheduled_duration_minutes
            : item.scheduled_duration_minutes,
      };
    });
  }, [flatCalendarItems, optimisticPatch]);

  const draggedItem = useMemo<CalendarItem | null>(() => {
    if (!draggingItemKey) return null;
    return (
      effectiveCalendarItems.find((item) => item.key === draggingItemKey) ||
      null
    );
  }, [draggingItemKey, effectiveCalendarItems]);

  const allProjects = useMemo(() => {
    const list: Array<{ project: Project; board: TaskBoard }> = [];
    for (const board of boards) {
      for (const project of board.projects) {
        list.push({ project, board });
      }
    }
    return list;
  }, [boards]);

  const scheduledItemsByDate = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const item of effectiveCalendarItems) {
      const date = item.scheduled_date;
      if (!date) continue;
      if (!map.has(date)) map.set(date, []);
      map.get(date)!.push(item);
    }
    return map;
  }, [effectiveCalendarItems]);

  const unscheduledItems = useMemo(
    () =>
      effectiveCalendarItems.filter(
        (item) => !item.scheduled_date && !item.completed
      ),
    [effectiveCalendarItems]
  );

  const filteredUnscheduledItems = useMemo(() => {
    if (unscheduledFilter === 'tasks') {
      return unscheduledItems.filter((item) => item.kind === 'task');
    }
    if (unscheduledFilter === 'subtasks') {
      return unscheduledItems.filter((item) => item.kind === 'subtask');
    }
    return unscheduledItems;
  }, [unscheduledItems, unscheduledFilter]);

  const sessionsByDate = useMemo(() => {
    const map = new Map<string, FocusSession[]>();
    for (const sess of focusSessions) {
      if (!map.has(sess.session_date)) map.set(sess.session_date, []);
      map.get(sess.session_date)!.push(sess);
    }
    return map;
  }, [focusSessions]);

  const visibleDateKeys = useMemo(() => {
    if (viewMode === 'day') return [anchorDateKey];
    if (viewMode === 'week') return getWeekDateKeys(anchorDateKey);
    if (viewMode === 'year') {
      const yr = parseLocalDateKey(anchorDateKey).getFullYear();
      const keys: string[] = [];
      for (let m = 0; m < 12; m++) {
        const days = new Date(yr, m + 1, 0).getDate();
        for (let day = 1; day <= days; day++) {
          keys.push(toLocalDateKey(new Date(yr, m, day)));
        }
      }
      return keys;
    }
    return getMonthGridCells(anchorDateKey)
      .filter((c) => c.inMonth)
      .map((c) => c.dateKey);
  }, [viewMode, anchorDateKey]);

  const monthGridCells = useMemo(() => {
    if (viewMode !== 'month') return [];
    return getMonthGridCells(anchorDateKey);
  }, [viewMode, anchorDateKey]);

  const monthWeeks = useMemo(() => {
    const weeks: Array<Array<{ dateKey: string; inMonth: boolean }>> = [];
    for (let i = 0; i < monthGridCells.length; i += 7) {
      weeks.push(monthGridCells.slice(i, i + 7));
    }
    return weeks;
  }, [monthGridCells]);

  const activeMonthKey = anchorDateKey.slice(0, 7);
  const shortMonthLabel = useMemo(() => {
    const d = parseLocalDateKey(anchorDateKey);
    return d.toLocaleDateString('en-US', { month: 'short' });
  }, [anchorDateKey]);

  const loadMonthlyTargets = useCallback(async (monthKey: string) => {
    try {
      const data = await api.getMonthlyTargets(monthKey);
      return data.targets;
    } catch (err) {
      console.error('Failed to load monthly targets:', err);
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadMonthlyTargets(activeMonthKey).then((targets) => {
      if (!cancelled && targets !== null) {
        setMonthlyTargets(targets);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeMonthKey, loadMonthlyTargets]);

  const refreshMonthlyTargets = useCallback(async () => {
    const targets = await loadMonthlyTargets(activeMonthKey);
    if (targets !== null) {
      setMonthlyTargets(targets);
    }
  }, [activeMonthKey, loadMonthlyTargets]);

  const loadTimeblocks = useCallback(async () => {
    try {
      const data = await api.getTimeblocks();
      setTimeblocks(data.timeblocks);
    } catch (err) {
      console.error('Failed to load timeblocks:', err);
    }
  }, []);

  useEffect(() => {
    void loadTimeblocks();
  }, [loadTimeblocks]);

  const dayScopedTimeblocks = useMemo(
    () => timeblocks.filter((tb) => tb.scope !== 'month'),
    [timeblocks]
  );

  const openTimeblockModal = useCallback(
    (opts?: {
      timeblock?: Timeblock | null;
      startDate?: string;
      endDate?: string;
      defaultMode?: 'timed' | 'all-day' | 'month';
    }) => {
      setError(null);
      setHoveredCalendarItem(null);
      setEditingTimeblock(opts?.timeblock ?? null);
      const fallbackDate = opts?.startDate || selectedDateKey;
      setTbModalStartDate(fallbackDate);
      setTbModalEndDate(opts?.endDate || fallbackDate);
      setTbModalDefaultMode(opts?.defaultMode || 'timed');
      setTimeblockModalOpen(true);
    },
    [selectedDateKey]
  );

  function startTbDateDrag(dateKey: string, e: React.MouseEvent) {
    if (isDragMode || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, input, a')) return;
    const next = { anchor: dateKey, current: dateKey, active: false };
    tbDragRangeRef.current = next;
    setTbDragRange(next);
  }

  function moveTbDateDrag(dateKey: string) {
    const cur = tbDragRangeRef.current;
    if (!cur || cur.current === dateKey) return;
    const next = {
      ...cur,
      current: dateKey,
      active: cur.active || dateKey !== cur.anchor,
    };
    tbDragRangeRef.current = next;
    setTbDragRange(next);
  }

  useEffect(() => {
    if (!tbDragRange) return;
    const handleMouseUp = () => {
      const cur = tbDragRangeRef.current;
      tbDragRangeRef.current = null;
      setTbDragRange(null);
      if (cur?.active) {
        suppressDayClickRef.current = true;
        window.setTimeout(() => {
          suppressDayClickRef.current = false;
        }, 0);
        const [s, e] =
          cur.anchor <= cur.current
            ? [cur.anchor, cur.current]
            : [cur.current, cur.anchor];
        openTimeblockModal({
          startDate: s,
          endDate: e,
          defaultMode: 'all-day',
        });
      }
    };
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, [tbDragRange, openTimeblockModal]);

  function getTimeblocksForDate(dateKey: string): Timeblock[] {
    return dayScopedTimeblocks.filter(
      (tb) => tb.start_date <= dateKey && dateKey <= tb.end_date
    );
  }

  async function handleDeleteTimeblockQuick(tbId: number) {
    setBusy(true);
    setError(null);
    try {
      await api.deleteTimeblock(tbId);
      await loadTimeblocks();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to delete timeblock'
      );
    } finally {
      setBusy(false);
    }
  }

  const boardById = useMemo(() => {
    const map = new Map<number, TaskBoard>();
    for (const board of boards) {
      map.set(board.id, board);
    }
    return map;
  }, [boards]);

  const monthlyTargetSummaries = useMemo(() => {
    let totalDone = 0;
    let totalCount = 0;
    let completedTargetsCount = 0;
    const entries = monthlyTargets
      .map((target) => {
        const board = boardById.get(target.board_id);
        if (!board) return null;
        const progress = computeTargetProgress(target, board);
        totalDone += progress.done;
        totalCount += progress.total;
        if (target.completed) completedTargetsCount += 1;
        return { target, board, progress };
      })
      .filter(
        (
          entry
        ): entry is {
          target: MonthlyTarget;
          board: TaskBoard;
          progress: { done: number; total: number };
        } => entry !== null
      );

    return { entries, totalDone, totalCount, completedTargetsCount };
  }, [monthlyTargets, boardById]);

  // Period stats (visible window + today)
  const periodStats = useMemo(() => {
    const visibleSet = new Set(visibleDateKeys);
    let visibleFocusSeconds = 0;
    let todayFocusSeconds = 0;

    for (const s of focusSessions) {
      if (visibleSet.has(s.session_date)) {
        visibleFocusSeconds += s.duration_seconds;
      }
      if (s.session_date === todayKey) {
        todayFocusSeconds += s.duration_seconds;
      }
    }

    return {
      visibleFocusSeconds,
      todayFocusSeconds,
    };
  }, [visibleDateKeys, focusSessions, todayKey]);

  // Selected Day Inspector data
  const selectedDayItems = useMemo(() => {
    const items = [...(scheduledItemsByDate.get(selectedDateKey) || [])];
    items.sort((a, b) => {
      const ta = a.scheduled_time || '99:99';
      const tb = b.scheduled_time || '99:99';
      if (ta !== tb) return ta.localeCompare(tb);
      if (a.completed !== b.completed) {
        return Number(a.completed) - Number(b.completed);
      }
      if (a.kind !== b.kind) return a.kind === 'task' ? -1 : 1;
      return 0;
    });
    return items;
  }, [scheduledItemsByDate, selectedDateKey]);

  const selectedDaySessions = useMemo(() => {
    const list = [...(sessionsByDate.get(selectedDateKey) || [])];
    list.sort(
      (a, b) =>
        new Date(a.started_at).getTime() - new Date(b.started_at).getTime()
    );
    return list;
  }, [sessionsByDate, selectedDateKey]);

  const selectedDayFocusSeconds = useMemo(
    () =>
      selectedDaySessions.reduce((sum, s) => sum + (s.duration_seconds || 0), 0),
    [selectedDaySessions]
  );

  const selectedDayBoardBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { name: string; color: string; seconds: number }
    >();
    for (const s of selectedDaySessions) {
      const key = s.board_name || 'Focus';
      const prev = map.get(key) || {
        name: key,
        color: s.board_color || '#FFFFFF',
        seconds: 0,
      };
      prev.seconds += s.duration_seconds || 0;
      map.set(key, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.seconds - a.seconds);
  }, [selectedDaySessions]);

  const editingItemObj = useMemo<CalendarItem | null>(() => {
    if (scheduleMode !== 'existing' || !modalTaskId) return null;
    if (modalSubtaskId) {
      return (
        effectiveCalendarItems.find(
          (item) =>
            item.kind === 'subtask' &&
            String(item.subtask.id) === modalSubtaskId
        ) || null
      );
    }
    return (
      effectiveCalendarItems.find(
        (item) => item.kind === 'task' && String(item.task.id) === modalTaskId
      ) || null
    );
  }, [effectiveCalendarItems, modalTaskId, modalSubtaskId, scheduleMode]);

  function stepPeriod(dir: -1 | 1) {
    if (viewMode === 'day') {
      const next = shiftDateKey(anchorDateKey, dir);
      setAnchorDateKey(next);
      setSelectedDateKey(next);
      return;
    }
    if (viewMode === 'week') {
      const nextAnchor = shiftDateKey(anchorDateKey, dir * 7);
      setAnchorDateKey(nextAnchor);
      setSelectedDateKey(shiftDateKey(selectedDateKey, dir * 7));
      return;
    }
    if (viewMode === 'year') {
      const nextYear = shiftMonthKey(anchorDateKey, dir * 12);
      setAnchorDateKey(nextYear);
      setSelectedDateKey(nextYear);
      return;
    }
    const nextMonth = shiftMonthKey(anchorDateKey, dir);
    setAnchorDateKey(nextMonth);
    setSelectedDateKey(nextMonth);
  }

  function jumpToToday() {
    setAnchorDateKey(todayKey);
    setSelectedDateKey(todayKey);
  }

  function handleSelectDay(dateKey: string, switchToDay = false) {
    if (suppressDayClickRef.current) return;
    setSelectedDateKey(dateKey);
    if (switchToDay) {
      setAnchorDateKey(dateKey);
      setViewMode('day');
    }
  }

  function openScheduleModal(opts?: {
    dateKey?: string;
    time?: string;
    item?: CalendarItem;
  }) {
    setError(null);
    setHoveredCalendarItem(null);
    const targetDate = opts?.dateKey || selectedDateKey || todayKey;
    setModalDate(targetDate);

    if (opts?.item) {
      setScheduleMode('existing');
      setModalTaskId(String(opts.item.task.id));
      setModalSubtaskId(
        opts.item.kind === 'subtask' ? String(opts.item.subtask.id) : ''
      );
      setModalTime(opts.time ?? opts.item.scheduled_time ?? '');
      setModalDuration(opts.item.scheduled_duration_minutes ?? null);
    } else {
      const preferred = unscheduledItems[0] || flatCalendarItems[0] || null;
      if (preferred) {
        setScheduleMode('existing');
        setModalTaskId(String(preferred.task.id));
        setModalSubtaskId(
          preferred.kind === 'subtask' ? String(preferred.subtask.id) : ''
        );
      } else if (allProjects[0]) {
        setScheduleMode('new-task');
        setModalProjectId(String(allProjects[0].project.id));
        setModalTaskId('');
        setModalSubtaskId('');
      } else {
        setModalTaskId('');
        setModalSubtaskId('');
      }
      setModalTime(opts?.time ?? '');
      setModalDuration(
        preferred ? (preferred.scheduled_duration_minutes ?? null) : null
      );
    }

    if (allProjects[0] && !modalProjectId) {
      setModalProjectId(String(allProjects[0].project.id));
    }
    setModalNewTaskTitle('');
    setModalNewSubtaskTitle('');
    setScheduleModalOpen(true);
  }

  function openLogSessionModal(opts?: { dateKey?: string; taskId?: number }) {
    setError(null);
    setLogDate(opts?.dateKey || selectedDateKey || todayKey);
    const preferred =
      (opts?.taskId
        ? flatTasks.find((f) => f.task.id === opts.taskId)
        : null) ||
      flatTasks[0] ||
      null;
    setLogTaskId(preferred ? String(preferred.task.id) : '');
    setLogSubtaskId('');
    setLogStartTime('09:00');
    setLogDurationMins(25);
    setLogTimerMode('pomodoro');
    setLogModalOpen(true);
  }

  async function runAction(fn: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Calendar action failed');
    } finally {
      setBusy(false);
    }
  }

  async function updateItemSchedule(
    item: CalendarItem,
    payload: {
      scheduled_date?: string | null;
      scheduled_time?: string | null;
      scheduled_duration_minutes?: number | null;
    }
  ) {
    if (item.kind === 'task') {
      await api.updateTask(item.id, payload);
    } else {
      await api.updateSubtask(item.id, payload);
    }
  }

  function startWorkForItem(item: CalendarItem) {
    onStartWork({
      boardId: item.board.id,
      projectId: item.project.id,
      taskId: item.task.id,
      subtaskId: item.kind === 'subtask' ? item.subtask.id : null,
    });
  }

  async function handleToggleItemDone(item: CalendarItem) {
    await runAction(async () => {
      if (item.kind === 'task') {
        const nextCompleted = !item.task.completed;
        await api.updateTask(item.task.id, { completed: nextCompleted });
        const subs = item.task.subtasks.filter(
          (s) => s.completed !== nextCompleted
        );
        if (subs.length > 0) {
          await Promise.all(
            subs.map((s) => api.updateSubtask(s.id, { completed: nextCompleted }))
          );
        }
      } else {
        await api.updateSubtask(item.subtask.id, {
          completed: !item.subtask.completed,
        });
      }
    });
  }

  async function handleSaveScheduleModal(e: React.FormEvent) {
    e.preventDefault();
    if (!modalDate) return;

    await runAction(async () => {
      if (scheduleMode === 'new-task') {
        const pid = Number(modalProjectId);
        const title = modalNewTaskTitle.trim();
        if (!pid || !title) {
          throw new Error('Select a project and enter a task title.');
        }
        await api.createTask({
          project_id: pid,
          title,
          scheduled_date: modalDate,
          scheduled_time: modalTime || null,
          scheduled_duration_minutes: modalDuration,
        });
      } else if (scheduleMode === 'new-subtask') {
        const tid = Number(modalTaskId);
        const title = modalNewSubtaskTitle.trim();
        if (!tid || !title) {
          throw new Error('Select a parent task and enter a subtask title.');
        }
        await api.createSubtask({
          task_id: tid,
          title,
          scheduled_date: modalDate,
          scheduled_time: modalTime || null,
          scheduled_duration_minutes: modalDuration,
        });
      } else {
        const tid = Number(modalTaskId);
        if (!tid) {
          throw new Error('Please choose a task or subtask to schedule.');
        }
        const payload = {
          scheduled_date: modalDate,
          scheduled_time: modalTime || null,
          scheduled_duration_minutes: modalDuration,
        };
        if (modalSubtaskId) {
          await api.updateSubtask(Number(modalSubtaskId), payload);
        } else {
          await api.updateTask(tid, payload);
        }
      }
      setSelectedDateKey(modalDate);
      setScheduleModalOpen(false);
    });
  }

  async function handleUnscheduleItem(item: CalendarItem) {
    await runAction(async () => {
      await updateItemSchedule(item, {
        scheduled_date: null,
        scheduled_time: null,
        scheduled_duration_minutes: null,
      });
      setScheduleModalOpen(false);
    });
  }

  async function handleSaveLogSession(e: React.FormEvent) {
    e.preventDefault();
    const tid = Number(logTaskId);
    if (!tid) {
      setError('Please select a task for this focus session.');
      return;
    }

    await runAction(async () => {
      await api.createFocusSession({
        task_id: tid,
        subtask_id: logSubtaskId ? Number(logSubtaskId) : null,
        duration_minutes: Math.max(1, Math.min(720, Number(logDurationMins) || 25)),
        session_date: logDate,
        start_time: logStartTime || null,
        mode: logTimerMode,
        tz_offset_minutes: new Date().getTimezoneOffset(),
      });
      setSelectedDateKey(logDate);
      setLogModalOpen(false);
    });
  }

  async function handleDeleteSession(sessionId: number) {
    await runAction(async () => {
      await api.deleteFocusSession(sessionId);
    });
  }

  function showItemHoverCard(
    e: React.MouseEvent<HTMLElement>,
    item: CalendarItem
  ) {
    if (draggingItemKey !== null) return;
    const r = e.currentTarget.getBoundingClientRect();
    setHoveredCalendarItem({
      item,
      rect: {
        top: r.top,
        left: r.left,
        bottom: r.bottom,
        width: r.width,
      },
    });
  }

  function hideItemHoverCard() {
    setHoveredCalendarItem(null);
  }

  function clearCalendarDrag() {
    draggingItemKeyRef.current = null;
    setDraggingItemKey(null);
    setDragPreview(null);
  }

  function setDragPreviewIfChanged(next: CalendarDropPreview | null) {
    setDragPreview((prev) => {
      if (prev === null && next === null) return prev;
      if (prev && next && prev.kind === next.kind) {
        if (prev.kind === 'unschedule' && next.kind === 'unschedule') {
          return prev;
        }
        if (
          (prev.kind === 'month' && next.kind === 'month') ||
          (prev.kind === 'all-day' && next.kind === 'all-day')
        ) {
          if (prev.dateKey === next.dateKey) return prev;
        }
        if (
          prev.kind === 'timed' &&
          next.kind === 'timed' &&
          prev.dateKey === next.dateKey &&
          prev.time === next.time
        ) {
          return prev;
        }
      }
      return next;
    });
  }

  function handleItemDragStart(e: React.DragEvent, item: CalendarItem) {
    if (!isDragMode || busy) {
      e.preventDefault();
      return;
    }
    e.stopPropagation();
    setHoveredCalendarItem(null);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', item.key);
    draggingItemKeyRef.current = item.key;
    setDragPreview(null);
    window.requestAnimationFrame(() => {
      setDraggingItemKey(item.key);
    });
  }

  function handleItemDragEnd() {
    clearCalendarDrag();
  }

  function getDraggedItem(e: React.DragEvent): CalendarItem | null {
    const rawKey = e.dataTransfer.getData('text/plain');
    const targetKey = rawKey || draggingItemKeyRef.current || draggingItemKey;
    if (!targetKey) return null;
    return (
      effectiveCalendarItems.find((item) => item.key === targetKey) || null
    );
  }

  async function handleDropOnDate(
    e: React.DragEvent,
    dateKey: string,
    mode: 'keep-time' | 'all-day' | 'timed',
    timeStr?: string
  ) {
    e.preventDefault();
    e.stopPropagation();
    const item = getDraggedItem(e);
    clearCalendarDrag();
    if (!item) return;

    const nextDate = dateKey;
    const nextTime =
      mode === 'all-day'
        ? null
        : mode === 'timed'
          ? timeStr || null
          : item.scheduled_time || null;

    if (
      item.scheduled_date === nextDate &&
      (item.scheduled_time || null) === nextTime
    ) {
      return;
    }

    setOptimisticPatch({
      key: item.key,
      scheduled_date: nextDate,
      scheduled_time: nextTime,
    });
    try {
      await runAction(async () => {
        await updateItemSchedule(item, {
          scheduled_date: nextDate,
          scheduled_time: nextTime,
        });
        setSelectedDateKey(nextDate);
      });
    } finally {
      setOptimisticPatch(null);
    }
  }

  async function handleDropToUnschedule(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    const item = getDraggedItem(e);
    clearCalendarDrag();
    if (!item || !item.scheduled_date) return;

    setOptimisticPatch({
      key: item.key,
      scheduled_date: null,
      scheduled_time: null,
      scheduled_duration_minutes: null,
    });
    try {
      await runAction(async () => {
        await updateItemSchedule(item, {
          scheduled_date: null,
          scheduled_time: null,
          scheduled_duration_minutes: null,
        });
      });
    } finally {
      setOptimisticPatch(null);
    }
  }

  const timelineDays =
    viewMode === 'day' ? [anchorDateKey] : getWeekDateKeys(anchorDateKey);
  const maxBoardDaySeconds = Math.max(
    1,
    ...selectedDayBoardBreakdown.map((b) => b.seconds)
  );
  const isUnscheduleDropHover =
    isDragMode && dragPreview?.kind === 'unschedule';
  const showUnscheduleProjection = Boolean(
    draggedItem && draggedItem.scheduled_date && isUnscheduleDropHover
  );

  return (
    <div className="relative z-10 w-full max-w-[1400px] mx-auto px-4 sm:px-8 pt-14 sm:pt-16 pb-28">
      {/* Top Header & Single-Line Navigation Bar */}
      <div className="mb-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start gap-4 lg:gap-6">
          <div className="shrink-0">
            <div className="flex items-center gap-2.5 mb-2 min-h-[26px]">
              <button
                type="button"
                onClick={onBackHome}
                title="Back to Home"
                className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.04] hover:border-white/35 hover:text-white px-2.5 py-1 text-[11px] font-medium text-zinc-400 transition"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>Home</span>
              </button>
              <span className="text-[10px] font-mono uppercase tracking-[0.22em] text-zinc-500">
                TIMELINE // SCHEDULE &amp; FOCUS HISTORY
              </span>
            </div>

            <h1 className="text-2xl sm:text-4xl font-bold tracking-[-0.03em] text-white inline-flex items-center gap-2">
              <span>{formatPeriodHeading(viewMode, anchorDateKey)}</span>
              <span
                aria-hidden="true"
                className="inline-block w-[3px] h-6 sm:h-8 bg-white rounded-[1px] shadow-[0_0_10px_rgba(255,255,255,0.9)] animate-kanso-caret"
              />
            </h1>

            {/* Six subtle dots divider */}
            <div
              aria-hidden="true"
              className="mt-2.5 flex items-center gap-1.5"
            >
              {Array.from({ length: 6 }).map((_, i) => (
                <span
                  key={i}
                  className="h-1 w-1 rounded-full bg-zinc-500/80"
                />
              ))}
            </div>
          </div>

          {/* Right of Period Heading: Structured Monthly Target Pills */}
          {monthlyTargetSummaries.entries.length > 0 && (
            <div className="min-w-0 flex-1 lg:border-l lg:border-white/10 lg:pl-6">
              <div className="flex items-center gap-2 mb-2 min-h-[26px]">
                <span className="text-[10px] font-mono uppercase tracking-[0.22em] text-zinc-500">
                  {shortMonthLabel.toUpperCase()}_TARGETS //{' '}
                  {monthlyTargetSummaries.totalCount > 0
                    ? `${monthlyTargetSummaries.totalDone}/${monthlyTargetSummaries.totalCount} MILESTONES`
                    : `${monthlyTargetSummaries.completedTargetsCount}/${monthlyTargetSummaries.entries.length} DONE`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {monthlyTargetSummaries.entries.map(
                  ({ target, board, progress }) => {
                    const isComplete =
                      target.completed ||
                      (progress.total > 0 && progress.done === progress.total);
                    return (
                      <button
                        key={target.id}
                        type="button"
                        onClick={() => {
                          setTargetsModalBoardId(board.id);
                          setTargetsModalOpen(true);
                        }}
                        title={`${board.name}: ${target.title}`}
                        style={{ borderColor: `${board.color}38` }}
                        className="inline-flex items-center gap-2 rounded-xl border bg-[#121216]/85 hover:bg-white/[0.08] px-3 py-1.5 text-left transition"
                      >
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{
                            backgroundColor: board.color,
                            boxShadow: `0 0 6px ${board.color}70`,
                          }}
                        />
                        <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 shrink-0">
                          {board.name}
                        </span>
                        <span className="text-zinc-600 text-xs">/</span>
                        <span
                          className={`text-xs font-medium max-w-[180px] truncate ${
                            target.completed
                              ? 'line-through text-zinc-400'
                              : 'text-zinc-100'
                          }`}
                        >
                          {target.title}
                        </span>
                        {progress.total > 0 ? (
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-mono shrink-0 ${
                              isComplete
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-white/[0.06] text-zinc-300'
                            }`}
                          >
                            {progress.done}/{progress.total}
                          </span>
                        ) : target.completed ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-mono text-emerald-300 shrink-0">
                            <Check className="w-2.5 h-2.5 stroke-[2.5]" />
                            <span>Done</span>
                          </span>
                        ) : null}
                      </button>
                    );
                  }
                )}
              </div>
            </div>
          )}
        </div>

        {/* Single-Line Summary Pills + Toolbar Controls */}
        <div className="flex items-center justify-between gap-2.5 flex-nowrap whitespace-nowrap overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          {/* Left: Live Summary Pills + Monthly Target Trigger */}
          <div className="flex items-center gap-1.5 flex-nowrap shrink-0">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-2.5 py-1 text-xs font-mono text-zinc-300 shrink-0">
              <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>
                Today: {formatLoggedDuration(periodStats.todayFocusSeconds)}
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-2.5 py-1 text-xs font-mono text-zinc-300 shrink-0">
              <Timer className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span>
                {viewMode === 'day'
                  ? 'Day'
                  : viewMode === 'week'
                    ? 'Week'
                    : viewMode === 'month'
                      ? 'Month'
                      : 'Year'}
                : {formatLoggedDuration(periodStats.visibleFocusSeconds)}
              </span>
            </span>

            <button
              type="button"
              onClick={() => {
                setTargetsModalBoardId(null);
                setTargetsModalOpen(true);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition shrink-0 ${
                monthlyTargetSummaries.entries.length === 0
                  ? 'border-dashed border-white/20 bg-white/[0.02] text-zinc-300 hover:border-white/40 hover:text-white'
                  : 'border-white/20 bg-white/[0.06] text-white hover:border-white/40'
              }`}
            >
              <Target className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
              {monthlyTargetSummaries.entries.length === 0 ? (
                <span>+ {shortMonthLabel} Targets</span>
              ) : (
                <span className="font-mono">
                  {shortMonthLabel} Targets ·{' '}
                  {monthlyTargetSummaries.totalCount > 0
                    ? `${monthlyTargetSummaries.totalDone}/${monthlyTargetSummaries.totalCount}`
                    : `${monthlyTargetSummaries.entries.length} set`}
                </span>
              )}
            </button>
          </div>

          {/* Right: Period Navigation, View Switcher, Primary Actions */}
          <div className="flex items-center gap-2 flex-nowrap shrink-0">
            {/* Date Stepper */}
            <div className="inline-flex items-center rounded-full border border-white/15 bg-[#121216] p-1 shrink-0">
              <button
                type="button"
                onClick={() => stepPeriod(-1)}
                aria-label="Previous period"
                className="rounded-full p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={jumpToToday}
                className="rounded-full px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-white/10 transition"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => stepPeriod(1)}
                aria-label="Next period"
                className="rounded-full p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Day / Week / Month / Year Switcher */}
            <div className="inline-flex items-center rounded-full border border-white/15 bg-[#121216] p-1 shrink-0">
              {(['day', 'week', 'month', 'year'] as CalendarMode[]).map(
                (mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setViewMode(mode);
                    setAnchorDateKey(selectedDateKey);
                  }}
                  className={`rounded-full px-3 py-1 text-xs capitalize transition ${
                    viewMode === mode
                      ? 'bg-white text-[#0A0A0C] font-semibold'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {mode}
                </button>
              )
              )}
            </div>

            {/* Primary Actions */}
            <button
              type="button"
              onClick={() => {
                setIsDragMode((prev) => !prev);
                clearCalendarDrag();
              }}
              title="Toggle drag-and-drop rescheduling mode"
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition shrink-0 ${
                isDragMode
                  ? 'border-sky-400/60 bg-sky-500/15 text-sky-200 shadow-[0_0_20px_rgba(56,189,248,0.2)]'
                  : 'border-white/15 bg-[#121216] text-zinc-300 hover:border-white/35 hover:text-white'
              }`}
            >
              <Move className="w-3.5 h-3.5 shrink-0" />
              <span>Drag Mode</span>
            </button>

            <button
              type="button"
              onClick={() => openTimeblockModal()}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.05] hover:bg-white/[0.12] px-3.5 py-2 text-xs font-semibold text-white transition shrink-0"
            >
              <CalendarRange className="w-3.5 h-3.5 shrink-0" />
              <span>Timeblock</span>
            </button>

            <button
              type="button"
              onClick={() => openScheduleModal({ dateKey: selectedDateKey })}
              className="inline-flex items-center gap-1.5 rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 px-3.5 py-2 text-xs font-semibold shadow-[0_0_24px_rgba(255,255,255,0.14)] transition shrink-0"
            >
              <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
              <span>Schedule</span>
            </button>

            <button
              type="button"
              onClick={() => openLogSessionModal({ dateKey: selectedDateKey })}
              disabled={flatTasks.length === 0}
              title={
                flatTasks.length === 0
                  ? 'Create a task first to log focus sessions'
                  : 'Manually log a completed focus session'
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-40 disabled:cursor-not-allowed px-3.5 py-2 text-xs font-semibold text-white transition shrink-0"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Log Session</span>
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="mb-5 flex items-center justify-between rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Split Grid: Calendar Surface + Selected Day Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left/Center Surface: Week / Day Timeline OR Month Grid */}
        <section className="lg:col-span-8 rounded-3xl border border-white/15 bg-[#121216]/90 backdrop-blur-xl overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
          {viewMode === 'year' ? (
            <YearCalendarGrid
              year={parseLocalDateKey(anchorDateKey).getFullYear()}
              todayKey={todayKey}
              selectedDateKey={selectedDateKey}
              scheduledItemsByDate={scheduledItemsByDate}
              sessionsByDate={sessionsByDate}
              timeblocks={timeblocks}
              onOpenMonth={(firstOfMonthKey) => {
                setAnchorDateKey(firstOfMonthKey);
                setSelectedDateKey(firstOfMonthKey);
                setViewMode('month');
              }}
              onEditTimeblock={(tb) => openTimeblockModal({ timeblock: tb })}
              onCreateMonthTimeblock={(startDate, endDate) =>
                openTimeblockModal({
                  startDate,
                  endDate,
                  defaultMode: 'month',
                })
              }
            />
          ) : viewMode === 'month' ? (
            <div className="p-4 sm:p-5">
              {/* Weekday Header */}
              <div className="grid grid-cols-7 gap-2 mb-2.5">
                {WEEKDAY_LABELS.map((label) => (
                  <div
                    key={label}
                    className="text-center text-xs font-medium text-zinc-500 py-1"
                  >
                    {label}
                  </div>
                ))}
              </div>

              {/* Month Grid Cells (week rows with connected highlighter overlay) */}
              <div className={`space-y-3 ${tbDragRange?.active ? 'select-none' : ''}`}>
                {monthWeeks.map((weekCells) => {
                  const weekStart = weekCells[0].dateKey;
                  const weekEnd = weekCells[weekCells.length - 1].dateKey;
                  const weekTimeblocks = dayScopedTimeblocks.filter(
                    (tb) => tb.end_date >= weekStart && tb.start_date <= weekEnd
                  );

                  const dragBounds = tbDragRange?.active
                    ? tbDragRange.anchor <= tbDragRange.current
                      ? { start: tbDragRange.anchor, end: tbDragRange.current }
                      : { start: tbDragRange.current, end: tbDragRange.anchor }
                    : null;
                  const weekDragOverlaps = Boolean(
                    dragBounds &&
                      dragBounds.end >= weekStart &&
                      dragBounds.start <= weekEnd
                  );

                  return (
                    <div key={weekStart} className="relative">
                      <div className="grid grid-cols-7 gap-2">
                        {weekCells.map(({ dateKey, inMonth }) => {
                          const d = parseLocalDateKey(dateKey);
                          const isToday = dateKey === todayKey;
                          const isSelected = dateKey === selectedDateKey;
                          const dayItems =
                            scheduledItemsByDate.get(dateKey) || [];
                          const daySessions = sessionsByDate.get(dateKey) || [];
                          const dayFocusSecs = daySessions.reduce(
                            (sum, s) => sum + (s.duration_seconds || 0),
                            0
                          );

                          const isMonthDropHover =
                            isDragMode &&
                            dragPreview?.kind === 'month' &&
                            dragPreview.dateKey === dateKey;
                          const showMonthProjection = Boolean(
                            draggedItem &&
                              isMonthDropHover &&
                              draggedItem.scheduled_date !== dateKey
                          );
                          const maxMonthItems = showMonthProjection
                            ? 5
                            : isDragMode
                              ? 6
                              : 3;

                          return (
                            <div
                              key={dateKey}
                              onMouseDown={(e) => startTbDateDrag(dateKey, e)}
                              onMouseEnter={() => moveTbDateDrag(dateKey)}
                              onClick={() => handleSelectDay(dateKey, false)}
                              onDoubleClick={() =>
                                handleSelectDay(dateKey, true)
                              }
                              onDragOver={
                                isDragMode
                                  ? (e) => {
                                      e.preventDefault();
                                      e.dataTransfer.dropEffect = 'move';
                                      setDragPreviewIfChanged({
                                        kind: 'month',
                                        dateKey,
                                      });
                                    }
                                  : undefined
                              }
                              onDragLeave={
                                isDragMode
                                  ? (e) => {
                                      if (
                                        e.currentTarget.contains(
                                          e.relatedTarget as Node
                                        )
                                      ) {
                                        return;
                                      }
                                      setDragPreview((prev) =>
                                        prev?.kind === 'month' &&
                                        prev.dateKey === dateKey
                                          ? null
                                          : prev
                                      );
                                    }
                                  : undefined
                              }
                              onDrop={
                                isDragMode
                                  ? (e) =>
                                      void handleDropOnDate(
                                        e,
                                        dateKey,
                                        'keep-time'
                                      )
                                  : undefined
                              }
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  handleSelectDay(dateKey, false);
                                }
                              }}
                              className={`group relative z-10 min-h-[102px] sm:min-h-[118px] rounded-2xl border p-2 text-left flex flex-col justify-between transition cursor-pointer ${
                                isMonthDropHover
                                  ? 'border-sky-400/50 bg-sky-500/[0.06]'
                                  : isSelected
                                    ? 'border-white/40 bg-[#15151C]'
                                    : inMonth
                                      ? 'border-white/10 bg-[#0C0C10] hover:border-white/30'
                                      : 'border-white/[0.05] bg-[#09090C] opacity-50 hover:opacity-80'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span
                                  className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-mono ${
                                    isToday
                                      ? 'bg-white text-[#0A0A0C] font-bold'
                                      : isSelected
                                        ? 'bg-white/20 text-white font-semibold'
                                        : 'text-zinc-300'
                                  }`}
                                >
                                  {d.getDate()}
                                </span>

                                <div className="flex items-center gap-1">
                                  {dayFocusSecs > 0 && (
                                    <span className="rounded-full bg-emerald-500/15 border border-emerald-400/35 px-1.5 py-0.5 text-[9px] font-mono text-emerald-300">
                                      {formatLoggedDuration(dayFocusSecs)}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openScheduleModal({ dateKey });
                                    }}
                                    title="Schedule task on this date"
                                    className="opacity-0 group-hover:opacity-100 rounded-full p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white transition"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>

                              <div className="mt-1.5 space-y-1 overflow-hidden">
                                <LayoutGroup id={`month-${dateKey}`}>
                                  <AnimatePresence initial={false}>
                                    {showMonthProjection && draggedItem && (
                                      <motion.div
                                        key={PREVIEW_ITEM_KEY}
                                        layout="position"
                                        initial={{
                                          opacity: 0,
                                          y: -4,
                                          scale: 0.95,
                                        }}
                                        animate={{ opacity: 1, y: 0, scale: 1 }}
                                        exit={{
                                          opacity: 0,
                                          y: -4,
                                          scale: 0.95,
                                        }}
                                        transition={CALENDAR_SPRING}
                                        className="pointer-events-none flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] truncate border border-dashed border-sky-400/80 bg-sky-500/[0.14] shadow-[0_0_16px_rgba(56,189,248,0.2)]"
                                      >
                                        <span
                                          className="h-1.5 w-1.5 rounded-full shrink-0"
                                          style={{
                                            backgroundColor:
                                              draggedItem.board.color,
                                            boxShadow: `0 0 6px ${draggedItem.board.color}80`,
                                          }}
                                        />
                                        {draggedItem.kind === 'subtask' && (
                                          <CornerDownRight className="w-2.5 h-2.5 text-sky-300 shrink-0" />
                                        )}
                                        <span className="truncate text-sky-100 font-medium">
                                          {draggedItem.scheduled_time
                                            ? `${draggedItem.scheduled_time} `
                                            : ''}
                                          {draggedItem.title}
                                        </span>
                                      </motion.div>
                                    )}
                                  </AnimatePresence>
                                  {dayItems
                                    .slice(0, maxMonthItems)
                                    .map((item) => (
                                      <motion.div
                                        key={item.key}
                                        layout="position"
                                        transition={CALENDAR_SPRING}
                                      >
                                        <div
                                          draggable={isDragMode}
                                          onDragStart={(e) =>
                                            handleItemDragStart(e, item)
                                          }
                                          onDragEnd={handleItemDragEnd}
                                          onMouseEnter={(e) =>
                                            showItemHoverCard(e, item)
                                          }
                                          onMouseLeave={hideItemHoverCard}
                                          className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] truncate bg-white/[0.05] border ${
                                            item.kind === 'subtask'
                                              ? 'border-dashed border-white/[0.14]'
                                              : 'border-white/[0.08]'
                                          } ${
                                            isDragMode
                                              ? 'cursor-grab active:cursor-grabbing hover:border-sky-400/50'
                                              : ''
                                          } ${
                                            draggingItemKey === item.key
                                              ? 'opacity-25 !border-dashed border-white/25 pointer-events-none'
                                              : ''
                                          }`}
                                        >
                                          {isDragMode && (
                                            <GripVertical className="w-2.5 h-2.5 text-zinc-500 shrink-0" />
                                          )}
                                          <span
                                            className="h-1.5 w-1.5 rounded-full shrink-0"
                                            style={{
                                              backgroundColor: item.board.color,
                                              boxShadow: `0 0 6px ${item.board.color}60`,
                                            }}
                                          />
                                          {item.kind === 'subtask' && (
                                            <CornerDownRight className="w-2.5 h-2.5 text-zinc-400 shrink-0" />
                                          )}
                                          <span
                                            className={`truncate ${
                                              item.completed
                                                ? 'line-through text-zinc-500'
                                                : 'text-zinc-200'
                                            }`}
                                          >
                                            {item.scheduled_time
                                              ? `${item.scheduled_time} `
                                              : ''}
                                            {item.title}
                                          </span>
                                        </div>
                                      </motion.div>
                                    ))}
                                </LayoutGroup>
                                {dayItems.length > maxMonthItems && (
                                  <p className="text-[9px] font-mono text-zinc-500 px-1">
                                    +{dayItems.length - maxMonthItems} more
                                  </p>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Connected Highlighter Pen Timeblock Overlay */}
                      {(weekTimeblocks.length > 0 || weekDragOverlaps) && (
                        <div className="pointer-events-none absolute inset-0 z-[15] grid grid-cols-7 gap-2">
                          {weekTimeblocks.map((tb, idx) => {
                            const startCol =
                              tb.start_date <= weekStart
                                ? 0
                                : Math.max(
                                    0,
                                    weekCells.findIndex(
                                      (c) => c.dateKey === tb.start_date
                                    )
                                  );
                            const rawEndCol =
                              tb.end_date >= weekEnd
                                ? 6
                                : weekCells.findIndex(
                                    (c) => c.dateKey === tb.end_date
                                  );
                            const endCol = rawEndCol === -1 ? 6 : rawEndCol;
                            const continuesLeft = tb.start_date < weekStart;
                            const continuesRight = tb.end_date > weekEnd;

                            return (
                              <div
                                key={`tb-week-${weekStart}-${tb.id}`}
                                style={{
                                  gridColumn: `${startCol + 1} / ${endCol + 2}`,
                                  gridRow: 1,
                                  backgroundColor: `${tb.color}1E`,
                                  borderColor: `${tb.color}70`,
                                  boxShadow: `inset 0 0 24px ${tb.color}14`,
                                }}
                                className={`relative h-full border-y-[1.5px] ${
                                  continuesLeft
                                    ? 'rounded-l-none border-l-0'
                                    : 'rounded-l-2xl border-l-[2px]'
                                } ${
                                  continuesRight
                                    ? 'rounded-r-none border-r-0'
                                    : 'rounded-r-2xl border-r-[2px]'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openTimeblockModal({ timeblock: tb });
                                  }}
                                  title={`${tb.label}${
                                    tb.start_time && tb.end_time
                                      ? ` (${tb.start_time}–${tb.end_time})`
                                      : ' (All day)'
                                  } — Click to edit`}
                                  style={{
                                    borderColor: `${tb.color}85`,
                                    top: `${-10 + (idx % 2) * 18}px`,
                                  }}
                                  className="pointer-events-auto absolute left-2.5 inline-flex max-w-[calc(100%-20px)] items-center gap-1 rounded-full border bg-[#0C0C10]/95 px-2 py-0.5 text-[10px] font-semibold text-white shadow-md hover:brightness-125 transition"
                                >
                                  <span
                                    className="h-1.5 w-1.5 rounded-full shrink-0"
                                    style={{ backgroundColor: tb.color }}
                                  />
                                  <span className="truncate">{tb.label}</span>
                                  {tb.start_time && tb.end_time && (
                                    <span className="text-[9px] font-mono text-zinc-400 shrink-0">
                                      {tb.start_time}–{tb.end_time}
                                    </span>
                                  )}
                                </button>
                              </div>
                            );
                          })}

                          {weekDragOverlaps && dragBounds && (
                            <div
                              style={{
                                gridColumn: `${
                                  (dragBounds.start <= weekStart
                                    ? 0
                                    : Math.max(
                                        0,
                                        weekCells.findIndex(
                                          (c) => c.dateKey === dragBounds.start
                                        )
                                      )) + 1
                                } / ${
                                  (dragBounds.end >= weekEnd
                                    ? 6
                                    : Math.max(
                                        0,
                                        weekCells.findIndex(
                                          (c) => c.dateKey === dragBounds.end
                                        )
                                      )) + 2
                                }`,
                                gridRow: 1,
                              }}
                              className="relative h-full rounded-2xl border-[1.5px] border-dashed border-sky-400/85 bg-sky-400/[0.16] shadow-[0_0_24px_rgba(56,189,248,0.18)]"
                            >
                              <span className="absolute -top-2.5 left-2.5 inline-flex items-center gap-1 rounded-full border border-sky-400/80 bg-[#0C0C10]/95 px-2 py-0.5 text-[10px] font-semibold text-sky-200 shadow-md">
                                New timeblock
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="mt-3 text-[11px] text-zinc-500 text-right">
                Click a day to inspect · Drag across dates to timeblock ·
                Double-click to open Day timeline
              </p>
            </div>
          ) : (
            /* Week & Day Timeline View */
            <div className="flex flex-col">
              {/* Column Headers + All-Day Unslotted Strip */}
              <div className="overflow-x-auto">
                <div
                  className={`${
                    viewMode === 'week' ? 'min-w-[680px]' : 'w-full'
                  } ${tbDragRange?.active ? 'select-none' : ''}`}
                >
                  {/* Connected All-Day / Multi-Day Timeblock Highlighter Strip */}
                  {(() => {
                    const spanStart = timelineDays[0];
                    const spanEnd = timelineDays[timelineDays.length - 1];
                    const connectedBlocks = dayScopedTimeblocks.filter(
                      (tb) =>
                        !tb.start_time &&
                        tb.end_date >= spanStart &&
                        tb.start_date <= spanEnd
                    );
                    const dragBounds = tbDragRange?.active
                      ? tbDragRange.anchor <= tbDragRange.current
                        ? {
                            start: tbDragRange.anchor,
                            end: tbDragRange.current,
                          }
                        : {
                            start: tbDragRange.current,
                            end: tbDragRange.anchor,
                          }
                      : null;
                    const showDragStrip = Boolean(
                      dragBounds &&
                        dragBounds.end >= spanStart &&
                        dragBounds.start <= spanEnd
                    );

                    if (connectedBlocks.length === 0 && !showDragStrip) {
                      return null;
                    }

                    return (
                      <div className="border-b border-white/[0.08] bg-[#111116] py-1.5 space-y-1">
                        {connectedBlocks.map((tb) => {
                          const startCol =
                            tb.start_date <= spanStart
                              ? 0
                              : Math.max(
                                  0,
                                  timelineDays.indexOf(tb.start_date)
                                );
                          const rawEndCol =
                            tb.end_date >= spanEnd
                              ? timelineDays.length - 1
                              : timelineDays.indexOf(tb.end_date);
                          const endCol =
                            rawEndCol === -1
                              ? timelineDays.length - 1
                              : rawEndCol;
                          const continuesLeft = tb.start_date < spanStart;
                          const continuesRight = tb.end_date > spanEnd;

                          return (
                            <div
                              key={`tb-span-${tb.id}`}
                              className="grid items-center"
                              style={{
                                gridTemplateColumns: `56px repeat(${timelineDays.length}, minmax(0, 1fr))`,
                              }}
                            >
                              <div />
                              <button
                                type="button"
                                onClick={() =>
                                  openTimeblockModal({ timeblock: tb })
                                }
                                title={`${tb.label} — Click to edit`}
                                style={{
                                  gridColumn: `${startCol + 2} / ${endCol + 3}`,
                                  backgroundColor: `${tb.color}24`,
                                  borderColor: `${tb.color}70`,
                                }}
                                className={`mx-1 flex items-center gap-1.5 border-y px-2.5 py-1 text-[11px] text-left hover:brightness-125 transition ${
                                  continuesLeft
                                    ? 'rounded-l-none border-l-0 ml-0'
                                    : 'rounded-l-xl border-l-[2px]'
                                } ${
                                  continuesRight
                                    ? 'rounded-r-none border-r-0 mr-0'
                                    : 'rounded-r-xl border-r-[2px]'
                                }`}
                              >
                                <span
                                  className="h-2 w-2 rounded-full shrink-0"
                                  style={{ backgroundColor: tb.color }}
                                />
                                <span className="truncate font-semibold text-white">
                                  {tb.label}
                                </span>
                              </button>
                            </div>
                          );
                        })}

                        {showDragStrip && dragBounds && (
                          <div
                            className="grid items-center"
                            style={{
                              gridTemplateColumns: `56px repeat(${timelineDays.length}, minmax(0, 1fr))`,
                            }}
                          >
                            <div />
                            <div
                              style={{
                                gridColumn: `${
                                  (dragBounds.start <= spanStart
                                    ? 0
                                    : Math.max(
                                        0,
                                        timelineDays.indexOf(dragBounds.start)
                                      )) + 2
                                } / ${
                                  (dragBounds.end >= spanEnd
                                    ? timelineDays.length - 1
                                    : Math.max(
                                        0,
                                        timelineDays.indexOf(dragBounds.end)
                                      )) + 3
                                }`,
                              }}
                              className="mx-1 rounded-xl border border-dashed border-sky-400/80 bg-sky-400/[0.16] px-2.5 py-1 text-[11px] font-semibold text-sky-200"
                            >
                              New timeblock
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div
                    className="grid border-b border-white/[0.08] bg-[#14141A]"
                    style={{
                      gridTemplateColumns: `56px repeat(${timelineDays.length}, minmax(0, 1fr))`,
                    }}
                  >
                    <div className="p-2 text-[10px] font-medium text-zinc-500 flex items-end justify-center pb-2.5 border-r border-white/[0.06]">
                      All
                    </div>
                    {timelineDays.map((dayKey) => {
                      const d = parseLocalDateKey(dayKey);
                      const isToday = dayKey === todayKey;
                      const isSelected = dayKey === selectedDateKey;
                      const dayItems = scheduledItemsByDate.get(dayKey) || [];
                      const allDayItems = dayItems.filter(
                        (item) => !item.scheduled_time
                      );
                      const dayFocusSecs = (
                        sessionsByDate.get(dayKey) || []
                      ).reduce((s, x) => s + (x.duration_seconds || 0), 0);

                      const isAllDayDropHover =
                        isDragMode &&
                        dragPreview?.kind === 'all-day' &&
                        dragPreview.dateKey === dayKey;
                      const showAllDayProjection = Boolean(
                        draggedItem &&
                          isAllDayDropHover &&
                          !(
                            draggedItem.scheduled_date === dayKey &&
                            !draggedItem.scheduled_time
                          )
                      );
                      const dragBounds = tbDragRange?.active
                        ? tbDragRange.anchor <= tbDragRange.current
                          ? {
                              start: tbDragRange.anchor,
                              end: tbDragRange.current,
                            }
                          : {
                              start: tbDragRange.current,
                              end: tbDragRange.anchor,
                            }
                        : null;
                      const isInTbDrag = Boolean(
                        dragBounds &&
                          dayKey >= dragBounds.start &&
                          dayKey <= dragBounds.end
                      );

                      return (
                        <div
                          key={dayKey}
                          onMouseDown={(e) => startTbDateDrag(dayKey, e)}
                          onMouseEnter={() => moveTbDateDrag(dayKey)}
                          onClick={() => handleSelectDay(dayKey, false)}
                          onDragOver={
                            isDragMode
                              ? (e) => {
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = 'move';
                                  setDragPreviewIfChanged({
                                    kind: 'all-day',
                                    dateKey: dayKey,
                                  });
                                }
                              : undefined
                          }
                          onDragLeave={
                            isDragMode
                              ? (e) => {
                                  if (
                                    e.currentTarget.contains(
                                      e.relatedTarget as Node
                                    )
                                  ) {
                                    return;
                                  }
                                  setDragPreview((prev) =>
                                    prev?.kind === 'all-day' &&
                                    prev.dateKey === dayKey
                                      ? null
                                      : prev
                                  );
                                }
                              : undefined
                          }
                          onDrop={
                            isDragMode
                              ? (e) =>
                                  void handleDropOnDate(e, dayKey, 'all-day')
                              : undefined
                          }
                          className={`border-r last:border-r-0 border-white/[0.06] p-2.5 cursor-pointer transition ${
                            isInTbDrag
                              ? 'bg-sky-400/[0.14]'
                              : isAllDayDropHover
                                ? 'bg-sky-500/[0.06] ring-1 ring-inset ring-sky-400/40'
                                : isSelected
                                  ? 'bg-white/[0.05]'
                                  : 'hover:bg-white/[0.02]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 mb-1.5">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] font-medium text-zinc-400">
                                {d.toLocaleDateString('en-US', {
                                  weekday: 'short',
                                })}
                              </span>
                              <span
                                className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-mono ${
                                  isToday
                                    ? 'bg-white text-[#0A0A0C] font-bold'
                                    : isSelected
                                      ? 'bg-white/20 text-white font-semibold'
                                      : 'text-zinc-200'
                                }`}
                              >
                                {d.getDate()}
                              </span>
                            </div>

                            {dayFocusSecs > 0 && (
                              <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-mono text-emerald-300">
                                {formatLoggedDuration(dayFocusSecs)}
                              </span>
                            )}
                          </div>

                          {/* All-day / unslotted tasks & subtasks */}
                          {(allDayItems.length > 0 || showAllDayProjection) && (
                            <LayoutGroup id={`allday-${dayKey}`}>
                              <div className="space-y-1 mt-1.5">
                                <AnimatePresence initial={false}>
                                  {showAllDayProjection && draggedItem && (
                                    <motion.div
                                      key={PREVIEW_ITEM_KEY}
                                      layout="position"
                                      initial={{ opacity: 0, y: -4, scale: 0.96 }}
                                      animate={{ opacity: 1, y: 0, scale: 1 }}
                                      exit={{ opacity: 0, y: -4, scale: 0.96 }}
                                      transition={CALENDAR_SPRING}
                                      className="pointer-events-none flex items-center gap-1.5 rounded-lg border border-dashed border-sky-400/80 bg-sky-500/[0.14] shadow-[0_0_18px_rgba(56,189,248,0.2)] px-2 py-1 text-[11px]"
                                    >
                                      <span
                                        className="h-1.5 w-1.5 rounded-full shrink-0"
                                        style={{
                                          backgroundColor:
                                            draggedItem.board.color,
                                          boxShadow: `0 0 6px ${draggedItem.board.color}80`,
                                        }}
                                      />
                                      {draggedItem.kind === 'subtask' && (
                                        <CornerDownRight className="w-2.5 h-2.5 text-sky-300 shrink-0" />
                                      )}
                                      <span className="flex-1 min-w-0 truncate text-sky-100 font-medium">
                                        {draggedItem.title}
                                      </span>
                                      <span className="shrink-0 rounded bg-sky-400/20 px-1 py-0.5 text-[9px] font-mono text-sky-200">
                                        All day
                                      </span>
                                    </motion.div>
                                  )}
                                </AnimatePresence>
                                {allDayItems.map((item) => (
                                  <motion.div
                                    key={item.key}
                                    layout="position"
                                    transition={CALENDAR_SPRING}
                                  >
                                    <div
                                      draggable={isDragMode}
                                      onDragStart={(e) =>
                                        handleItemDragStart(e, item)
                                      }
                                      onDragEnd={handleItemDragEnd}
                                      onMouseEnter={(e) =>
                                        showItemHoverCard(e, item)
                                      }
                                      onMouseLeave={hideItemHoverCard}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openScheduleModal({
                                          dateKey: dayKey,
                                          item,
                                        });
                                      }}
                                      className={`group/allday flex items-center gap-1.5 rounded-lg border bg-[#0A0A0C] hover:border-white/35 hover:bg-[#13131A] px-2 py-1 text-[11px] transition ${
                                        item.kind === 'subtask'
                                          ? 'border-dashed border-white/20'
                                          : 'border-white/15'
                                      } ${
                                        isDragMode
                                          ? 'cursor-grab active:cursor-grabbing hover:border-sky-400/50'
                                          : ''
                                      } ${
                                        draggingItemKey === item.key
                                          ? 'opacity-25 !border-dashed border-white/25 pointer-events-none'
                                          : ''
                                      }`}
                                    >
                                      {isDragMode && (
                                        <GripVertical className="w-3 h-3 text-zinc-500 shrink-0" />
                                      )}
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleToggleItemDone(item);
                                        }}
                                        aria-label={`Toggle ${item.title}`}
                                        className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition ${
                                          item.completed
                                            ? 'border-emerald-400 bg-emerald-400 text-[#0A0A0C]'
                                            : 'border-white/30 hover:border-white'
                                        }`}
                                      >
                                        {item.completed && (
                                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                                        )}
                                      </button>
                                      <span
                                        className="h-1.5 w-1.5 rounded-full shrink-0"
                                        style={{
                                          backgroundColor: item.board.color,
                                          boxShadow: `0 0 6px ${item.board.color}60`,
                                        }}
                                      />
                                      {item.kind === 'subtask' && (
                                        <CornerDownRight className="w-2.5 h-2.5 text-zinc-400 shrink-0" />
                                      )}
                                      <span
                                        className={`flex-1 min-w-0 truncate ${
                                          item.completed
                                            ? 'line-through text-zinc-500'
                                            : 'text-zinc-200'
                                        }`}
                                      >
                                        {item.title}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          startWorkForItem(item);
                                        }}
                                        title={
                                          item.kind === 'subtask'
                                            ? 'Focus on this subtask'
                                            : 'Focus on this task'
                                        }
                                        className="opacity-60 group-hover/allday:opacity-100 rounded-full p-0.5 text-zinc-300 hover:text-white shrink-0"
                                      >
                                        <Play className="w-2.5 h-2.5 fill-current" />
                                      </button>
                                    </div>
                                  </motion.div>
                                ))}
                              </div>
                            </LayoutGroup>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Scrollable 24-Hour Grid (starts scrolled to 06:00) */}
                  <div
                    ref={timelineScrollRef}
                    onScroll={hideItemHoverCard}
                    className="h-[580px] overflow-y-auto relative bg-[#0A0A0C]"
                  >
                    <div
                      className="grid relative"
                      style={{
                        gridTemplateColumns: `56px repeat(${timelineDays.length}, minmax(0, 1fr))`,
                        height: `${24 * HOUR_HEIGHT}px`,
                      }}
                    >
                      {/* Time Gutter */}
                      <div className="relative border-r border-white/[0.06] bg-[#0F0F13] select-none">
                        {HOURS.map((hour) => (
                          <div
                            key={hour}
                            style={{ height: `${HOUR_HEIGHT}px` }}
                            className="relative border-b border-white/[0.04]"
                          >
                            <span className="absolute -top-2 right-2 text-[10px] font-mono text-zinc-500">
                              {hour === 0 ? '' : formatHourGutter(hour)}
                            </span>
                          </div>
                        ))}
                      </div>

                      {/* Day Columns */}
                      {timelineDays.map((dayKey) => {
                        const isToday = dayKey === todayKey;
                        const isSelected = dayKey === selectedDateKey;
                        const slottedItems = (
                          scheduledItemsByDate.get(dayKey) || []
                        ).filter((item) => Boolean(item.scheduled_time));
                        const timedTimeblocks = getTimeblocksForDate(
                          dayKey
                        ).filter((tb) => Boolean(tb.start_time && tb.end_time));
                        const daySessions = sessionsByDate.get(dayKey) || [];
                        const baselinePositioned =
                          draggedItem &&
                          dragPreview &&
                          slottedItems.some((i) => i.key === draggedItem.key)
                            ? buildTimelineItemsForDay(slottedItems, daySessions)
                            : null;
                        const layoutSlottedItems =
                          draggedItem && dragPreview
                            ? [
                                ...slottedItems.filter(
                                  (i) => i.key !== draggedItem.key
                                ),
                                ...(dragPreview.kind === 'timed' &&
                                dragPreview.dateKey === dayKey
                                  ? [
                                      {
                                        ...draggedItem,
                                        key: PREVIEW_ITEM_KEY,
                                        scheduled_date: dayKey,
                                        scheduled_time: dragPreview.time,
                                      },
                                    ]
                                  : []),
                              ]
                            : slottedItems;
                        const positioned = buildTimelineItemsForDay(
                          layoutSlottedItems,
                          daySessions
                        );
                        const baselineByItemKey = new Map(
                          (baselinePositioned || [])
                            .filter(
                              (e) => e.kind === 'planned' && e.calendarItem
                            )
                            .map((e) => [e.calendarItem!.key, e])
                        );
                        const layoutByItemKey = new Map(
                          positioned
                            .filter(
                              (e) =>
                                e.kind === 'planned' &&
                                e.calendarItem &&
                                e.calendarItem.key !== PREVIEW_ITEM_KEY
                            )
                            .map((e) => [e.calendarItem!.key, e])
                        );
                        const previewEntry = positioned.find(
                          (e) =>
                            e.kind === 'planned' &&
                            e.calendarItem?.key === PREVIEW_ITEM_KEY
                        );
                        const sessionEntries = positioned.filter(
                          (e) => e.kind === 'session' && e.session
                        );

                        return (
                          <div
                            key={dayKey}
                            onDragLeave={
                              isDragMode
                                ? (e) => {
                                    if (
                                      e.currentTarget.contains(
                                        e.relatedTarget as Node
                                      )
                                    ) {
                                      return;
                                    }
                                    setDragPreview((prev) =>
                                      prev?.kind === 'timed' &&
                                      prev.dateKey === dayKey
                                        ? null
                                        : prev
                                    );
                                  }
                                : undefined
                            }
                            className={`relative border-r last:border-r-0 border-white/[0.06] ${
                              isSelected ? 'bg-white/[0.02]' : ''
                            }`}
                          >
                            {/* Hour Slots (click empty slot to schedule, or drop task in Drag Mode) */}
                            {HOURS.map((hour) => {
                              const hh = String(hour).padStart(2, '0');
                              const isHourHovered =
                                isDragMode &&
                                dragPreview?.kind === 'timed' &&
                                dragPreview.dateKey === dayKey &&
                                (dragPreview.time === `${hh}:00` ||
                                  dragPreview.time === `${hh}:30`);

                              const getSnappedTime = (e: React.DragEvent) => {
                                const rect =
                                  e.currentTarget.getBoundingClientRect();
                                const mins =
                                  e.clientY - rect.top >= rect.height / 2
                                    ? '30'
                                    : '00';
                                return `${hh}:${mins}`;
                              };

                              return (
                                <div
                                  key={hour}
                                  style={{ height: `${HOUR_HEIGHT}px` }}
                                  onClick={() => {
                                    setSelectedDateKey(dayKey);
                                    openScheduleModal({
                                      dateKey: dayKey,
                                      time: `${hh}:00`,
                                    });
                                  }}
                                  onDragOver={
                                    isDragMode
                                      ? (e) => {
                                          e.preventDefault();
                                          e.dataTransfer.dropEffect = 'move';
                                          setDragPreviewIfChanged({
                                            kind: 'timed',
                                            dateKey: dayKey,
                                            time: getSnappedTime(e),
                                          });
                                        }
                                      : undefined
                                  }
                                  onDrop={
                                    isDragMode
                                      ? (e) => {
                                          const snapped = getSnappedTime(e);
                                          void handleDropOnDate(
                                            e,
                                            dayKey,
                                            'timed',
                                            snapped
                                          );
                                        }
                                      : undefined
                                  }
                                  title={`Click to schedule at ${formatHourGutter(hour)}`}
                                  className={`relative border-b border-white/[0.04] transition-colors cursor-crosshair ${
                                    isHourHovered
                                      ? '!bg-sky-500/[0.06]'
                                      : 'hover:bg-white/[0.035]'
                                  }`}
                                />
                              );
                            })}

                            {/* Timed Timeblock Background Zones */}
                            {timedTimeblocks.map((tb) => {
                              const startMin = parseTimeToMinutes(
                                tb.start_time!
                              );
                              const endMin = parseTimeToMinutes(tb.end_time!);
                              const topPx = (startMin / 60) * HOUR_HEIGHT;
                              const heightPx = Math.max(
                                24,
                                ((endMin - startMin) / 60) * HOUR_HEIGHT
                              );

                              return (
                                <div
                                  key={`tb-timed-${tb.id}`}
                                  style={{
                                    top: `${topPx}px`,
                                    height: `${heightPx}px`,
                                    backgroundColor: `${tb.color}18`,
                                    borderColor: `${tb.color}35`,
                                    borderLeftColor: tb.color,
                                  }}
                                  className="pointer-events-none absolute inset-x-1 z-[5] rounded-xl border border-l-[3px] overflow-hidden"
                                >
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openTimeblockModal({ timeblock: tb });
                                    }}
                                    title={`${tb.label} (${tb.start_time}–${tb.end_time}) — Click to edit`}
                                    style={{
                                      backgroundColor: `${tb.color}28`,
                                      color: '#FFFFFF',
                                    }}
                                    className="pointer-events-auto m-1 inline-flex max-w-[calc(100%-8px)] items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur-sm hover:brightness-125 transition"
                                  >
                                    <span
                                      className="h-1.5 w-1.5 rounded-full shrink-0"
                                      style={{ backgroundColor: tb.color }}
                                    />
                                    <span className="truncate">{tb.label}</span>
                                    <span className="text-[9px] font-mono text-white/75 shrink-0">
                                      {tb.start_time}–{tb.end_time}
                                    </span>
                                  </button>
                                </div>
                              );
                            })}

                            {/* Live Current Time Line */}
                            {isToday && (
                              <div
                                style={{
                                  top: `${(nowMinutes / 60) * HOUR_HEIGHT}px`,
                                }}
                                className="pointer-events-none absolute inset-x-0 z-30 flex items-center"
                              >
                                <span className="-ml-1 h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_10px_#34D399]" />
                                <div className="h-[1.5px] flex-1 bg-emerald-400/90 shadow-[0_0_8px_rgba(52,211,153,0.6)]" />
                              </div>
                            )}

                            {/* Scheduled Tasks */}
                            {slottedItems.map((item) => {
                              const isDragOrigin = Boolean(
                                draggedItem &&
                                  dragPreview &&
                                  item.key === draggedItem.key
                              );
                              const entry = isDragOrigin
                                ? baselineByItemKey.get(item.key)
                                : layoutByItemKey.get(item.key);
                              if (!entry) return null;

                              const topPx = (entry.startMin / 60) * HOUR_HEIGHT;
                              const rawHeightPx =
                                ((entry.endMin - entry.startMin) / 60) *
                                HOUR_HEIGHT;
                              const heightPx = Math.max(26, rawHeightPx - 2);
                              const widthPct = 100 / entry.laneCount;
                              const leftPct = entry.lane * widthPct;
                              const isOriginSameSlot = Boolean(
                                isDragOrigin &&
                                  dragPreview?.kind === 'timed' &&
                                  dragPreview.dateKey === dayKey &&
                                  dragPreview.time === item.scheduled_time
                              );

                              return (
                                <div
                                  key={item.key}
                                  draggable={isDragMode}
                                  onDragStart={(e) =>
                                    handleItemDragStart(e, item)
                                  }
                                  onDragEnd={handleItemDragEnd}
                                  onMouseEnter={(e) =>
                                    showItemHoverCard(e, item)
                                  }
                                  onMouseLeave={hideItemHoverCard}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedDateKey(dayKey);
                                    openScheduleModal({
                                      dateKey: dayKey,
                                      item,
                                    });
                                  }}
                                  style={{
                                    top: `${topPx + 1}px`,
                                    height: `${heightPx}px`,
                                    left: `calc(${leftPct}% + 3px)`,
                                    width: `calc(${widthPct}% - 6px)`,
                                    borderLeftColor: item.board.color,
                                    borderLeftStyle: 'solid',
                                  }}
                                  className={`group/blk absolute rounded-xl border border-l-4 overflow-hidden backdrop-blur-md transition-[top,left,width,height,opacity,background-color,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                                    isDragOrigin ? 'z-0' : 'z-20'
                                  } ${
                                    item.kind === 'subtask'
                                      ? 'border-dashed border-white/20'
                                      : 'border-white/15'
                                  } ${
                                    entry.laneCount > 1
                                      ? 'px-1.5 py-1'
                                      : 'px-2 py-1'
                                  } ${
                                    draggingItemKey !== null || isDragOrigin
                                      ? 'pointer-events-none'
                                      : isDragMode
                                        ? 'cursor-grab active:cursor-grabbing hover:border-sky-400/60 hover:bg-[#191922]'
                                        : 'cursor-pointer hover:bg-[#191922]'
                                  } ${
                                    isDragOrigin
                                      ? isOriginSameSlot
                                        ? 'opacity-0'
                                        : 'opacity-20 !border-dashed !border-white/25 !bg-white/[0.02] !shadow-none'
                                      : draggingItemKey === item.key
                                        ? 'opacity-25 !border-dashed border-white/25 bg-[#121216]/75'
                                        : item.completed
                                          ? 'bg-[#121216]/75 opacity-65'
                                          : 'bg-[#16161D]/95 hover:border-white/40 shadow-[0_6px_20px_rgba(0,0,0,0.45)]'
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-1">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleToggleItemDone(item);
                                        }}
                                        aria-label={`Toggle ${item.title}`}
                                        className={`mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition ${
                                          item.completed
                                            ? 'border-emerald-400 bg-emerald-400 text-[#0A0A0C]'
                                            : 'border-white/30 hover:border-white'
                                        }`}
                                      >
                                        {item.completed && (
                                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                                        )}
                                      </button>
                                      {item.kind === 'subtask' && (
                                        <CornerDownRight className="w-3 h-3 text-zinc-400 shrink-0" />
                                      )}
                                      <span
                                        className={`text-[11px] font-semibold truncate ${
                                          item.completed
                                            ? 'line-through text-zinc-500'
                                            : 'text-white'
                                        }`}
                                      >
                                        {item.title}
                                      </span>
                                    </div>

                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        startWorkForItem(item);
                                      }}
                                      title={
                                        item.kind === 'subtask'
                                          ? 'Start focusing on this subtask'
                                          : 'Start focusing on this task'
                                      }
                                      className="opacity-0 group-hover/blk:opacity-100 rounded-full bg-white text-[#0A0A0C] p-1 hover:bg-zinc-200 transition shrink-0"
                                    >
                                      <Play className="w-2.5 h-2.5 fill-current" />
                                    </button>
                                  </div>

                                  {heightPx >= 42 && (
                                    <p className="mt-0.5 pl-5 text-[10px] font-mono text-zinc-400 truncate">
                                      {item.scheduled_time}
                                      {item.scheduled_duration_minutes
                                        ? ` · ${item.scheduled_duration_minutes}m`
                                        : ''}
                                      {item.kind === 'subtask'
                                        ? ` · ${item.task.title}`
                                        : item.project.name
                                          ? ` · ${item.project.name}`
                                          : ''}
                                    </p>
                                  )}
                                </div>
                              );
                            })}

                            {/* Focus Sessions */}
                            {sessionEntries.map((entry) => {
                              const sess = entry.session!;
                              const topPx = (entry.startMin / 60) * HOUR_HEIGHT;
                              const rawHeightPx =
                                ((entry.endMin - entry.startMin) / 60) *
                                HOUR_HEIGHT;
                              const heightPx = Math.max(26, rawHeightPx - 2);
                              const widthPct = 100 / entry.laneCount;
                              const leftPct = entry.lane * widthPct;
                              const accent = sess.board_color || '#34D399';
                              const label = sess.subtask_title
                                ? `${sess.task_title} › ${sess.subtask_title}`
                                : sess.task_title;

                              return (
                                <div
                                  key={entry.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedDateKey(dayKey);
                                  }}
                                  style={{
                                    top: `${topPx + 1}px`,
                                    height: `${heightPx}px`,
                                    left: `calc(${leftPct}% + 3px)`,
                                    width: `calc(${widthPct}% - 6px)`,
                                    backgroundColor: `${accent}1E`,
                                    borderColor: `${accent}70`,
                                  }}
                                  title={`${label} (${formatLoggedDuration(sess.duration_seconds)})`}
                                  className={`absolute z-10 rounded-xl border px-2 py-1 overflow-hidden cursor-pointer backdrop-blur-md transition-[top,left,width,height,opacity,filter] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:brightness-110 ${
                                    draggingItemKey !== null
                                      ? 'pointer-events-none'
                                      : ''
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <div className="flex items-center gap-1 min-w-0">
                                      <span
                                        className="h-1.5 w-1.5 rounded-full shrink-0"
                                        style={{
                                          backgroundColor: accent,
                                          boxShadow: `0 0 6px ${accent}60`,
                                        }}
                                      />
                                      <span className="text-[11px] font-medium text-white truncate">
                                        {label}
                                      </span>
                                    </div>
                                    <span className="text-[9px] font-mono text-zinc-200 shrink-0">
                                      {formatLoggedDuration(
                                        sess.duration_seconds
                                      )}
                                    </span>
                                  </div>

                                  {heightPx >= 42 && (
                                    <p className="mt-0.5 text-[10px] font-mono text-zinc-300/80 truncate">
                                      <span className="capitalize">
                                        {sess.mode}
                                      </span>{' '}
                                      · {formatClockTime(sess.started_at)}–
                                      {formatClockTime(sess.ended_at)}
                                    </p>
                                  )}
                                </div>
                              );
                            })}

                            {/* Live Post-Drop Timeline Projection */}
                            <AnimatePresence initial={false}>
                              {previewEntry &&
                                draggedItem &&
                                (() => {
                                  const topPx =
                                    (previewEntry.startMin / 60) * HOUR_HEIGHT;
                                  const rawHeightPx =
                                    ((previewEntry.endMin -
                                      previewEntry.startMin) /
                                      60) *
                                    HOUR_HEIGHT;
                                  const heightPx = Math.max(
                                    26,
                                    rawHeightPx - 2
                                  );
                                  const widthPct = 100 / previewEntry.laneCount;
                                  const leftPct = previewEntry.lane * widthPct;
                                  const startTimeLabel = formatMinutesToTime(
                                    previewEntry.startMin
                                  );
                                  const endTimeLabel = formatMinutesToTime(
                                    previewEntry.endMin
                                  );

                                  return (
                                    <motion.div
                                      key={PREVIEW_ITEM_KEY}
                                      initial={{ opacity: 0, scale: 0.96 }}
                                      animate={{ opacity: 1, scale: 1 }}
                                      exit={{ opacity: 0, scale: 0.96 }}
                                      transition={{ duration: 0.14 }}
                                      style={{
                                        top: `${topPx + 1}px`,
                                        height: `${heightPx}px`,
                                        left: `calc(${leftPct}% + 3px)`,
                                        width: `calc(${widthPct}% - 6px)`,
                                        borderLeftColor:
                                          draggedItem.board.color,
                                        borderLeftStyle: 'solid',
                                      }}
                                      className={`pointer-events-none absolute z-30 rounded-xl border border-dashed border-sky-400/80 border-l-4 bg-sky-500/[0.14] backdrop-blur-md shadow-[0_0_28px_rgba(56,189,248,0.24)] overflow-hidden transition-[top,left,width,height] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                                        previewEntry.laneCount > 1
                                          ? 'px-1.5 py-1'
                                          : 'px-2 py-1'
                                      }`}
                                    >
                                      <div className="flex items-start justify-between gap-1">
                                        <div className="flex items-center gap-1 min-w-0">
                                          {draggedItem.kind === 'subtask' && (
                                            <CornerDownRight className="w-3 h-3 text-sky-300 shrink-0" />
                                          )}
                                          <span className="text-[11px] font-semibold text-sky-100 truncate">
                                            {draggedItem.title}
                                          </span>
                                        </div>
                                        <span className="shrink-0 rounded bg-sky-400/20 px-1 py-0.5 text-[9px] font-mono text-sky-200">
                                          {previewEntry.laneCount > 2
                                            ? startTimeLabel
                                            : `${startTimeLabel}–${endTimeLabel}`}
                                        </span>
                                      </div>

                                      {heightPx >= 42 && (
                                        <p className="mt-0.5 text-[10px] font-mono text-sky-200/80 truncate">
                                          {previewEntry.endMin -
                                            previewEntry.startMin}
                                          m
                                          {draggedItem.kind === 'subtask'
                                            ? ` · ${draggedItem.task.title}`
                                            : draggedItem.project.name
                                              ? ` · ${draggedItem.project.name}`
                                              : ''}
                                        </p>
                                      )}
                                    </motion.div>
                                  );
                                })()}
                            </AnimatePresence>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Right Sidebar: Selected Day Inspector + Unscheduled Backlog */}
        <aside className="lg:col-span-4 space-y-5">
          {/* Panel 1: Selected Day Inspector */}
          <div className="rounded-3xl border border-white/15 bg-[#121216]/90 backdrop-blur-xl p-5 shadow-[0_20px_60px_rgba(0,0,0,0.55)]">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-white/[0.08]">
              <div>
                <p className="text-xs font-medium text-zinc-500">
                  Selected Day
                </p>
                <h2 className="text-lg font-bold text-white mt-0.5">
                  {formatShortDateLabel(selectedDateKey)} ·{' '}
                  {parseLocalDateKey(selectedDateKey).toLocaleDateString(
                    'en-US',
                    {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                    }
                  )}
                </h2>
              </div>

              {viewMode !== 'day' && (
                <button
                  type="button"
                  onClick={() => handleSelectDay(selectedDateKey, true)}
                  className="rounded-full border border-white/15 bg-white/[0.04] hover:border-white/35 hover:text-white px-3 py-1 text-xs font-medium text-zinc-300 transition shrink-0"
                >
                  Open Day
                </button>
              )}
            </div>

            {/* Focus Summary & Board Breakdown */}
            <div className="mt-4 rounded-2xl border border-white/10 bg-[#0B0B0F] p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-zinc-400">
                    Total Focus Time
                  </p>
                  <p className="text-2xl font-mono font-bold text-white mt-0.5">
                    {formatLoggedDuration(selectedDayFocusSeconds)}
                  </p>
                </div>
                <div className="text-right">
                  <span className="rounded-full border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[11px] font-mono text-zinc-400">
                    {selectedDaySessions.length}{' '}
                    {selectedDaySessions.length === 1 ? 'session' : 'sessions'}
                  </span>
                </div>
              </div>

              {selectedDayBoardBreakdown.length > 0 && (
                <div className="mt-4 space-y-2.5 pt-3 border-t border-white/[0.06]">
                  {selectedDayBoardBreakdown.map((b) => {
                    const pct = Math.max(
                      6,
                      Math.round((b.seconds / maxBoardDaySeconds) * 100)
                    );
                    return (
                      <div key={b.name}>
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <span className="flex items-center gap-1.5 text-zinc-300 truncate">
                            <span
                              className="h-2 w-2 rounded-full shrink-0"
                              style={{
                                backgroundColor: b.color,
                                boxShadow: `0 0 6px ${b.color}60`,
                              }}
                            />
                            <span className="truncate">{b.name}</span>
                          </span>
                          <span className="font-mono text-zinc-400 shrink-0">
                            {formatLoggedDuration(b.seconds)}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: b.color,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Timeblocks on Selected Date */}
            {(() => {
              const selectedDayTimeblocks =
                getTimeblocksForDate(selectedDateKey);
              return (
                <div className="mt-5">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-xs font-semibold text-zinc-300">
                      Timeblocks ({selectedDayTimeblocks.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => openTimeblockModal()}
                      className="text-xs font-medium text-zinc-400 hover:text-white transition"
                    >
                      + Add
                    </button>
                  </div>

                  {selectedDayTimeblocks.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-white/15 py-3 px-3 text-center text-xs text-zinc-500">
                      No timeblocks covering{' '}
                      {formatShortDateLabel(selectedDateKey)}.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedDayTimeblocks.map((tb) => {
                        const isMultiDay = tb.start_date !== tb.end_date;
                        return (
                          <div
                            key={`tb-side-${tb.id}`}
                            style={{
                              borderColor: `${tb.color}45`,
                              backgroundColor: `${tb.color}14`,
                            }}
                            className="group flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openTimeblockModal({ timeblock: tb })
                              }
                              className="flex items-center gap-2 min-w-0 flex-1 text-left"
                            >
                              <span
                                className="h-2.5 w-2.5 rounded-full shrink-0"
                                style={{
                                  backgroundColor: tb.color,
                                  boxShadow: `0 0 6px ${tb.color}70`,
                                }}
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-white truncate">
                                  {tb.label}
                                </p>
                                <p className="text-[10px] font-mono text-zinc-300/80">
                                  {tb.start_time && tb.end_time
                                    ? `${tb.start_time} – ${tb.end_time}`
                                    : 'All day'}
                                  {isMultiDay
                                    ? ` · ${formatDateKeyDDMMYYYY(
                                        tb.start_date
                                      )} → ${formatDateKeyDDMMYYYY(
                                        tb.end_date
                                      )}`
                                    : ''}
                                </p>
                              </div>
                            </button>

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleDeleteTimeblockQuick(tb.id)
                              }
                              title="Delete timeblock"
                              aria-label={`Delete ${tb.label}`}
                              className="opacity-70 group-hover:opacity-100 rounded-lg p-1 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300 transition shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Scheduled Tasks & Subtasks on Selected Date */}
            <div className="mt-5">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="text-xs font-semibold text-zinc-300">
                  Scheduled ({selectedDayItems.length})
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    openScheduleModal({ dateKey: selectedDateKey })
                  }
                  className="text-xs font-medium text-zinc-400 hover:text-white transition"
                >
                  + Add
                </button>
              </div>

              {selectedDayItems.length === 0 ? (
                <p className="rounded-xl border border-dashed border-white/15 py-4 px-3 text-center text-xs text-zinc-500">
                  No tasks or subtasks scheduled for{' '}
                  {formatShortDateLabel(selectedDateKey)}.
                </p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {selectedDayItems.map((item) => (
                    <div
                      key={item.key}
                      draggable={isDragMode}
                      onDragStart={(e) => handleItemDragStart(e, item)}
                      onDragEnd={handleItemDragEnd}
                      className={`group flex items-center justify-between gap-2 rounded-xl border bg-[#0B0B0F] hover:border-white/25 px-3 py-2 transition ${
                        item.kind === 'subtask'
                          ? 'border-dashed border-white/15'
                          : 'border-white/10'
                      } ${
                        isDragMode
                          ? 'cursor-grab active:cursor-grabbing hover:border-sky-400/50'
                          : ''
                      } ${
                        draggingItemKey === item.key
                          ? 'opacity-25 !border-dashed border-white/25'
                          : ''
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {isDragMode && (
                          <GripVertical className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        )}
                        <button
                          type="button"
                          onClick={() => void handleToggleItemDone(item)}
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                            item.completed
                              ? 'border-emerald-400 bg-emerald-400 text-[#0A0A0C]'
                              : 'border-white/30 hover:border-white'
                          }`}
                        >
                          {item.completed && (
                            <Check className="w-3 h-3 stroke-[3]" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            openScheduleModal({
                              dateKey: selectedDateKey,
                              item,
                            })
                          }
                          className="min-w-0 text-left"
                        >
                          <div className="flex items-center gap-1 min-w-0">
                            {item.kind === 'subtask' && (
                              <CornerDownRight className="w-3 h-3 text-zinc-400 shrink-0" />
                            )}
                            <p
                              className={`text-xs font-medium truncate ${
                                item.completed
                                  ? 'line-through text-zinc-500'
                                  : 'text-zinc-100'
                              }`}
                            >
                              {item.title}
                            </p>
                          </div>
                          <p className="text-[10px] text-zinc-500 truncate">
                            <span
                              className="inline-block h-1.5 w-1.5 rounded-full mr-1 align-middle"
                              style={{ backgroundColor: item.board.color }}
                            />
                            {item.kind === 'subtask'
                              ? `${item.project.name} › ${item.task.title}`
                              : item.project.name}
                            {item.scheduled_time
                              ? ` · ${item.scheduled_time}${
                                  item.scheduled_duration_minutes
                                    ? ` (${item.scheduled_duration_minutes}m)`
                                    : ''
                                }`
                              : ` · All day${
                                  item.scheduled_duration_minutes
                                    ? ` (${item.scheduled_duration_minutes}m)`
                                    : ''
                                }`}
                          </p>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => startWorkForItem(item)}
                        title="Start focus timer"
                        className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 p-1.5 transition shrink-0"
                      >
                        <Play className="w-2.5 h-2.5 fill-current" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Focus Session History Log on Selected Date */}
            <div className="mt-5">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="text-xs font-semibold text-zinc-300">
                  Focus Sessions History ({selectedDaySessions.length})
                </h3>
                <button
                  type="button"
                  disabled={flatTasks.length === 0}
                  onClick={() =>
                    openLogSessionModal({ dateKey: selectedDateKey })
                  }
                  className="text-xs font-medium text-zinc-400 hover:text-white disabled:opacity-40 transition"
                >
                  + Log
                </button>
              </div>

              {selectedDaySessions.length === 0 ? (
                <p className="rounded-xl border border-dashed border-white/15 py-4 px-3 text-center text-xs text-zinc-500">
                  No focus blocks recorded on{' '}
                  {formatShortDateLabel(selectedDateKey)}.
                </p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {selectedDaySessions.map((sess) => (
                    <div
                      key={sess.id}
                      className="group flex items-start justify-between gap-2 rounded-xl border border-white/10 bg-[#0B0B0F] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{
                              backgroundColor: sess.board_color || '#FFFFFF',
                            }}
                          />
                          <p className="text-xs font-medium text-zinc-100 truncate">
                            {sess.subtask_title
                              ? `${sess.task_title} › ${sess.subtask_title}`
                              : sess.task_title}
                          </p>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-zinc-500">
                          <span>
                            {formatClockTime(sess.started_at)}–
                            {formatClockTime(sess.ended_at)}
                          </span>
                          <span>·</span>
                          <span className="text-emerald-300">
                            {formatLoggedDuration(sess.duration_seconds)}
                          </span>
                          <span className="rounded-full border border-white/15 px-2 py-0.5 capitalize text-[9px] text-zinc-400">
                            {sess.mode}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeleteSession(sess.id)}
                        title="Delete focus log entry"
                        className="opacity-0 group-hover:opacity-100 rounded-lg p-1 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-300 transition shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Panel 2: Unscheduled Tasks & Subtasks Backlog */}
          <div
            onDragOver={
              isDragMode
                ? (e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    setDragPreviewIfChanged({ kind: 'unschedule' });
                  }
                : undefined
            }
            onDragLeave={
              isDragMode
                ? (e) => {
                    if (e.currentTarget.contains(e.relatedTarget as Node)) {
                      return;
                    }
                    setDragPreview((prev) =>
                      prev?.kind === 'unschedule' ? null : prev
                    );
                  }
                : undefined
            }
            onDrop={
              isDragMode ? (e) => void handleDropToUnschedule(e) : undefined
            }
            className={`rounded-3xl border bg-[#121216]/90 backdrop-blur-xl p-5 shadow-[0_20px_60px_rgba(0,0,0,0.55)] transition ${
              isUnscheduleDropHover
                ? 'border-sky-400/55 bg-sky-500/[0.06] ring-1 ring-sky-400/30'
                : 'border-white/15'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-bold text-white">Unscheduled</h3>
                <p className="text-[11px] text-zinc-500">
                  Assign open tasks &amp; subtasks onto{' '}
                  {formatShortDateLabel(selectedDateKey)}
                </p>
              </div>
              <span className="rounded-full border border-white/15 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-mono text-zinc-400">
                {unscheduledItems.length}
              </span>
            </div>

            {unscheduledItems.length > 0 && (
              <div className="grid grid-cols-3 gap-1 rounded-full border border-white/10 bg-[#0A0A0C] p-0.5 mb-3">
                {(['all', 'tasks', 'subtasks'] as const).map((filterKey) => (
                  <button
                    key={filterKey}
                    type="button"
                    onClick={() => setUnscheduledFilter(filterKey)}
                    className={`rounded-full py-1 text-[11px] font-medium capitalize transition ${
                      unscheduledFilter === filterKey
                        ? 'bg-white text-[#0A0A0C] font-semibold'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {filterKey}
                  </button>
                ))}
              </div>
            )}

            {boards.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/15 p-5 text-center">
                <Layers className="w-6 h-6 text-zinc-600 mx-auto mb-2" />
                <p className="text-xs text-zinc-400 mb-3">
                  Create a Task Board &amp; tasks in Task Management first.
                </p>
                <button
                  type="button"
                  onClick={onGoToTaskManagement}
                  className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 px-4 py-1.5 text-xs font-semibold transition"
                >
                  Open Task Management
                </button>
              </div>
            ) : !showUnscheduleProjection && unscheduledItems.length === 0 ? (
              <p className="rounded-xl border border-dashed border-white/15 py-5 px-3 text-center text-xs text-zinc-500">
                All active tasks &amp; subtasks are scheduled!
              </p>
            ) : !showUnscheduleProjection &&
              filteredUnscheduledItems.length === 0 ? (
              <p className="rounded-xl border border-dashed border-white/15 py-5 px-3 text-center text-xs text-zinc-500">
                No unscheduled {unscheduledFilter}.
              </p>
            ) : (
              <LayoutGroup id="calendar-unscheduled">
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  <AnimatePresence initial={false}>
                    {showUnscheduleProjection && draggedItem && (
                      <motion.div
                        key={PREVIEW_ITEM_KEY}
                        layout="position"
                        initial={{ opacity: 0, y: -6, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -6, scale: 0.96 }}
                        transition={CALENDAR_SPRING}
                        className="pointer-events-none flex items-center justify-between gap-2 rounded-xl border border-dashed border-sky-400/80 bg-sky-500/[0.14] shadow-[0_0_20px_rgba(56,189,248,0.2)] px-3 py-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="h-2 w-2 rounded-full shrink-0"
                                style={{
                                  backgroundColor: draggedItem.board.color,
                                  boxShadow: `0 0 6px ${draggedItem.board.color}80`,
                                }}
                              />
                              {draggedItem.kind === 'subtask' && (
                                <CornerDownRight className="w-3 h-3 text-sky-300 shrink-0" />
                              )}
                              <p className="text-xs font-medium text-sky-100 truncate">
                                {draggedItem.title}
                              </p>
                            </div>
                            <p className="text-[10px] text-sky-200/75 truncate pl-3.5">
                              {draggedItem.kind === 'subtask'
                                ? `${draggedItem.board.name} / ${draggedItem.project.name} › ${draggedItem.task.title}`
                                : `${draggedItem.board.name} / ${draggedItem.project.name}`}
                            </p>
                          </div>
                        </div>

                        <span className="shrink-0 rounded-full border border-sky-400/40 bg-sky-400/20 px-2.5 py-0.5 text-[10px] font-medium text-sky-200">
                          Drop to unschedule
                        </span>
                      </motion.div>
                    )}
                  </AnimatePresence>
                  {filteredUnscheduledItems.slice(0, 50).map((item) => (
                    <motion.div
                      key={item.key}
                      layout="position"
                      transition={CALENDAR_SPRING}
                    >
                      <div
                        draggable={isDragMode}
                        onDragStart={(e) => handleItemDragStart(e, item)}
                        onDragEnd={handleItemDragEnd}
                        className={`flex items-center justify-between gap-2 rounded-xl border bg-[#0B0B0F] hover:border-white/25 px-3 py-2 transition ${
                          item.kind === 'subtask'
                            ? 'border-dashed border-white/15'
                            : 'border-white/10'
                        } ${
                          isDragMode
                            ? 'cursor-grab active:cursor-grabbing hover:border-sky-400/50'
                            : ''
                        } ${
                          draggingItemKey === item.key
                            ? 'opacity-25 !border-dashed border-white/25 pointer-events-none'
                            : ''
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isDragMode && (
                            <GripVertical className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="h-2 w-2 rounded-full shrink-0"
                                style={{ backgroundColor: item.board.color }}
                              />
                              {item.kind === 'subtask' && (
                                <CornerDownRight className="w-3 h-3 text-zinc-400 shrink-0" />
                              )}
                              <p className="text-xs font-medium text-zinc-200 truncate">
                                {item.title}
                              </p>
                            </div>
                            <p className="text-[10px] text-zinc-500 truncate pl-3.5">
                              {item.kind === 'subtask'
                                ? `${item.board.name} / ${item.project.name} › ${item.task.title}`
                                : `${item.board.name} / ${item.project.name}`}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            openScheduleModal({
                              dateKey: selectedDateKey,
                              item,
                            })
                          }
                          className="rounded-full border border-white/15 bg-white/[0.05] hover:bg-white hover:text-[#0A0A0C] px-3 py-1 text-xs font-medium text-zinc-200 transition shrink-0"
                        >
                          Schedule
                        </button>
                      </div>
                    </motion.div>
                  ))}
                </div>
              </LayoutGroup>
            )}
          </div>
        </aside>
      </div>

      {/* Modal: Schedule Task or Subtask */}
      {scheduleModalOpen && (
        <div
          onClick={() => setScheduleModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-3xl border border-white/15 bg-[#121216] shadow-[0_24px_90px_rgba(0,0,0,0.9)] overflow-hidden"
          >
            <div className="px-6 pt-6 pb-4 flex items-start justify-between shrink-0">
              <div>
                <div className="flex items-center gap-2">
                  <CalendarIcon className="w-4 h-4 text-zinc-300" />
                  <h2 className="text-lg font-bold tracking-wide text-white">
                    Schedule
                  </h2>
                </div>
                <div
                  aria-hidden="true"
                  className="mt-2 flex items-center gap-1.5"
                >
                  {Array.from({ length: 6 }).map((_, i) => (
                    <span
                      key={i}
                      className="h-1 w-1 rounded-full bg-zinc-500/80"
                    />
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setScheduleModalOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {allProjects.length === 0 ? (
              <div className="px-6 pb-6">
                <div className="rounded-2xl border border-dashed border-white/15 p-6 text-center">
                  <p className="text-sm text-zinc-300 mb-2">
                    No projects available yet
                  </p>
                  <p className="text-xs text-zinc-500 mb-4">
                    Create a Task Board and a Project first so your scheduled
                    tasks stay organized.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setScheduleModalOpen(false);
                      onGoToTaskManagement();
                    }}
                    className="rounded-full bg-white text-[#0A0A0C] px-5 py-2 text-xs font-semibold hover:bg-zinc-200 transition"
                  >
                    Go to Task Management
                  </button>
                </div>
              </div>
            ) : (
              <form
                onSubmit={handleSaveScheduleModal}
                className="px-6 pb-6 overflow-y-auto space-y-4"
              >
                {/* Mode Toggle: Existing vs + Task vs + Subtask */}
                <div className="grid grid-cols-3 gap-1 rounded-full border border-white/15 bg-[#0A0A0C] p-1">
                  <button
                    type="button"
                    disabled={flatTasks.length === 0}
                    onClick={() => {
                      setScheduleMode('existing');
                      if (!modalTaskId && flatTasks[0]) {
                        setModalTaskId(String(flatTasks[0].task.id));
                        setModalSubtaskId('');
                      }
                    }}
                    className={`rounded-full py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                      scheduleMode === 'existing'
                        ? 'bg-white text-[#0A0A0C] font-semibold'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Existing
                  </button>
                  <button
                    type="button"
                    onClick={() => setScheduleMode('new-task')}
                    className={`rounded-full py-1.5 text-xs font-medium transition ${
                      scheduleMode === 'new-task'
                        ? 'bg-white text-[#0A0A0C] font-semibold'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    + Task
                  </button>
                  <button
                    type="button"
                    disabled={flatTasks.length === 0}
                    onClick={() => {
                      setScheduleMode('new-subtask');
                      if (!modalTaskId && flatTasks[0]) {
                        setModalTaskId(String(flatTasks[0].task.id));
                      }
                    }}
                    className={`rounded-full py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                      scheduleMode === 'new-subtask'
                        ? 'bg-white text-[#0A0A0C] font-semibold'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    + Subtask
                  </button>
                </div>

                {scheduleMode === 'existing' ? (
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-2">
                      Select Task or Subtask
                    </label>
                    <HierarchyPicker
                      boards={boards}
                      mode="task-or-subtask"
                      selectedTaskId={modalTaskId ? Number(modalTaskId) : null}
                      selectedSubtaskId={
                        modalSubtaskId ? Number(modalSubtaskId) : null
                      }
                      onSelectTask={(task) => {
                        setModalTaskId(String(task.id));
                        setModalSubtaskId('');
                        setModalDuration(
                          task.scheduled_duration_minutes ?? null
                        );
                      }}
                      onSelectSubtask={(subtask, task) => {
                        setModalTaskId(String(task.id));
                        setModalSubtaskId(String(subtask.id));
                        setModalDuration(
                          subtask.scheduled_duration_minutes ?? null
                        );
                      }}
                    />
                  </div>
                ) : scheduleMode === 'new-task' ? (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-zinc-400 mb-2">
                        Select Project
                      </label>
                      <HierarchyPicker
                        boards={boards}
                        mode="project"
                        selectedProjectId={
                          modalProjectId ? Number(modalProjectId) : null
                        }
                        onSelectProject={(projectId) =>
                          setModalProjectId(String(projectId))
                        }
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                        Task Title
                      </label>
                      <input
                        type="text"
                        required
                        value={modalNewTaskTitle}
                        onChange={(e) => setModalNewTaskTitle(e.target.value)}
                        placeholder="e.g. Draft architecture doc"
                        className="w-full rounded-xl border border-white/15 bg-white/[0.07] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-white/40 focus:outline-none"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-zinc-400 mb-2">
                        Select Parent Task
                      </label>
                      <HierarchyPicker
                        boards={boards}
                        mode="task"
                        selectedTaskId={modalTaskId ? Number(modalTaskId) : null}
                        onSelectTask={(task) => {
                          setModalTaskId(String(task.id));
                          setModalSubtaskId('');
                        }}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                        Subtask Title
                      </label>
                      <input
                        type="text"
                        required
                        value={modalNewSubtaskTitle}
                        onChange={(e) =>
                          setModalNewSubtaskTitle(e.target.value)
                        }
                        placeholder="e.g. Write API validation"
                        className="w-full rounded-xl border border-white/15 bg-white/[0.07] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-white/40 focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                      Date (DD/MM/YYYY)
                    </label>
                    <KansoDateInput
                      value={modalDate}
                      onChange={setModalDate}
                      required
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-medium text-zinc-400">
                        Start Time (24h)
                      </label>
                      {modalTime && (
                        <button
                          type="button"
                          onClick={() => setModalTime('')}
                          className="text-[11px] font-medium text-zinc-500 hover:text-white"
                        >
                          All day
                        </button>
                      )}
                    </div>
                    <KansoTimeInput
                      value={modalTime}
                      onChange={setModalTime}
                      allowEmpty
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-medium text-zinc-400">
                      Duration
                    </label>
                    {modalDuration !== null && (
                      <button
                        type="button"
                        onClick={() => setModalDuration(null)}
                        className="text-[11px] font-medium text-zinc-500 hover:text-white"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <select
                    value={modalDuration ?? ''}
                    onChange={(e) =>
                      setModalDuration(
                        e.target.value ? Number(e.target.value) : null
                      )
                    }
                    className="w-full rounded-xl border border-white/15 bg-[#0A0A0C] px-3 py-2 text-sm text-white focus:border-white/40 focus:outline-none"
                  >
                    <option value="">-</option>
                    {modalDuration !== null &&
                      !DURATION_PRESETS.includes(modalDuration) && (
                        <option value={modalDuration}>{modalDuration}m</option>
                      )}
                    <option value={15}>15 minutes</option>
                    <option value={25}>25 minutes</option>
                    <option value={30}>30 minutes</option>
                    <option value={45}>45 minutes</option>
                    <option value={50}>50 minutes</option>
                    <option value={60}>1 hour</option>
                    <option value={90}>1 hour 30 min</option>
                    <option value={120}>2 hours</option>
                    <option value={180}>3 hours</option>
                    <option value={240}>4 hours</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <div className="flex items-center gap-2">
                    {editingItemObj?.scheduled_date && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleUnscheduleItem(editingItemObj)
                        }
                        className="rounded-full border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 px-3.5 py-2 text-xs font-medium text-rose-300 transition"
                      >
                        Unschedule
                      </button>
                    )}
                    {editingItemObj && (
                      <button
                        type="button"
                        onClick={() => {
                          setScheduleModalOpen(false);
                          startWorkForItem(editingItemObj);
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.05] hover:border-white/35 px-3.5 py-2 text-xs font-medium text-white transition"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>Focus</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => setScheduleModalOpen(false)}
                      className="rounded-full border border-white/15 px-4 py-2 text-xs text-zinc-400 hover:text-white transition"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 px-5 py-2 text-xs font-semibold transition"
                    >
                      Save Schedule
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modal: Log Focus Session */}
      {logModalOpen && (
        <div
          onClick={() => setLogModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-3xl border border-white/15 bg-[#121216] shadow-[0_24px_90px_rgba(0,0,0,0.9)] overflow-hidden"
          >
            <div className="px-6 pt-6 pb-4 flex items-start justify-between shrink-0">
              <div>
                <div className="flex items-center gap-2">
                  <Timer className="w-4 h-4 text-emerald-400" />
                  <h2 className="text-lg font-bold tracking-wide text-white">
                    Log Focus Session
                  </h2>
                </div>
                <div
                  aria-hidden="true"
                  className="mt-2 flex items-center gap-1.5"
                >
                  {Array.from({ length: 6 }).map((_, i) => (
                    <span
                      key={i}
                      className="h-1 w-1 rounded-full bg-zinc-500/80"
                    />
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLogModalOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveLogSession}
              className="px-6 pb-6 overflow-y-auto space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-2">
                  Select Task or Subtask
                </label>
                <HierarchyPicker
                  boards={boards}
                  mode="task-or-subtask"
                  selectedTaskId={logTaskId ? Number(logTaskId) : null}
                  selectedSubtaskId={logSubtaskId ? Number(logSubtaskId) : null}
                  onSelectTask={(task) => {
                    setLogTaskId(String(task.id));
                    setLogSubtaskId('');
                  }}
                  onSelectSubtask={(subtask, task) => {
                    setLogTaskId(String(task.id));
                    setLogSubtaskId(String(subtask.id));
                  }}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                    Date (DD/MM/YYYY)
                  </label>
                  <KansoDateInput
                    value={logDate}
                    onChange={setLogDate}
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                    Start Time (24h)
                  </label>
                  <KansoTimeInput
                    value={logStartTime}
                    onChange={setLogStartTime}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  Duration (minutes)
                </label>
                <div className="flex flex-wrap items-center gap-1.5 mb-2">
                  {[15, 25, 45, 50, 60, 90].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setLogDurationMins(m)}
                      className={`rounded-full px-2.5 py-1 text-xs font-mono border transition ${
                        logDurationMins === m
                          ? 'bg-white text-[#0A0A0C] border-white font-semibold'
                          : 'border-white/15 bg-white/[0.04] text-zinc-400 hover:text-white'
                      }`}
                    >
                      {m}m
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={1}
                  max={720}
                  required
                  value={logDurationMins}
                  onChange={(e) =>
                    setLogDurationMins(
                      Math.max(1, Math.min(720, Number(e.target.value) || 1))
                    )
                  }
                  className="w-full rounded-xl border border-white/15 bg-white/[0.07] px-3.5 py-2 text-sm font-mono text-white focus:border-white/40 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  Timer Mode
                </label>
                <div className="grid grid-cols-2 gap-1 rounded-full border border-white/15 bg-[#0A0A0C] p-1">
                  {(['pomodoro', 'normal'] as TimerMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setLogTimerMode(m)}
                      className={`rounded-full py-1.5 text-xs font-medium capitalize transition ${
                        logTimerMode === m
                          ? 'bg-white text-[#0A0A0C] font-semibold'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLogModalOpen(false)}
                  className="rounded-full border border-white/15 px-4 py-2 text-xs text-zinc-400 hover:text-white transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 px-5 py-2 text-xs font-semibold transition"
                >
                  Log Focus Block
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Floating Unclipped HUD Task/Subtask Detail Popover */}
      {hoveredCalendarItem &&
        draggingItemKey === null &&
        !scheduleModalOpen &&
        !logModalOpen &&
        (() => {
          const { item, rect } = hoveredCalendarItem;
          const { task, project, board } = item;
          const popWidth = 280;
          const winWidth =
            typeof window !== 'undefined' ? window.innerWidth : 1200;
          const winHeight =
            typeof window !== 'undefined' ? window.innerHeight : 800;
          const left = Math.max(
            12,
            Math.min(winWidth - popWidth - 12, rect.left)
          );
          const showAbove = rect.bottom + 210 > winHeight;
          const completedSubs = task.subtasks.filter(
            (s) => s.completed
          ).length;

          return (
            <div
              style={{
                left,
                top: showAbove
                  ? Math.max(12, rect.top - 8)
                  : Math.min(winHeight - 12, rect.bottom + 8),
                transform: showAbove ? 'translateY(-100%)' : undefined,
                borderColor: `${board.color}55`,
              }}
              className="pointer-events-none fixed z-50 w-[280px] rounded-2xl border bg-[#121218]/95 backdrop-blur-xl p-3.5 shadow-[0_20px_60px_rgba(0,0,0,0.85)]"
            >
              {/* Board / Project & Status Header */}
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{
                      backgroundColor: board.color,
                      boxShadow: `0 0 6px ${board.color}60`,
                    }}
                  />
                  <span className="text-[10px] font-mono text-zinc-400 truncate">
                    {board.name} / {project.name}
                  </span>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[9px] font-mono shrink-0 ${
                    item.completed
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
                      : 'bg-white/[0.06] text-zinc-300 border border-white/10'
                  }`}
                >
                  {item.kind === 'subtask'
                    ? item.completed
                      ? 'Subtask · Done'
                      : 'Subtask'
                    : item.completed
                      ? 'Done'
                      : 'Scheduled'}
                </span>
              </div>

              {item.kind === 'subtask' && (
                <div className="flex items-center gap-1 text-[11px] text-zinc-400 mb-1 min-w-0">
                  <CornerDownRight className="w-3 h-3 text-zinc-500 shrink-0" />
                  <span className="truncate">{task.title}</span>
                </div>
              )}

              {/* Full Untruncated Title */}
              <p
                className={`text-sm font-semibold leading-snug break-words ${
                  item.completed ? 'line-through text-zinc-400' : 'text-white'
                }`}
              >
                {item.title}
              </p>

              {/* Schedule & Focus Telemetry */}
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-zinc-300">
                <span className="rounded-md bg-white/[0.06] border border-white/10 px-1.5 py-0.5">
                  {item.scheduled_date
                    ? formatShortDateLabel(item.scheduled_date)
                    : 'Unscheduled'}
                </span>
                <span className="rounded-md bg-white/[0.06] border border-white/10 px-1.5 py-0.5">
                  {item.scheduled_time || 'All day'}
                </span>
                {item.scheduled_duration_minutes && (
                  <span className="rounded-md bg-white/[0.06] border border-white/10 px-1.5 py-0.5">
                    {item.scheduled_duration_minutes}m
                  </span>
                )}
                {item.time_spent_seconds > 0 && (
                  <span className="rounded-md bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5 text-emerald-300">
                    {formatLoggedDuration(item.time_spent_seconds)} focused
                  </span>
                )}
              </div>

              {/* Subtasks Summary (when hovering a parent task) */}
              {item.kind === 'task' && task.subtasks.length > 0 && (
                <div className="mt-2.5 pt-2 border-t border-white/[0.08]">
                  <p className="text-[10px] font-mono text-zinc-400 mb-1">
                    {completedSubs}/{task.subtasks.length} subtasks
                  </p>
                  <div className="space-y-1">
                    {task.subtasks.slice(0, 4).map((sub) => (
                      <div
                        key={sub.id}
                        className="flex items-center gap-1.5 text-[11px]"
                      >
                        <span
                          className={`flex h-3 w-3 shrink-0 items-center justify-center rounded border ${
                            sub.completed
                              ? 'border-emerald-400 bg-emerald-400 text-[#0A0A0C]'
                              : 'border-white/25'
                          }`}
                        >
                          {sub.completed && (
                            <Check className="w-2 h-2 stroke-[3]" />
                          )}
                        </span>
                        <span
                          className={`truncate ${
                            sub.completed
                              ? 'line-through text-zinc-500'
                              : 'text-zinc-300'
                          }`}
                        >
                          {sub.title}
                        </span>
                        {sub.scheduled_date && (
                          <span className="ml-auto text-[9px] font-mono text-zinc-500 shrink-0">
                            {formatShortDateLabel(sub.scheduled_date)}
                          </span>
                        )}
                      </div>
                    ))}
                    {task.subtasks.length > 4 && (
                      <p className="text-[10px] font-mono text-zinc-500 pl-4">
                        +{task.subtasks.length - 4} more subtasks
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

      <MonthlyTargetsModal
        open={targetsModalOpen}
        monthKey={activeMonthKey}
        boards={boards}
        targets={monthlyTargets}
        initialFocusBoardId={targetsModalBoardId}
        onClose={() => setTargetsModalOpen(false)}
        onChangeMonth={(nextMonthKey) => {
          const nextDate = `${nextMonthKey}-01`;
          setAnchorDateKey(nextDate);
          setSelectedDateKey(nextDate);
        }}
        onTargetsChanged={refreshMonthlyTargets}
        onRefreshHierarchy={onRefresh}
        onStartWork={onStartWork}
        onGoToTaskManagement={onGoToTaskManagement}
      />

      <TimeblockModal
        open={timeblockModalOpen}
        initialDateKey={tbModalStartDate}
        initialEndDateKey={tbModalEndDate}
        initialMode={tbModalDefaultMode}
        initialTimeblock={editingTimeblock}
        onClose={() => setTimeblockModalOpen(false)}
        onSaved={loadTimeblocks}
      />
    </div>
  );
}
