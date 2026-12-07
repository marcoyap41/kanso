'use client';

import React, { useEffect, useRef, useState } from 'react';
import { LayoutGroup, motion } from 'framer-motion';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  GripVertical,
  Layers,
  Palette,
  Pencil,
  Play,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { KansoDateInput, KansoTimeInput } from './KansoDateTimeInputs';
import {
  formatLoggedDuration,
  formatShortDateLabel,
  toLocalDateKey,
} from '@/lib/time';
import {
  BOARD_COLOR_PALETTE,
  MAX_TASK_BOARDS,
  type FocusSelection,
  type Project,
  type Subtask,
  type Task,
  type TaskBoard,
} from '@/types/kanso';

type ScheduleTarget =
  | { kind: 'task'; id: number }
  | { kind: 'subtask'; id: number };

type EditingItemTarget =
  | { kind: 'project'; id: number }
  | { kind: 'task'; id: number }
  | { kind: 'subtask'; id: number };

type ReorderKind = 'board' | 'project' | 'task' | 'subtask';

interface DragItem {
  kind: ReorderKind;
  id: number;
  parentId: number | null;
}

interface DragPreview {
  kind: ReorderKind;
  parentId: number | null;
  originalIds: number[];
  orderedIds: number[];
}

const REORDER_SPRING = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 38,
  mass: 0.8,
};

function arraysEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function moveItemToTargetIndex(
  ids: number[],
  sourceId: number,
  targetId: number
): number[] {
  const fromIdx = ids.indexOf(sourceId);
  const toIdx = ids.indexOf(targetId);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return ids;
  const next = [...ids];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

function stepOrderIds(ids: number[], itemId: number, delta: -1 | 1): number[] {
  const idx = ids.indexOf(itemId);
  const swapIdx = idx + delta;
  if (idx === -1 || swapIdx < 0 || swapIdx >= ids.length) return ids;
  const next = [...ids];
  [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
  return next;
}

function reorderListByIds<T extends { id: number; position?: number }>(
  items: T[],
  orderedIds: number[]
): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const seen = new Set<number>();
  const ordered: T[] = [];

  for (const id of orderedIds) {
    const match = byId.get(id);
    if (match) {
      ordered.push(match);
      seen.add(id);
    }
  }
  for (const item of items) {
    if (!seen.has(item.id)) ordered.push(item);
  }
  return ordered.map((item, idx) => ({ ...item, position: idx }));
}

function applyOptimisticReorder(
  boards: TaskBoard[],
  kind: ReorderKind,
  parentId: number | null,
  orderedIds: number[]
): TaskBoard[] {
  if (kind === 'board') {
    return reorderListByIds(boards, orderedIds);
  }
  return boards.map((board) => {
    if (kind === 'project') {
      if (board.id !== parentId) return board;
      return { ...board, projects: reorderListByIds(board.projects, orderedIds) };
    }
    return {
      ...board,
      projects: board.projects.map((project) => {
        if (kind === 'task') {
          if (project.id !== parentId) return project;
          return { ...project, tasks: reorderListByIds(project.tasks, orderedIds) };
        }
        return {
          ...project,
          tasks: project.tasks.map((task) => {
            if (task.id !== parentId) return task;
            return { ...task, subtasks: reorderListByIds(task.subtasks, orderedIds) };
          }),
        };
      }),
    };
  });
}

interface TaskManagementViewProps {
  boards: TaskBoard[];
  onRefresh: () => Promise<void>;
  onStartWork: (selection: FocusSelection) => void;
}

export function TaskManagementView({
  boards,
  onRefresh,
  onStartWork,
}: TaskManagementViewProps) {
  const [selectedBoardId, setSelectedBoardId] = useState<number | null>(
    boards[0]?.id ?? null
  );
  const [expandedTasks, setExpandedTasks] = useState<Record<number, boolean>>(
    {}
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Board creation state
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [newBoardName, setNewBoardName] = useState('');
  const [newBoardColor, setNewBoardColor] = useState<string>(
    BOARD_COLOR_PALETTE[1].hex
  );

  // Board edit state
  const [editingBoardId, setEditingBoardId] = useState<number | null>(null);
  const [editBoardName, setEditBoardName] = useState('');
  const [editBoardColor, setEditBoardColor] = useState<string>('#FFFFFF');

  // Inline creation drafts
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectDesc, setNewProjectDesc] = useState('');
  const [addingProject, setAddingProject] = useState(false);

  const [taskDrafts, setTaskDrafts] = useState<Record<number, string>>({});
  const [subtaskDrafts, setSubtaskDrafts] = useState<Record<number, string>>(
    {}
  );

  // Inline editing state for projects, tasks, and subtasks
  const [editingItem, setEditingItem] = useState<EditingItemTarget | null>(
    null
  );
  const [editItemValue, setEditItemValue] = useState('');
  const [editProjectDesc, setEditProjectDesc] = useState('');

  // Task / subtask inline schedule editor state
  const [schedulingTarget, setSchedulingTarget] =
    useState<ScheduleTarget | null>(null);
  const [scheduleDateDraft, setScheduleDateDraft] = useState('');
  const [scheduleTimeDraft, setScheduleTimeDraft] = useState('');
  const [scheduleDurationDraft, setScheduleDurationDraft] = useState<
    number | null
  >(null);

  // Live drag projection + optimistic reorder state
  const [optimisticBoards, setOptimisticBoards] = useState<TaskBoard[] | null>(
    null
  );
  const [dragItem, setDragItem] = useState<DragItem | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const dragItemRef = useRef<DragItem | null>(null);
  const dragPreviewRef = useRef<DragPreview | null>(null);
  const didDropRef = useRef(false);
  const lastSwapRef = useRef<{ targetId: number; at: number } | null>(null);
  const dragPointerYRef = useRef<number | null>(null);

  // Smooth viewport edge auto-scrolling while dragging tall projects/tasks/subtasks
  useEffect(() => {
    if (!dragItem) {
      dragPointerYRef.current = null;
      return;
    }

    let rafId: number | null = null;
    const EDGE_ZONE = 135;
    const MIN_SPEED = 4;
    const MAX_SPEED = 24;

    const handleWindowDragOver = (e: DragEvent) => {
      if (e.clientY > 0 || e.clientX > 0) {
        dragPointerYRef.current = e.clientY;
      }
    };

    const handleDragFinish = () => {
      dragPointerYRef.current = null;
    };

    const tick = () => {
      const pointerY = dragPointerYRef.current;
      if (pointerY !== null && dragItemRef.current) {
        const vh = window.innerHeight;
        let scrollDelta = 0;

        if (pointerY > vh - EDGE_ZONE) {
          const intensity = Math.min(1, (pointerY - (vh - EDGE_ZONE)) / EDGE_ZONE);
          scrollDelta = MIN_SPEED + intensity * intensity * (MAX_SPEED - MIN_SPEED);
        } else if (pointerY < EDGE_ZONE) {
          const intensity = Math.min(1, (EDGE_ZONE - pointerY) / EDGE_ZONE);
          scrollDelta = -(MIN_SPEED + intensity * intensity * (MAX_SPEED - MIN_SPEED));
        }

        if (scrollDelta !== 0) {
          window.scrollBy({ top: scrollDelta, behavior: 'auto' });
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    window.addEventListener('dragover', handleWindowDragOver, true);
    window.addEventListener('dragend', handleDragFinish, true);
    window.addEventListener('drop', handleDragFinish, true);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.removeEventListener('dragover', handleWindowDragOver, true);
      window.removeEventListener('dragend', handleDragFinish, true);
      window.removeEventListener('drop', handleDragFinish, true);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      dragPointerYRef.current = null;
    };
  }, [dragItem]);

  const baseBoards = optimisticBoards ?? boards;
  const displayBoards = dragPreview
    ? applyOptimisticReorder(
        baseBoards,
        dragPreview.kind,
        dragPreview.parentId,
        dragPreview.orderedIds
      )
    : baseBoards;

  const activeBoard =
    displayBoards.find((b) => b.id === selectedBoardId) ||
    displayBoards[0] ||
    null;

  const canCreateBoard = displayBoards.length < MAX_TASK_BOARDS;

  async function runAction(fn: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  }

  async function commitReorder(
    kind: ReorderKind,
    parentId: number | null,
    currentIds: number[],
    nextIds: number[]
  ) {
    if (busy || arraysEqual(currentIds, nextIds)) return;

    if (kind === 'board' && selectedBoardId === null && activeBoard) {
      setSelectedBoardId(activeBoard.id);
    }

    setOptimisticBoards(
      applyOptimisticReorder(baseBoards, kind, parentId, nextIds)
    );

    try {
      await runAction(async () => {
        if (kind === 'board') {
          await api.reorderBoards(nextIds);
        } else if (kind === 'project') {
          await api.reorderProjects(parentId!, nextIds);
        } else if (kind === 'task') {
          await api.reorderTasks(parentId!, nextIds);
        } else {
          await api.reorderSubtasks(parentId!, nextIds);
        }
      });
    } finally {
      setOptimisticBoards(null);
    }
  }

  function clearDragState() {
    dragItemRef.current = null;
    dragPreviewRef.current = null;
    lastSwapRef.current = null;
    dragPointerYRef.current = null;
    setDragItem(null);
    setDragPreview(null);
  }

  function startDrag(
    e: React.DragEvent,
    item: DragItem,
    currentIds: number[],
    cardSelector?: string
  ) {
    if (busy) {
      e.preventDefault();
      return;
    }
    e.stopPropagation();
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(
      'text/plain',
      `${item.kind}:${item.parentId ?? 'root'}:${item.id}`
    );
    if (cardSelector) {
      const card = e.currentTarget.closest(cardSelector) as HTMLElement | null;
      if (card && e.dataTransfer.setDragImage) {
        e.dataTransfer.setDragImage(card, 24, 20);
      }
    }
    didDropRef.current = false;
    lastSwapRef.current = null;
    dragPointerYRef.current = e.clientY;
    dragItemRef.current = item;
    const initialPreview: DragPreview = {
      kind: item.kind,
      parentId: item.parentId,
      originalIds: currentIds,
      orderedIds: currentIds,
    };
    dragPreviewRef.current = initialPreview;
    window.requestAnimationFrame(() => {
      setDragItem(item);
      setDragPreview(initialPreview);
    });
  }

  function endDrag() {
    clearDragState();
  }

  function handleProjectedDragOver(
    e: React.DragEvent,
    kind: ReorderKind,
    targetId: number,
    parentId: number | null,
    axis: 'x' | 'y'
  ) {
    const current = dragItemRef.current;
    const preview = dragPreviewRef.current;
    if (
      !current ||
      !preview ||
      current.kind !== kind ||
      current.parentId !== parentId
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (current.id === targetId) return;

    const fromIdx = preview.orderedIds.indexOf(current.id);
    const toIdx = preview.orderedIds.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;

    const now = Date.now();
    const elapsed = now - (lastSwapRef.current?.at ?? 0);

    if (axis === 'y') {
      const rect = e.currentTarget.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (fromIdx < toIdx && e.clientY < midY) return;
      if (fromIdx > toIdx && e.clientY > midY) return;
      if (elapsed < 120) return;
    } else {
      const minWait =
        lastSwapRef.current?.targetId === targetId ? 320 : 180;
      if (elapsed < minWait) return;
    }

    const nextIds = moveItemToTargetIndex(
      preview.orderedIds,
      current.id,
      targetId
    );
    if (!arraysEqual(preview.orderedIds, nextIds)) {
      lastSwapRef.current = { targetId, at: now };
      const updated: DragPreview = { ...preview, orderedIds: nextIds };
      dragPreviewRef.current = updated;
      setDragPreview(updated);
    }
  }

  function handleContainerDragOver(
    e: React.DragEvent,
    kind: ReorderKind,
    parentId: number | null
  ) {
    const current = dragItemRef.current;
    if (!current || current.kind !== kind || current.parentId !== parentId) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
  }

  function handleProjectedDrop(
    e: React.DragEvent,
    kind: ReorderKind,
    parentId: number | null
  ) {
    const current = dragItemRef.current;
    const preview = dragPreviewRef.current;
    if (
      !current ||
      !preview ||
      current.kind !== kind ||
      current.parentId !== parentId
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    didDropRef.current = true;
    const { originalIds, orderedIds } = preview;
    clearDragState();
    void commitReorder(kind, parentId, originalIds, orderedIds);
  }

  function handleHandleKeyDown(
    e: React.KeyboardEvent,
    kind: ReorderKind,
    itemId: number,
    parentId: number | null,
    currentIds: number[],
    axis: 'x' | 'y'
  ) {
    let delta: -1 | 1 | null = null;
    if (axis === 'x') {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') delta = -1;
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') delta = 1;
    } else {
      if (e.key === 'ArrowUp') delta = -1;
      else if (e.key === 'ArrowDown') delta = 1;
    }
    if (delta === null) return;
    e.preventDefault();
    e.stopPropagation();
    const nextIds = stepOrderIds(currentIds, itemId, delta);
    void commitReorder(kind, parentId, currentIds, nextIds);
  }

  async function handleCreateBoard(e: React.FormEvent) {
    e.preventDefault();
    if (!newBoardName.trim() || !canCreateBoard) return;
    await runAction(async () => {
      const created = await api.createBoard({
        name: newBoardName.trim(),
        color: newBoardColor,
      });
      setSelectedBoardId(created.id);
      setNewBoardName('');
      setCreatingBoard(false);
    });
  }

  async function handleSaveBoardEdit(e: React.FormEvent, boardId: number) {
    e.preventDefault();
    if (!editBoardName.trim()) return;
    await runAction(async () => {
      await api.updateBoard(boardId, {
        name: editBoardName.trim(),
        color: editBoardColor,
      });
      setEditingBoardId(null);
    });
  }

  async function handleDeleteBoard(boardId: number) {
    await runAction(async () => {
      await api.deleteBoard(boardId);
      if (selectedBoardId === boardId) {
        setSelectedBoardId(null);
      }
    });
  }

  async function handleToggleBoardHighlight(board: TaskBoard) {
    await runAction(async () => {
      await api.updateBoard(board.id, { highlighted: !board.highlighted });
    });
  }

  async function handleToggleProjectHighlight(project: Project) {
    await runAction(async () => {
      await api.updateProject(project.id, {
        highlighted: !project.highlighted,
      });
    });
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    if (!activeBoard || !newProjectName.trim()) return;
    await runAction(async () => {
      await api.createProject({
        board_id: activeBoard.id,
        name: newProjectName.trim(),
        description: newProjectDesc.trim(),
      });
      setNewProjectName('');
      setNewProjectDesc('');
      setAddingProject(false);
    });
  }

  async function handleDeleteProject(projectId: number) {
    await runAction(async () => {
      await api.deleteProject(projectId);
    });
  }

  async function handleCreateTask(e: React.FormEvent, projectId: number) {
    e.preventDefault();
    const title = (taskDrafts[projectId] || '').trim();
    if (!title) return;
    await runAction(async () => {
      const created = await api.createTask({ project_id: projectId, title });
      setTaskDrafts((prev) => ({ ...prev, [projectId]: '' }));
      setExpandedTasks((prev) => ({ ...prev, [created.id]: true }));
    });
  }

  async function handleToggleTask(task: Task) {
    await runAction(async () => {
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
    });
  }

  async function handleDeleteTask(taskId: number) {
    await runAction(async () => {
      await api.deleteTask(taskId);
    });
  }

  async function handleCreateSubtask(e: React.FormEvent, taskId: number) {
    e.preventDefault();
    const title = (subtaskDrafts[taskId] || '').trim();
    if (!title) return;
    await runAction(async () => {
      await api.createSubtask({ task_id: taskId, title });
      setSubtaskDrafts((prev) => ({ ...prev, [taskId]: '' }));
      setExpandedTasks((prev) => ({ ...prev, [taskId]: true }));
    });
  }

  async function handleToggleSubtask(subtaskId: number, completed: boolean) {
    await runAction(async () => {
      await api.updateSubtask(subtaskId, { completed: !completed });
    });
  }

  async function handleDeleteSubtask(subtaskId: number) {
    await runAction(async () => {
      await api.deleteSubtask(subtaskId);
    });
  }

  function startEditingProject(project: Project) {
    setEditingItem({ kind: 'project', id: project.id });
    setEditItemValue(project.name);
    setEditProjectDesc(project.description || '');
  }

  function startEditingTask(task: Task) {
    setEditingItem({ kind: 'task', id: task.id });
    setEditItemValue(task.title);
  }

  function startEditingSubtask(subtask: Subtask) {
    setEditingItem({ kind: 'subtask', id: subtask.id });
    setEditItemValue(subtask.title);
  }

  function cancelEditingItem() {
    setEditingItem(null);
  }

  async function handleSaveItemEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingItem) return;
    const trimmed = editItemValue.trim();
    if (!trimmed) return;

    await runAction(async () => {
      if (editingItem.kind === 'project') {
        await api.updateProject(editingItem.id, {
          name: trimmed,
          description: editProjectDesc.trim(),
        });
      } else if (editingItem.kind === 'task') {
        await api.updateTask(editingItem.id, { title: trimmed });
      } else {
        await api.updateSubtask(editingItem.id, { title: trimmed });
      }
      setEditingItem(null);
    });
  }

  function openScheduleEditor(
    kind: ScheduleTarget['kind'],
    item: Task | Subtask
  ) {
    if (schedulingTarget?.kind === kind && schedulingTarget.id === item.id) {
      setSchedulingTarget(null);
      return;
    }
    setSchedulingTarget({ kind, id: item.id });
    setScheduleDateDraft(item.scheduled_date || toLocalDateKey(new Date()));
    setScheduleTimeDraft(item.scheduled_time || '');
    setScheduleDurationDraft(item.scheduled_duration_minutes ?? null);
  }

  async function applyScheduleUpdate(
    target: ScheduleTarget,
    payload: {
      scheduled_date: string | null;
      scheduled_time: string | null;
      scheduled_duration_minutes: number | null;
    }
  ) {
    await runAction(async () => {
      if (target.kind === 'task') {
        await api.updateTask(target.id, payload);
      } else {
        await api.updateSubtask(target.id, payload);
      }
      setSchedulingTarget(null);
    });
  }

  async function handleSaveSchedule(
    e: React.FormEvent,
    target: ScheduleTarget
  ) {
    e.preventDefault();
    await applyScheduleUpdate(target, {
      scheduled_date: scheduleDateDraft || null,
      scheduled_time: scheduleTimeDraft || null,
      scheduled_duration_minutes: scheduleDurationDraft,
    });
  }

  async function handleClearSchedule(target: ScheduleTarget) {
    await applyScheduleUpdate(target, {
      scheduled_date: null,
      scheduled_time: null,
      scheduled_duration_minutes: null,
    });
  }

  function renderInlineScheduleForm(
    target: ScheduleTarget,
    hasSchedule: boolean
  ) {
    return (
      <form
        onSubmit={(e) => handleSaveSchedule(e, target)}
        className="mt-2.5 rounded-xl border border-white/15 bg-[#0A0A0C] p-3 flex flex-wrap items-end gap-2.5"
      >
        <div className="flex-1 min-w-[140px]">
          <label className="block text-[11px] font-medium text-zinc-400 mb-1">
            Date (DD/MM/YYYY)
          </label>
          <KansoDateInput
            value={scheduleDateDraft}
            onChange={setScheduleDateDraft}
            required
            compact
          />
        </div>

        <div className="w-32">
          <label className="block text-[11px] font-medium text-zinc-400 mb-1">
            Time (24h, opt)
          </label>
          <KansoTimeInput
            value={scheduleTimeDraft}
            onChange={setScheduleTimeDraft}
            allowEmpty
            compact
          />
        </div>

        <div className="w-24">
          <label className="block text-[11px] font-medium text-zinc-400 mb-1">
            Duration (opt)
          </label>
          <select
            value={scheduleDurationDraft ?? ''}
            onChange={(e) =>
              setScheduleDurationDraft(
                e.target.value ? Number(e.target.value) : null
              )
            }
            className="w-full rounded-lg border border-white/15 bg-[#121318] px-2 py-1.5 text-xs text-white focus:border-white/35 focus:outline-none"
          >
            <option value="">-</option>
            {scheduleDurationDraft !== null &&
              ![15, 25, 30, 45, 50, 60, 90, 120, 180, 240].includes(
                scheduleDurationDraft
              ) && (
                <option value={scheduleDurationDraft}>
                  {scheduleDurationDraft}m
                </option>
              )}
            <option value={15}>15m</option>
            <option value={25}>25m</option>
            <option value={30}>30m</option>
            <option value={45}>45m</option>
            <option value={50}>50m</option>
            <option value={60}>1h</option>
            <option value={90}>1h 30m</option>
            <option value={120}>2h</option>
            <option value={180}>3h</option>
            <option value={240}>4h</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5 ml-auto">
          {hasSchedule && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleClearSchedule(target)}
              className="rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1.5 text-[11px] font-medium text-rose-300 transition"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={() => setSchedulingTarget(null)}
            className="rounded-lg border border-white/15 px-2.5 py-1.5 text-[11px] text-zinc-400 hover:text-white transition"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-white text-[#0A0A0C] hover:bg-zinc-200 px-3 py-1.5 text-[11px] font-semibold transition"
          >
            Save
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="relative z-10 w-full max-w-6xl mx-auto px-5 sm:px-8 pt-14 sm:pt-16 pb-28">
      {/* Page Title & Hierarchy Legend */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
        <div>
          <p className="text-[10px] font-mono uppercase tracking-[0.24em] text-zinc-500 mb-2">
            SYSTEM_TREE // BOARD → PROJECT → TASK → SUBTASK
          </p>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-white inline-flex items-center gap-2">
            <span>Task Management</span>
            <span
              aria-hidden="true"
              className="inline-block w-[3px] h-7 sm:h-10 bg-white rounded-[1px] shadow-[0_0_10px_rgba(255,255,255,0.9)] animate-kanso-caret"
            />
          </h1>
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
          <p className="text-xs text-zinc-500 mt-2">
            Configure up to 5 color-coded Task Boards to structure your focus
            sessions
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="rounded-full border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-mono text-zinc-300">
            {displayBoards.length} / {MAX_TASK_BOARDS} Boards
          </span>
          <button
            type="button"
            disabled={!canCreateBoard}
            onClick={() => setCreatingBoard((prev) => !prev)}
            title={
              canCreateBoard
                ? 'Create a new Task Board'
                : 'Maximum of 5 Task Boards reached'
            }
            className="inline-flex items-center gap-1.5 rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed px-4 py-2 text-xs font-semibold transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Board</span>
          </button>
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

      {/* New Task Board Drawer */}
      {creatingBoard && (
        <form
          onSubmit={handleCreateBoard}
          className="mb-6 rounded-3xl border border-white/15 bg-[#121216] p-5 shadow-2xl"
        >
          <div className="flex flex-col md:flex-row md:items-end gap-4">
            <div className="flex-1">
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                Task Board Name
              </label>
              <input
                type="text"
                required
                value={newBoardName}
                onChange={(e) => setNewBoardName(e.target.value)}
                placeholder="e.g. College, Startup, Health, Personal"
                className="w-full rounded-xl border border-white/15 bg-white/[0.07] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-white/40 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                Assign Color
              </label>
              <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2">
                {BOARD_COLOR_PALETTE.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setNewBoardColor(c.hex)}
                    title={c.label}
                    className={`h-5 w-5 rounded-full transition-transform ${
                      newBoardColor === c.hex
                        ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#070709]'
                        : 'opacity-70 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busy}
                className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 px-5 py-2.5 text-xs font-semibold transition"
              >
                Create Board
              </button>
              <button
                type="button"
                onClick={() => setCreatingBoard(false)}
                className="rounded-full border border-white/15 bg-white/[0.03] px-4 py-2.5 text-xs text-zinc-300 hover:text-white transition"
              >
                Cancel
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Task Boards Strip (up to 5) */}
      <LayoutGroup id="kanso-boards">
        <div
          onDragOver={(e) => handleContainerDragOver(e, 'board', null)}
          onDrop={(e) => handleProjectedDrop(e, 'board', null)}
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-8"
        >
          {displayBoards.map((board) => {
            const boardIds = displayBoards.map((b) => b.id);
            const isSelected = activeBoard?.id === board.id;
            const isEditing = editingBoardId === board.id;
            const isDraggingBoard =
              dragItem?.kind === 'board' && dragItem.id === board.id;
            const totalTasks = board.projects.reduce(
              (sum, p) => sum + p.tasks.length,
              0
            );

            if (isEditing) {
              return (
                <motion.form
                  key={board.id}
                  layout="position"
                  transition={REORDER_SPRING}
                  onSubmit={(e) => handleSaveBoardEdit(e, board.id)}
                  className="rounded-2xl border border-white/30 bg-[#121216] p-3.5 space-y-2.5"
                >
                  <input
                    type="text"
                    required
                    value={editBoardName}
                    onChange={(e) => setEditBoardName(e.target.value)}
                    className="w-full rounded-lg border border-white/20 bg-white/[0.07] px-2.5 py-1.5 text-xs text-white focus:outline-none"
                  />
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {BOARD_COLOR_PALETTE.map((c) => (
                      <button
                        key={c.hex}
                        type="button"
                        onClick={() => setEditBoardColor(c.hex)}
                        className={`h-4 w-4 rounded-full ${
                          editBoardColor === c.hex
                            ? 'ring-2 ring-white ring-offset-1 ring-offset-[#121216]'
                            : 'opacity-70'
                        }`}
                        style={{ backgroundColor: c.hex }}
                      />
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="submit"
                      className="rounded-full bg-white text-[#0A0A0C] px-3 py-1 text-[11px] font-semibold"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingBoardId(null)}
                      className="rounded-full border border-white/15 px-2.5 py-1 text-[11px] text-zinc-400"
                    >
                      Cancel
                    </button>
                  </div>
                </motion.form>
              );
            }

            return (
              <motion.div
                key={board.id}
                layout="position"
                transition={REORDER_SPRING}
              >
                <div
                  draggable={!busy && displayBoards.length > 1}
                  onDragStart={(e) =>
                    startDrag(
                      e,
                      { kind: 'board', id: board.id, parentId: null },
                      boardIds
                    )
                  }
                  onDragEnd={endDrag}
                  onDragOver={(e) =>
                    handleProjectedDragOver(e, 'board', board.id, null, 'x')
                  }
                  onDrop={(e) => handleProjectedDrop(e, 'board', null)}
                  onClick={() => setSelectedBoardId(board.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      setSelectedBoardId(board.id);
                    }
                  }}
                  style={
                    isDraggingBoard
                      ? undefined
                      : {
                          borderColor: isSelected
                            ? `${board.color}75`
                            : `${board.color}35`,
                        }
                  }
                  className={`group relative h-full cursor-pointer rounded-2xl border p-4 transition-colors ${
                    isDraggingBoard
                      ? 'border-dashed !border-sky-400/75 !bg-sky-500/[0.08] ring-1 ring-sky-400/35 shadow-[0_0_24px_rgba(56,189,248,0.16)]'
                      : isSelected
                        ? 'bg-[#14141A] shadow-[0_12px_36px_rgba(0,0,0,0.55)]'
                        : 'bg-[#121216]/85 hover:!border-white/30 hover:bg-[#14141A]'
                  }`}
                >
                  <div
                    className={
                      isDraggingBoard
                        ? 'opacity-50 transition-opacity'
                        : 'transition-opacity'
                    }
                  >
                    {/* Top color bar & drag handle */}
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div
                        className="h-1 w-10 rounded-full transition-all group-hover:w-14"
                        style={{ backgroundColor: board.color }}
                      />
                      {displayBoards.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) =>
                            handleHandleKeyDown(
                              e,
                              'board',
                              board.id,
                              null,
                              boardIds,
                              'x'
                            )
                          }
                          title="Drag to reorder board (or press ← / →)"
                          aria-label={`Reorder board ${board.name}`}
                          className="rounded-md p-0.5 text-zinc-500 hover:bg-white/10 hover:text-zinc-200 cursor-grab active:cursor-grabbing opacity-60 group-hover:opacity-100 transition"
                        >
                          <GripVertical className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="text-sm font-semibold text-white truncate">
                          {board.name}
                        </h2>
                        <p className="text-[11px] font-mono text-zinc-500 mt-0.5">
                          {board.projects.length}{' '}
                          {board.projects.length === 1 ? 'project' : 'projects'}{' '}
                          · {totalTasks} {totalTasks === 1 ? 'task' : 'tasks'}
                        </p>
                      </div>
                    </div>

                    {/* Edit / Highlight / Delete Board actions */}
                    <div
                      className={`mt-3 flex items-center gap-1.5 transition-opacity ${
                        board.highlighted
                          ? 'opacity-100'
                          : 'opacity-0 group-hover:opacity-100'
                      }`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleBoardHighlight(board)}
                        disabled={busy}
                        title={
                          board.highlighted
                            ? 'Remove board highlight on Home'
                            : 'Highlight board on Home'
                        }
                        aria-label={
                          board.highlighted
                            ? `Remove highlight from ${board.name}`
                            : `Highlight ${board.name} on Home`
                        }
                        style={
                          board.highlighted ? { color: board.color } : undefined
                        }
                        className={`rounded-lg p-1 transition hover:bg-white/10 ${
                          board.highlighted
                            ? ''
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingBoardId(board.id);
                          setEditBoardName(board.name);
                          setEditBoardColor(board.color);
                        }}
                        title="Edit board name or color"
                        className={`rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition ${
                          board.highlighted
                            ? 'opacity-0 group-hover:opacity-100'
                            : ''
                        }`}
                      >
                        <Palette className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBoard(board.id)}
                        title="Delete board"
                        className={`rounded-lg p-1 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300 transition ${
                          board.highlighted
                            ? 'opacity-0 group-hover:opacity-100'
                            : ''
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </motion.div>
            );
          })}

          {displayBoards.length === 0 && (
            <div className="col-span-full rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-8 text-center text-sm text-zinc-400">
              Click <strong className="text-white">New Board</strong> above to
              create your first Task Board (up to 5).
            </div>
          )}
        </div>
      </LayoutGroup>

      {/* Selected Board Workspace: Projects -> Tasks -> Subtasks */}
      {activeBoard && (
        <section
          style={{ borderColor: `${activeBoard.color}35` }}
          className="rounded-3xl border bg-[#121216]/90 backdrop-blur-xl p-5 sm:p-7"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 mb-6 border-b border-white/[0.08]">
            <div className="flex items-center gap-3">
              <span
                className="h-3.5 w-3.5 rounded-full shrink-0"
                style={{
                  backgroundColor: activeBoard.color,
                  boxShadow: `0 0 7px ${activeBoard.color}60`,
                }}
              />
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                    {activeBoard.name}
                  </h2>
                  <button
                    type="button"
                    onClick={() => handleToggleBoardHighlight(activeBoard)}
                    disabled={busy}
                    style={
                      activeBoard.highlighted
                        ? {
                            color: activeBoard.color,
                            backgroundColor: `${activeBoard.color}1A`,
                            borderColor: `${activeBoard.color}55`,
                          }
                        : undefined
                    }
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                      activeBoard.highlighted
                        ? ''
                        : 'border-white/10 bg-white/[0.03] text-zinc-500 hover:border-white/25 hover:text-white'
                    }`}
                    title={
                      activeBoard.highlighted
                        ? 'Remove board highlight on Home'
                        : 'Highlight board on Home'
                    }
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>
                      {activeBoard.highlighted ? 'Highlighted' : 'Highlight'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingBoardId(activeBoard.id);
                      setEditBoardName(activeBoard.name);
                      setEditBoardColor(activeBoard.color);
                    }}
                    className="rounded-lg p-1 text-zinc-500 hover:text-white hover:bg-white/10 transition"
                    title="Edit Board"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-xs text-zinc-500">
                  Projects, tasks &amp; micro-subtasks inside {activeBoard.name}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setAddingProject((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.06] hover:bg-white/[0.12] px-4 py-2 text-xs font-semibold text-white transition self-start sm:self-auto"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Add Project</span>
            </button>
          </div>

          {/* Add Project Form */}
          {addingProject && (
            <form
              onSubmit={handleCreateProject}
              className="mb-6 rounded-2xl border border-white/15 bg-[#0A0A0C] p-4 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
            >
              <div className="flex-1">
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Project Name
                </label>
                <input
                  type="text"
                  required
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder="e.g. Metopen"
                  className="w-full rounded-xl border border-white/15 bg-white/[0.07] px-3 py-2 text-sm text-white placeholder:text-zinc-600 focus:border-white/40 focus:outline-none"
                />
              </div>
              <div className="flex-1">
                <label className="block text-xs font-medium text-zinc-400 mb-1">
                  Short Note (optional)
                </label>
                <input
                  type="text"
                  value={newProjectDesc}
                  onChange={(e) => setNewProjectDesc(e.target.value)}
                  placeholder="e.g. Research methodology deliverables"
                  className="w-full rounded-xl border border-white/15 bg-white/[0.07] px-3 py-2 text-sm text-white placeholder:text-zinc-600 focus:border-white/40 focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 px-4 py-2 text-xs font-semibold transition"
                >
                  Save Project
                </button>
                <button
                  type="button"
                  onClick={() => setAddingProject(false)}
                  className="rounded-full border border-white/15 px-3.5 py-2 text-xs text-zinc-400 hover:text-white"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Projects Grid */}
          {activeBoard.projects.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/15 py-12 text-center">
              <Layers className="w-7 h-7 text-zinc-600 mx-auto mb-2.5" />
              <p className="text-sm text-zinc-400">
                No projects inside <strong>{activeBoard.name}</strong> yet.
              </p>
              <button
                type="button"
                onClick={() => setAddingProject(true)}
                className="mt-4 rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 px-4 py-2 text-xs font-semibold transition"
              >
                + Create First Project
              </button>
            </div>
          ) : (
            <LayoutGroup id={`kanso-projects-${activeBoard.id}`}>
              <div
                onDragOver={(e) =>
                  handleContainerDragOver(e, 'project', activeBoard.id)
                }
                onDrop={(e) =>
                  handleProjectedDrop(e, 'project', activeBoard.id)
                }
                className="grid grid-cols-1 lg:grid-cols-2 gap-5"
              >
                {activeBoard.projects.map((project) => {
                  const projectIds = activeBoard.projects.map((p) => p.id);
                  const projectAxis: 'x' | 'y' =
                    typeof window !== 'undefined' && window.innerWidth < 1024
                      ? 'y'
                      : 'x';
                  const isDraggingProject =
                    dragItem?.kind === 'project' && dragItem.id === project.id;
                  const isEditingProject =
                    editingItem?.kind === 'project' &&
                    editingItem.id === project.id;
                  const taskIds = project.tasks.map((t) => t.id);

                  return (
                    <motion.div
                      key={project.id}
                      layout="position"
                      transition={REORDER_SPRING}
                      className="flex flex-col"
                    >
                      <div
                        data-reorder-project={project.id}
                        onDragOver={(e) =>
                          handleProjectedDragOver(
                            e,
                            'project',
                            project.id,
                            activeBoard.id,
                            projectAxis
                          )
                        }
                        onDrop={(e) =>
                          handleProjectedDrop(e, 'project', activeBoard.id)
                        }
                        style={
                          isDraggingProject
                            ? undefined
                            : {
                                borderColor: project.highlighted
                                  ? `${activeBoard.color}70`
                                  : `${activeBoard.color}28`,
                                boxShadow: project.highlighted
                                  ? `0 0 26px -10px ${activeBoard.color}45`
                                  : undefined,
                              }
                        }
                        className={`relative flex-1 rounded-2xl border p-5 flex flex-col justify-between transition-colors ${
                          isDraggingProject
                            ? 'border-dashed !border-sky-400/75 !bg-sky-500/[0.06] ring-1 ring-sky-400/30 shadow-[0_0_28px_rgba(56,189,248,0.14)]'
                            : 'bg-[#0B0B0F]'
                        }`}
                      >
                        <div
                          className={
                            isDraggingProject
                              ? 'opacity-55 transition-opacity'
                              : 'transition-opacity'
                          }
                        >
                          {/* Project Header */}
                          <div
                            draggable={
                              !busy &&
                              !isEditingProject &&
                              activeBoard.projects.length > 1
                            }
                            onDragStart={(e) =>
                              startDrag(
                                e,
                                {
                                  kind: 'project',
                                  id: project.id,
                                  parentId: activeBoard.id,
                                },
                                projectIds,
                                '[data-reorder-project]'
                              )
                            }
                            onDragEnd={endDrag}
                            className="flex items-start justify-between gap-3 mb-4"
                          >
                            {isEditingProject ? (
                              <form
                                onSubmit={handleSaveItemEdit}
                                className="flex-1 space-y-2"
                              >
                                <input
                                  type="text"
                                  required
                                  autoFocus
                                  maxLength={160}
                                  value={editItemValue}
                                  onChange={(e) =>
                                    setEditItemValue(e.target.value)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      cancelEditingItem();
                                    }
                                  }}
                                  placeholder="Project name"
                                  className="w-full rounded-xl border border-white/25 bg-white/[0.08] px-3 py-1.5 text-sm font-semibold text-white placeholder:text-zinc-500 focus:border-white/50 focus:outline-none"
                                />
                                <input
                                  type="text"
                                  value={editProjectDesc}
                                  onChange={(e) =>
                                    setEditProjectDesc(e.target.value)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      cancelEditingItem();
                                    }
                                  }}
                                  placeholder="Short note (optional)"
                                  className="w-full rounded-xl border border-white/15 bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-white/35 focus:outline-none"
                                />
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="submit"
                                    disabled={busy || !editItemValue.trim()}
                                    className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 disabled:opacity-40 px-3.5 py-1 text-xs font-semibold transition"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={cancelEditingItem}
                                    className="rounded-full border border-white/15 px-3 py-1 text-xs text-zinc-400 hover:text-white transition"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <>
                                <div>
                                  <div className="flex items-center gap-2">
                                    {activeBoard.projects.length > 1 && (
                                      <button
                                        type="button"
                                        onKeyDown={(e) =>
                                          handleHandleKeyDown(
                                            e,
                                            'project',
                                            project.id,
                                            activeBoard.id,
                                            projectIds,
                                            projectAxis
                                          )
                                        }
                                        title="Drag to reorder project (or press arrow keys)"
                                        aria-label={`Reorder project ${project.name}`}
                                        className="rounded-md p-0.5 text-zinc-500 hover:bg-white/10 hover:text-zinc-200 cursor-grab active:cursor-grabbing transition shrink-0"
                                      >
                                        <GripVertical className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    <span
                                      className="h-2.5 w-2.5 rounded-full shrink-0"
                                      style={{
                                        backgroundColor: activeBoard.color,
                                        boxShadow: `0 0 6px ${activeBoard.color}60`,
                                      }}
                                    />
                                    <h3 className="text-base font-bold text-white">
                                      {project.name}
                                    </h3>
                                  </div>
                                  {project.description && (
                                    <p className="text-xs text-zinc-500 mt-1">
                                      {project.description}
                                    </p>
                                  )}
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleToggleProjectHighlight(project)
                                    }
                                    disabled={busy}
                                    title={
                                      project.highlighted
                                        ? 'Remove project highlight on Home'
                                        : 'Highlight project on Home'
                                    }
                                    aria-label={
                                      project.highlighted
                                        ? `Remove highlight from ${project.name}`
                                        : `Highlight ${project.name} on Home`
                                    }
                                    style={
                                      project.highlighted
                                        ? { color: activeBoard.color }
                                        : undefined
                                    }
                                    className={`rounded-lg p-1.5 transition hover:bg-white/10 ${
                                      project.highlighted
                                        ? ''
                                        : 'text-zinc-500 hover:text-white'
                                    }`}
                                  >
                                    <Sparkles className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => startEditingProject(project)}
                                    title="Rename project"
                                    aria-label={`Rename project ${project.name}`}
                                    className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/10 hover:text-white transition"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleDeleteProject(project.id)
                                    }
                                    title="Delete Project"
                                    className="rounded-lg p-1.5 text-zinc-600 hover:bg-rose-500/15 hover:text-rose-300 transition"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </>
                            )}
                          </div>

                          {/* Tasks List */}
                          <LayoutGroup id={`kanso-tasks-${project.id}`}>
                            <div
                              onDragOver={(e) =>
                                handleContainerDragOver(e, 'task', project.id)
                              }
                              onDrop={(e) =>
                                handleProjectedDrop(e, 'task', project.id)
                              }
                              className="space-y-2.5"
                            >
                              {project.tasks.map((task) => {
                                const isExpanded =
                                  expandedTasks[task.id] ??
                                  task.subtasks.length > 0;
                                const completedSubs = task.subtasks.filter(
                                  (s) => s.completed
                                ).length;
                                const isDraggingTask =
                                  dragItem?.kind === 'task' &&
                                  dragItem.id === task.id;
                                const isEditingTask =
                                  editingItem?.kind === 'task' &&
                                  editingItem.id === task.id;
                                const subtaskIds = task.subtasks.map(
                                  (s) => s.id
                                );

                                return (
                                  <motion.div
                                    key={task.id}
                                    layout="position"
                                    transition={REORDER_SPRING}
                                  >
                                    <div
                                      data-reorder-task={task.id}
                                      onDragOver={(e) =>
                                        handleProjectedDragOver(
                                          e,
                                          'task',
                                          task.id,
                                          project.id,
                                          'y'
                                        )
                                      }
                                      onDrop={(e) =>
                                        handleProjectedDrop(
                                          e,
                                          'task',
                                          project.id
                                        )
                                      }
                                      className={`relative rounded-xl border p-3.5 transition-colors ${
                                        isDraggingTask
                                          ? 'border-dashed !border-sky-400/75 !bg-sky-500/[0.08] ring-1 ring-sky-400/35 shadow-[0_0_20px_rgba(56,189,248,0.14)]'
                                          : 'border-white/10 bg-[#121216]'
                                      }`}
                                    >
                                      <div
                                        className={
                                          isDraggingTask
                                            ? 'opacity-55 transition-opacity'
                                            : 'transition-opacity'
                                        }
                                      >
                                        <div
                                          draggable={
                                            !busy &&
                                            !isEditingTask &&
                                            project.tasks.length > 1
                                          }
                                          onDragStart={(e) =>
                                            startDrag(
                                              e,
                                              {
                                                kind: 'task',
                                                id: task.id,
                                                parentId: project.id,
                                              },
                                              taskIds,
                                              '[data-reorder-task]'
                                            )
                                          }
                                          onDragEnd={endDrag}
                                          className="flex items-center justify-between gap-2"
                                        >
                                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                            {project.tasks.length > 1 && (
                                              <button
                                                type="button"
                                                onKeyDown={(e) =>
                                                  handleHandleKeyDown(
                                                    e,
                                                    'task',
                                                    task.id,
                                                    project.id,
                                                    taskIds,
                                                    'y'
                                                  )
                                                }
                                                title="Drag to reorder task (or press ↑ / ↓)"
                                                aria-label={`Reorder task ${task.title}`}
                                                className="rounded-md p-0.5 text-zinc-500 hover:bg-white/10 hover:text-zinc-200 cursor-grab active:cursor-grabbing transition shrink-0"
                                              >
                                                <GripVertical className="w-3.5 h-3.5" />
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleToggleTask(task)
                                              }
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

                                            {isEditingTask ? (
                                              <form
                                                onSubmit={handleSaveItemEdit}
                                                className="flex items-center gap-1.5 flex-1 min-w-0"
                                              >
                                                <input
                                                  type="text"
                                                  required
                                                  autoFocus
                                                  maxLength={200}
                                                  value={editItemValue}
                                                  onChange={(e) =>
                                                    setEditItemValue(
                                                      e.target.value
                                                    )
                                                  }
                                                  onKeyDown={(e) => {
                                                    if (e.key === 'Escape') {
                                                      cancelEditingItem();
                                                    }
                                                  }}
                                                  className="flex-1 min-w-0 rounded-lg border border-white/25 bg-white/[0.08] px-2.5 py-1 text-sm font-semibold text-white focus:border-white/50 focus:outline-none"
                                                />
                                                <button
                                                  type="submit"
                                                  disabled={
                                                    busy ||
                                                    !editItemValue.trim()
                                                  }
                                                  title="Save task title"
                                                  aria-label="Save task title"
                                                  className="rounded-lg bg-white text-[#0A0A0C] hover:bg-zinc-200 disabled:opacity-40 p-1 transition shrink-0"
                                                >
                                                  <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={cancelEditingItem}
                                                  title="Cancel edit"
                                                  aria-label="Cancel task edit"
                                                  className="rounded-lg border border-white/15 p-1 text-zinc-400 hover:text-white transition shrink-0"
                                                >
                                                  <X className="w-3.5 h-3.5" />
                                                </button>
                                              </form>
                                            ) : (
                                              <>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setExpandedTasks(
                                                      (prev) => ({
                                                        ...prev,
                                                        [task.id]: !isExpanded,
                                                      })
                                                    )
                                                  }
                                                  className="flex items-center gap-1.5 text-left min-w-0"
                                                >
                                                  {isExpanded ? (
                                                    <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                                                  ) : (
                                                    <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                                                  )}
                                                  <span
                                                    className={`text-sm font-semibold truncate ${
                                                      task.completed
                                                        ? 'line-through text-zinc-500'
                                                        : 'text-zinc-100'
                                                    }`}
                                                  >
                                                    {task.title}
                                                  </span>
                                                </button>

                                                {task.subtasks.length > 0 && (
                                                  <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                                                    {completedSubs}/
                                                    {task.subtasks.length}
                                                  </span>
                                                )}

                                                {task.scheduled_date && (
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      openScheduleEditor(
                                                        'task',
                                                        task
                                                      )
                                                    }
                                                    title="Edit task schedule"
                                                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.05] hover:border-white/35 px-2.5 py-0.5 text-[10px] font-mono text-zinc-300 shrink-0 transition"
                                                  >
                                                    <Calendar className="w-2.5 h-2.5 text-zinc-400" />
                                                    <span>
                                                      {formatShortDateLabel(
                                                        task.scheduled_date
                                                      )}
                                                      {task.scheduled_time
                                                        ? ` · ${task.scheduled_time}`
                                                        : ''}
                                                    </span>
                                                  </button>
                                                )}
                                              </>
                                            )}
                                          </div>

                                          <div className="flex items-center gap-1.5 shrink-0">
                                            {task.time_spent_seconds > 0 && (
                                              <span className="text-[11px] font-mono text-zinc-500 mr-1">
                                                {formatLoggedDuration(
                                                  task.time_spent_seconds
                                                )}
                                              </span>
                                            )}
                                            {!isEditingTask && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  startEditingTask(task)
                                                }
                                                title="Rename task"
                                                aria-label={`Rename ${task.title}`}
                                                className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/10 hover:text-white transition"
                                              >
                                                <Pencil className="w-3.5 h-3.5" />
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() =>
                                                openScheduleEditor('task', task)
                                              }
                                              title={
                                                task.scheduled_date
                                                  ? 'Edit task schedule'
                                                  : 'Schedule task'
                                              }
                                              aria-label={`Schedule ${task.title}`}
                                              className={`rounded-lg p-1.5 transition ${
                                                (schedulingTarget?.kind ===
                                                  'task' &&
                                                  schedulingTarget.id ===
                                                    task.id) ||
                                                task.scheduled_date
                                                  ? 'bg-white/15 text-white hover:bg-white/25'
                                                  : 'text-zinc-500 hover:bg-white/10 hover:text-white'
                                              }`}
                                            >
                                              <Calendar className="w-3.5 h-3.5" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                onStartWork({
                                                  boardId: activeBoard.id,
                                                  projectId: project.id,
                                                  taskId: task.id,
                                                  subtaskId: null,
                                                })
                                              }
                                              title="Work on this task"
                                              className="inline-flex items-center gap-1 rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 px-3 py-1 text-xs font-semibold transition"
                                            >
                                              <Play className="w-2.5 h-2.5 fill-[#0A0A0C]" />
                                              <span>Work</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleDeleteTask(task.id)
                                              }
                                              title="Delete task"
                                              className="rounded-lg p-1 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-300 transition"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        </div>

                                        {/* Inline Task Schedule Editor */}
                                        {schedulingTarget?.kind === 'task' &&
                                          schedulingTarget.id === task.id &&
                                          renderInlineScheduleForm(
                                            { kind: 'task', id: task.id },
                                            Boolean(task.scheduled_date)
                                          )}

                                        {/* Optional Subtasks Section */}
                                        {isExpanded && (
                                          <LayoutGroup
                                            id={`kanso-subtasks-${task.id}`}
                                          >
                                            <div
                                              onDragOver={(e) =>
                                                handleContainerDragOver(
                                                  e,
                                                  'subtask',
                                                  task.id
                                                )
                                              }
                                              onDrop={(e) =>
                                                handleProjectedDrop(
                                                  e,
                                                  'subtask',
                                                  task.id
                                                )
                                              }
                                              className="mt-3 pl-6 space-y-1.5 border-l border-white/10 ml-2"
                                            >
                                              {task.subtasks.map((sub) => {
                                                const isDraggingSubtask =
                                                  dragItem?.kind ===
                                                    'subtask' &&
                                                  dragItem.id === sub.id;
                                                const isEditingSubtask =
                                                  editingItem?.kind ===
                                                    'subtask' &&
                                                  editingItem.id === sub.id;

                                                return (
                                                  <motion.div
                                                    key={sub.id}
                                                    layout="position"
                                                    transition={REORDER_SPRING}
                                                  >
                                                    <div
                                                      onDragOver={(e) =>
                                                        handleProjectedDragOver(
                                                          e,
                                                          'subtask',
                                                          sub.id,
                                                          task.id,
                                                          'y'
                                                        )
                                                      }
                                                      onDrop={(e) =>
                                                        handleProjectedDrop(
                                                          e,
                                                          'subtask',
                                                          task.id
                                                        )
                                                      }
                                                      className="relative"
                                                    >
                                                      <div
                                                        draggable={
                                                          !busy &&
                                                          !isEditingSubtask &&
                                                          task.subtasks.length >
                                                            1
                                                        }
                                                        onDragStart={(e) =>
                                                          startDrag(
                                                            e,
                                                            {
                                                              kind: 'subtask',
                                                              id: sub.id,
                                                              parentId: task.id,
                                                            },
                                                            subtaskIds
                                                          )
                                                        }
                                                        onDragEnd={endDrag}
                                                        className={`group/sub flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 transition-colors ${
                                                          isDraggingSubtask
                                                            ? 'border-dashed border-sky-400/70 bg-sky-500/[0.1] shadow-[0_0_16px_rgba(56,189,248,0.14)] opacity-80'
                                                            : 'border-transparent hover:bg-white/[0.04]'
                                                        }`}
                                                      >
                                                        <div className="flex items-center gap-2 min-w-0 flex-1">
                                                          {task.subtasks
                                                            .length > 1 && (
                                                            <button
                                                              type="button"
                                                              onKeyDown={(e) =>
                                                                handleHandleKeyDown(
                                                                  e,
                                                                  'subtask',
                                                                  sub.id,
                                                                  task.id,
                                                                  subtaskIds,
                                                                  'y'
                                                                )
                                                              }
                                                              title="Drag to reorder subtask (or press ↑ / ↓)"
                                                              aria-label={`Reorder subtask ${sub.title}`}
                                                              className="rounded p-0.5 text-zinc-600 hover:bg-white/10 hover:text-zinc-200 cursor-grab active:cursor-grabbing opacity-60 group-hover/sub:opacity-100 transition shrink-0"
                                                            >
                                                              <GripVertical className="w-3 h-3" />
                                                            </button>
                                                          )}
                                                          <button
                                                            type="button"
                                                            onClick={() =>
                                                              handleToggleSubtask(
                                                                sub.id,
                                                                sub.completed
                                                              )
                                                            }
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
                                                          {isEditingSubtask ? (
                                                            <form
                                                              onSubmit={
                                                                handleSaveItemEdit
                                                              }
                                                              className="flex items-center gap-1 flex-1 min-w-0"
                                                            >
                                                              <input
                                                                type="text"
                                                                required
                                                                autoFocus
                                                                maxLength={200}
                                                                value={
                                                                  editItemValue
                                                                }
                                                                onChange={(e) =>
                                                                  setEditItemValue(
                                                                    e.target
                                                                      .value
                                                                  )
                                                                }
                                                                onKeyDown={(
                                                                  e
                                                                ) => {
                                                                  if (
                                                                    e.key ===
                                                                    'Escape'
                                                                  ) {
                                                                    cancelEditingItem();
                                                                  }
                                                                }}
                                                                className="flex-1 min-w-0 rounded-md border border-white/25 bg-white/[0.08] px-2 py-0.5 text-xs text-white focus:border-white/50 focus:outline-none"
                                                              />
                                                              <button
                                                                type="submit"
                                                                disabled={
                                                                  busy ||
                                                                  !editItemValue.trim()
                                                                }
                                                                title="Save subtask title"
                                                                aria-label="Save subtask title"
                                                                className="rounded-md bg-white text-[#0A0A0C] hover:bg-zinc-200 disabled:opacity-40 p-0.5 transition shrink-0"
                                                              >
                                                                <Check className="w-3 h-3 stroke-[2.5]" />
                                                              </button>
                                                              <button
                                                                type="button"
                                                                onClick={
                                                                  cancelEditingItem
                                                                }
                                                                title="Cancel edit"
                                                                aria-label="Cancel subtask edit"
                                                                className="rounded-md border border-white/15 p-0.5 text-zinc-400 hover:text-white transition shrink-0"
                                                              >
                                                                <X className="w-3 h-3" />
                                                              </button>
                                                            </form>
                                                          ) : (
                                                            <>
                                                              <span
                                                                className={`text-xs truncate ${
                                                                  sub.completed
                                                                    ? 'line-through text-zinc-500'
                                                                    : 'text-zinc-300'
                                                                }`}
                                                              >
                                                                {sub.title}
                                                              </span>
                                                              {sub.scheduled_date && (
                                                                <button
                                                                  type="button"
                                                                  onClick={() =>
                                                                    openScheduleEditor(
                                                                      'subtask',
                                                                      sub
                                                                    )
                                                                  }
                                                                  title="Edit subtask schedule"
                                                                  className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.05] hover:border-white/35 px-2 py-0.5 text-[10px] font-mono text-zinc-300 shrink-0 transition"
                                                                >
                                                                  <Calendar className="w-2.5 h-2.5 text-zinc-400" />
                                                                  <span>
                                                                    {formatShortDateLabel(
                                                                      sub.scheduled_date
                                                                    )}
                                                                    {sub.scheduled_time
                                                                      ? ` · ${sub.scheduled_time}`
                                                                      : ''}
                                                                  </span>
                                                                </button>
                                                              )}
                                                            </>
                                                          )}
                                                        </div>

                                                        <div className="flex items-center gap-1.5 shrink-0">
                                                          {sub.time_spent_seconds >
                                                            0 && (
                                                            <span className="text-[10px] font-mono text-zinc-500">
                                                              {formatLoggedDuration(
                                                                sub.time_spent_seconds
                                                              )}
                                                            </span>
                                                          )}
                                                          {!isEditingSubtask && (
                                                            <button
                                                              type="button"
                                                              onClick={() =>
                                                                startEditingSubtask(
                                                                  sub
                                                                )
                                                              }
                                                              title="Rename subtask"
                                                              aria-label={`Rename ${sub.title}`}
                                                              className="opacity-0 group-hover/sub:opacity-100 rounded-lg p-1 text-zinc-500 hover:bg-white/10 hover:text-white transition"
                                                            >
                                                              <Pencil className="w-3 h-3" />
                                                            </button>
                                                          )}
                                                          <button
                                                            type="button"
                                                            onClick={() =>
                                                              openScheduleEditor(
                                                                'subtask',
                                                                sub
                                                              )
                                                            }
                                                            title={
                                                              sub.scheduled_date
                                                                ? 'Edit subtask schedule'
                                                                : 'Schedule subtask'
                                                            }
                                                            aria-label={`Schedule ${sub.title}`}
                                                            className={`rounded-lg p-1 transition ${
                                                              (schedulingTarget?.kind ===
                                                                'subtask' &&
                                                                schedulingTarget.id ===
                                                                  sub.id) ||
                                                              sub.scheduled_date
                                                                ? 'bg-white/15 text-white hover:bg-white/25'
                                                                : 'opacity-70 group-hover/sub:opacity-100 text-zinc-500 hover:bg-white/10 hover:text-white'
                                                            }`}
                                                          >
                                                            <Calendar className="w-3 h-3" />
                                                          </button>
                                                          <button
                                                            type="button"
                                                            onClick={() =>
                                                              onStartWork({
                                                                boardId:
                                                                  activeBoard.id,
                                                                projectId:
                                                                  project.id,
                                                                taskId: task.id,
                                                                subtaskId:
                                                                  sub.id,
                                                              })
                                                            }
                                                            title="Work on this subtask"
                                                            aria-label={`Work on ${sub.title}`}
                                                            className="opacity-70 group-hover/sub:opacity-100 inline-flex h-6 w-6 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] hover:bg-white hover:text-[#0A0A0C] text-zinc-200 transition"
                                                          >
                                                            <Play className="w-2.5 h-2.5 fill-current" />
                                                          </button>
                                                          <button
                                                            type="button"
                                                            onClick={() =>
                                                              handleDeleteSubtask(
                                                                sub.id
                                                              )
                                                            }
                                                            title="Delete subtask"
                                                            className="opacity-0 group-hover/sub:opacity-100 rounded-lg p-0.5 text-zinc-500 hover:text-rose-300 transition"
                                                          >
                                                            <X className="w-3 h-3" />
                                                          </button>
                                                        </div>
                                                      </div>

                                                      {schedulingTarget?.kind ===
                                                        'subtask' &&
                                                        schedulingTarget.id ===
                                                          sub.id &&
                                                        renderInlineScheduleForm(
                                                          {
                                                            kind: 'subtask',
                                                            id: sub.id,
                                                          },
                                                          Boolean(
                                                            sub.scheduled_date
                                                          )
                                                        )}
                                                    </div>
                                                  </motion.div>
                                                );
                                              })}

                                              {/* Add Subtask Input */}
                                              <form
                                                onSubmit={(e) =>
                                                  handleCreateSubtask(
                                                    e,
                                                    task.id
                                                  )
                                                }
                                                className="flex items-center gap-1.5 pt-1"
                                              >
                                                <input
                                                  type="text"
                                                  value={
                                                    subtaskDrafts[task.id] || ''
                                                  }
                                                  onChange={(e) =>
                                                    setSubtaskDrafts(
                                                      (prev) => ({
                                                        ...prev,
                                                        [task.id]:
                                                          e.target.value,
                                                      })
                                                    )
                                                  }
                                                  placeholder="+ Add optional subtask..."
                                                  className="flex-1 rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1.5 text-xs text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
                                                />
                                                <button
                                                  type="submit"
                                                  disabled={
                                                    busy ||
                                                    !(
                                                      subtaskDrafts[task.id] ||
                                                      ''
                                                    ).trim()
                                                  }
                                                  className="rounded-lg border border-white/15 bg-white/[0.06] hover:bg-white hover:text-[#0A0A0C] disabled:opacity-30 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition"
                                                >
                                                  Add
                                                </button>
                                              </form>
                                            </div>
                                          </LayoutGroup>
                                        )}
                                      </div>
                                    </div>
                                  </motion.div>
                                );
                              })}
                            </div>
                          </LayoutGroup>
                        </div>

                        {/* Add Task to Project */}
                        <form
                          onSubmit={(e) => handleCreateTask(e, project.id)}
                          className={`mt-4 pt-3 border-t border-white/[0.08] flex items-center gap-2 transition-opacity ${
                            isDraggingProject ? 'opacity-55' : ''
                          }`}
                        >
                          <input
                            type="text"
                            value={taskDrafts[project.id] || ''}
                            onChange={(e) =>
                              setTaskDrafts((prev) => ({
                                ...prev,
                                [project.id]: e.target.value,
                              }))
                            }
                            placeholder="+ New task in this project..."
                            className="flex-1 rounded-xl border border-white/15 bg-white/[0.07] px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:border-white/35 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={
                              busy || !(taskDrafts[project.id] || '').trim()
                            }
                            className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 disabled:opacity-30 px-4 py-2 text-xs font-semibold transition"
                          >
                            Add Task
                          </button>
                        </form>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            </LayoutGroup>
          )}
        </section>
      )}
    </div>
  );
}
