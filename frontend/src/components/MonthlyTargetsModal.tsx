'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Layers,
  Pencil,
  Play,
  Plus,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import type {
  FocusSelection,
  MonthlyTarget,
  Project,
  Task,
  TaskBoard,
} from '@/types/kanso';

interface MonthlyTargetsModalProps {
  open: boolean;
  monthKey: string;
  boards: TaskBoard[];
  targets: MonthlyTarget[];
  initialFocusBoardId?: number | null;
  onClose: () => void;
  onChangeMonth: (nextMonthKey: string) => void;
  onTargetsChanged: () => Promise<void>;
  onRefreshHierarchy: () => Promise<void>;
  onStartWork: (selection: FocusSelection) => void;
  onGoToTaskManagement: () => void;
}

function formatMonthHeading(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
}

function stepMonthKey(monthKey: string, delta: -1 | 1): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function isProjectCompleted(project: Project): boolean {
  return (
    project.tasks.length > 0 && project.tasks.every((task) => task.completed)
  );
}

export function computeTargetProgress(
  target: MonthlyTarget,
  board: TaskBoard | undefined
): { done: number; total: number } {
  if (!board || target.items.length === 0) {
    return { done: 0, total: 0 };
  }

  const projectById = new Map<number, Project>();
  const taskById = new Map<number, Task>();
  for (const project of board.projects) {
    projectById.set(project.id, project);
    for (const task of project.tasks) {
      taskById.set(task.id, task);
    }
  }

  let done = 0;
  let total = 0;
  for (const item of target.items) {
    if (item.kind === 'project' && item.project_id !== null) {
      const proj = projectById.get(item.project_id);
      if (proj) {
        total += 1;
        if (isProjectCompleted(proj)) done += 1;
      }
    } else if (item.kind === 'task' && item.task_id !== null) {
      const task = taskById.get(item.task_id);
      if (task) {
        total += 1;
        if (task.completed) done += 1;
      }
    }
  }
  return { done, total };
}

export function MonthlyTargetsModal({
  open,
  monthKey,
  boards,
  targets,
  initialFocusBoardId,
  onClose,
  onChangeMonth,
  onTargetsChanged,
  onRefreshHierarchy,
  onStartWork,
  onGoToTaskManagement,
}: MonthlyTargetsModalProps) {
  const [editingBoardId, setEditingBoardId] = useState<number | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [selectedProjectIds, setSelectedProjectIds] = useState<number[]>([]);
  const [selectedTaskIds, setSelectedTaskIds] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targetsByBoardId = useMemo(() => {
    const map = new Map<number, MonthlyTarget>();
    for (const target of targets) {
      map.set(target.board_id, target);
    }
    return map;
  }, [targets]);

  const overallStats = useMemo(() => {
    let done = 0;
    let total = 0;
    for (const board of boards) {
      const target = targetsByBoardId.get(board.id);
      if (!target) continue;
      const stats = computeTargetProgress(target, board);
      done += stats.done;
      total += stats.total;
    }
    return { done, total };
  }, [boards, targetsByBoardId]);

  useEffect(() => {
    if (!open) {
      setEditingBoardId(null);
      setError(null);
      return;
    }
    if (initialFocusBoardId) {
      const existing = targetsByBoardId.get(initialFocusBoardId);
      if (!existing) {
        setEditingBoardId(initialFocusBoardId);
        setTitleDraft('');
        setSelectedProjectIds([]);
        setSelectedTaskIds([]);
      } else {
        setEditingBoardId(null);
      }
    } else {
      setEditingBoardId(null);
    }
    setError(null);
  }, [open, initialFocusBoardId, monthKey, targetsByBoardId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  function openEditorForBoard(board: TaskBoard) {
    const existing = targetsByBoardId.get(board.id);
    setError(null);
    setEditingBoardId(board.id);
    setTitleDraft(existing?.title || '');
    setSelectedProjectIds(
      existing
        ? existing.items
            .filter((i) => i.kind === 'project' && i.project_id !== null)
            .map((i) => i.project_id as number)
        : []
    );
    setSelectedTaskIds(
      existing
        ? existing.items
            .filter((i) => i.kind === 'task' && i.task_id !== null)
            .map((i) => i.task_id as number)
        : []
    );
  }

  function toggleProjectId(projectId: number) {
    setSelectedProjectIds((prev) =>
      prev.includes(projectId)
        ? prev.filter((id) => id !== projectId)
        : [...prev, projectId]
    );
  }

  function toggleTaskId(taskId: number) {
    setSelectedTaskIds((prev) =>
      prev.includes(taskId)
        ? prev.filter((id) => id !== taskId)
        : [...prev, taskId]
    );
  }

  async function handleSaveBoardTarget(
    e: React.FormEvent,
    boardId: number
  ) {
    e.preventDefault();
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setError('Please enter a main target title.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.upsertMonthlyTarget({
        month_key: monthKey,
        board_id: boardId,
        title: trimmed,
        project_ids: selectedProjectIds,
        task_ids: selectedTaskIds,
      });
      await onTargetsChanged();
      setEditingBoardId(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to save monthly target'
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteTarget(targetId: number) {
    setBusy(true);
    setError(null);
    try {
      await api.deleteMonthlyTarget(targetId);
      await onTargetsChanged();
      if (editingBoardId !== null) {
        setEditingBoardId(null);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to delete monthly target'
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleTargetDone(target: MonthlyTarget) {
    setBusy(true);
    setError(null);
    try {
      await api.updateMonthlyTarget(target.id, {
        completed: !target.completed,
      });
      await onTargetsChanged();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to update monthly target'
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleTaskCompletion(task: Task) {
    setBusy(true);
    setError(null);
    try {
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
      await onRefreshHierarchy();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update task');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[86vh] flex flex-col rounded-3xl border border-white/15 bg-[#121216] shadow-[0_24px_90px_rgba(0,0,0,0.9)] overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 pt-6 pb-4 border-b border-white/10 shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-zinc-500 mb-1.5">
                MONTHLY_TARGETS // MILESTONE SYSTEM
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Target className="w-4 h-4 text-zinc-200" />
                  <h2 className="text-xl font-bold tracking-[-0.02em] text-white">
                    {formatMonthHeading(monthKey)}
                  </h2>
                </div>

                <div className="inline-flex items-center rounded-full border border-white/15 bg-[#0A0A0C] p-0.5">
                  <button
                    type="button"
                    onClick={() => onChangeMonth(stepMonthKey(monthKey, -1))}
                    aria-label="Previous month"
                    className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeMonth(stepMonthKey(monthKey, 1))}
                    aria-label="Next month"
                    className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <span className="rounded-full border border-white/15 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-mono text-zinc-300">
                  {overallStats.done} / {overallStats.total} milestones
                </span>
              </div>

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

            <button
              type="button"
              onClick={onClose}
              aria-label="Close monthly targets"
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-4">
          {error && (
            <div className="flex items-center justify-between rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-rose-300 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {boards.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-8 text-center">
              <p className="text-sm text-zinc-300 mb-2">No Task Boards yet</p>
              <p className="text-xs text-zinc-500 mb-5">
                Create up to 5 Task Boards in Task Management to set monthly
                milestone targets for each area of your system.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onGoToTaskManagement();
                }}
                className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 px-5 py-2 text-xs font-semibold transition"
              >
                Go to Task Management
              </button>
            </div>
          ) : (
            boards.map((board) => {
              const target = targetsByBoardId.get(board.id) || null;
              const isEditing = editingBoardId === board.id;

              if (isEditing) {
                return (
                  <form
                    key={board.id}
                    onSubmit={(e) => handleSaveBoardTarget(e, board.id)}
                    style={{ borderColor: `${board.color}50` }}
                    className="rounded-2xl border bg-[#0A0A0C] p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{
                            backgroundColor: board.color,
                            boxShadow: `0 0 8px ${board.color}70`,
                          }}
                        />
                        <span className="text-xs font-mono uppercase tracking-[0.16em] text-zinc-300 truncate">
                          {board.name}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-zinc-500">
                        {selectedProjectIds.length} projects,{' '}
                        {selectedTaskIds.length} tasks linked
                      </span>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                        Main Target for {formatMonthHeading(monthKey)}
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={200}
                        autoFocus
                        value={titleDraft}
                        onChange={(e) => setTitleDraft(e.target.value)}
                        placeholder={`e.g. Ship ${board.name} v1 milestone`}
                        className="w-full rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-white/40 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-zinc-400 mb-2">
                        Link Projects &amp; Tasks Under This Target
                      </label>

                      {board.projects.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-white/10 p-4 text-xs text-zinc-500">
                          No projects in this board yet. You can still save a
                          main target now and link milestones later.
                        </div>
                      ) : (
                        <div className="max-h-60 overflow-y-auto rounded-xl border border-white/10 bg-white/[0.02] p-3 space-y-3">
                          {board.projects.map((project) => {
                            const projSelected = selectedProjectIds.includes(
                              project.id
                            );
                            const projDone = isProjectCompleted(project);

                            return (
                              <div key={project.id} className="space-y-1.5">
                                <button
                                  type="button"
                                  onClick={() => toggleProjectId(project.id)}
                                  className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                                    projSelected
                                      ? 'border-white/35 bg-white/[0.09] text-white'
                                      : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:border-white/25'
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span
                                      className={`flex h-4 w-4 items-center justify-center rounded border shrink-0 transition ${
                                        projSelected
                                          ? 'border-white bg-white text-[#0A0A0C]'
                                          : 'border-white/25 bg-transparent'
                                      }`}
                                    >
                                      {projSelected && (
                                        <Check className="w-3 h-3 stroke-[2.5]" />
                                      )}
                                    </span>
                                    <Layers className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                    <span className="text-xs font-semibold truncate">
                                      {project.name}
                                    </span>
                                    <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-mono text-zinc-400 shrink-0">
                                      Project
                                    </span>
                                  </div>

                                  <span
                                    className={`text-[11px] font-mono shrink-0 ${
                                      projDone
                                        ? 'text-emerald-400'
                                        : 'text-zinc-500'
                                    }`}
                                  >
                                    {
                                      project.tasks.filter((t) => t.completed)
                                        .length
                                    }
                                    /{project.tasks.length} tasks
                                  </span>
                                </button>

                                {project.tasks.length > 0 && (
                                  <div className="pl-5 space-y-1">
                                    {project.tasks.map((task) => {
                                      const taskSelected =
                                        selectedTaskIds.includes(task.id);
                                      return (
                                        <button
                                          key={task.id}
                                          type="button"
                                          onClick={() => toggleTaskId(task.id)}
                                          className={`w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left transition ${
                                            taskSelected
                                              ? 'border-white/30 bg-white/[0.08] text-white'
                                              : 'border-white/[0.06] bg-transparent text-zinc-400 hover:border-white/20 hover:text-zinc-200'
                                          }`}
                                        >
                                          <div className="flex items-center gap-2 min-w-0">
                                            <span
                                              className={`flex h-3.5 w-3.5 items-center justify-center rounded border shrink-0 transition ${
                                                taskSelected
                                                  ? 'border-white bg-white text-[#0A0A0C]'
                                                  : 'border-white/25 bg-transparent'
                                              }`}
                                            >
                                              {taskSelected && (
                                                <Check className="w-2.5 h-2.5 stroke-[2.5]" />
                                              )}
                                            </span>
                                            <span
                                              className={`text-xs truncate ${
                                                task.completed
                                                  ? 'line-through text-zinc-500'
                                                  : ''
                                              }`}
                                            >
                                              {task.title}
                                            </span>
                                          </div>
                                          {task.completed && (
                                            <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-mono text-emerald-300 shrink-0">
                                              Done
                                            </span>
                                          )}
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
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setEditingBoardId(null)}
                        className="rounded-full border border-white/15 px-4 py-1.5 text-xs text-zinc-300 hover:border-white/35 hover:text-white transition"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={busy}
                        className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 disabled:opacity-50 px-5 py-1.5 text-xs font-semibold transition"
                      >
                        {busy ? 'Saving...' : 'Save Target'}
                      </button>
                    </div>
                  </form>
                );
              }

              if (!target) {
                return (
                  <div
                    key={board.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.025] px-4 py-3.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: board.color,
                          boxShadow: `0 0 6px ${board.color}60`,
                        }}
                      />
                      <span className="text-sm font-semibold text-zinc-200 truncate">
                        {board.name}
                      </span>
                      <span className="text-xs text-zinc-500 hidden sm:inline">
                        — No target set
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => openEditorForBoard(board)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] hover:bg-white hover:text-[#0A0A0C] px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Set Target</span>
                    </button>
                  </div>
                );
              }

              // View mode for existing target
              const { done, total } = computeTargetProgress(target, board);
              const pct = target.completed
                ? 100
                : total > 0
                  ? Math.round((done / total) * 100)
                  : 0;

              const projectById = new Map<number, Project>();
              const taskById = new Map<
                number,
                { task: Task; project: Project }
              >();
              for (const proj of board.projects) {
                projectById.set(proj.id, proj);
                for (const task of proj.tasks) {
                  taskById.set(task.id, { task, project: proj });
                }
              }

              return (
                <div
                  key={board.id}
                  style={{ borderColor: `${board.color}35` }}
                  className="rounded-2xl border bg-white/[0.03] p-4 sm:p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{
                            backgroundColor: board.color,
                            boxShadow: `0 0 7px ${board.color}65`,
                          }}
                        />
                        <span className="text-[11px] font-mono uppercase tracking-[0.16em] text-zinc-400 truncate">
                          {board.name}
                        </span>
                        {total > 0 && (
                          <span className="rounded-full border border-white/15 bg-white/[0.04] px-2 py-0.5 text-[10px] font-mono text-zinc-300">
                            {done}/{total}
                          </span>
                        )}
                        {target.completed && (
                          <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-mono text-emerald-300">
                            Done
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleToggleTargetDone(target)}
                          aria-label={
                            target.completed
                              ? `Mark ${target.title} incomplete`
                              : `Mark ${target.title} done`
                          }
                          className={`flex h-5 w-5 items-center justify-center rounded-md border shrink-0 transition ${
                            target.completed
                              ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                              : 'border-white/25 hover:border-white/50 text-transparent'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        </button>
                        <h3
                          className={`text-base font-bold leading-snug ${
                            target.completed
                              ? 'line-through text-zinc-400'
                              : 'text-white'
                          }`}
                        >
                          {target.title}
                        </h3>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditorForBoard(board)}
                        title="Edit target"
                        aria-label={`Edit ${board.name} target`}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeleteTarget(target.id)}
                        title="Delete target"
                        aria-label={`Delete ${board.name} target`}
                        className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Thin progress bar */}
                  {(total > 0 || target.completed) && (
                    <div className="h-[2px] w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: target.completed
                            ? '#34D399'
                            : board.color,
                        }}
                      />
                    </div>
                  )}

                  {/* Linked projects & tasks */}
                  {target.items.length === 0 ? (
                    <p className="text-xs text-zinc-500">
                      No projects or tasks linked yet — click edit to attach
                      milestones.
                    </p>
                  ) : (
                    <div className="space-y-1.5 pt-1">
                      {target.items.map((item) => {
                        if (
                          item.kind === 'project' &&
                          item.project_id !== null
                        ) {
                          const proj = projectById.get(item.project_id);
                          if (!proj) return null;
                          const completedTasks = proj.tasks.filter(
                            (t) => t.completed
                          ).length;
                          const totalTasks = proj.tasks.length;
                          const projDone = isProjectCompleted(proj);

                          return (
                            <div
                              key={item.id}
                              className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0A0A0C]/70 px-3 py-2"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Layers className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                <span
                                  className={`text-xs font-medium truncate ${
                                    projDone
                                      ? 'line-through text-zinc-500'
                                      : 'text-zinc-200'
                                  }`}
                                >
                                  {proj.name}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[11px] font-mono text-zinc-400">
                                  {completedTasks}/{totalTasks}
                                </span>
                                {projDone && (
                                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400">
                                    <Check className="w-2.5 h-2.5 stroke-[2.5]" />
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        }

                        if (item.kind === 'task' && item.task_id !== null) {
                          const match = taskById.get(item.task_id);
                          if (!match) return null;
                          const { task, project } = match;

                          return (
                            <div
                              key={item.id}
                              className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0A0A0C]/70 px-3 py-2"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    handleToggleTaskCompletion(task)
                                  }
                                  aria-label={
                                    task.completed
                                      ? `Mark ${task.title} incomplete`
                                      : `Mark ${task.title} complete`
                                  }
                                  className={`flex h-4 w-4 items-center justify-center rounded border shrink-0 transition ${
                                    task.completed
                                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                                      : 'border-white/25 hover:border-white/50 text-transparent'
                                  }`}
                                >
                                  <Check className="w-2.5 h-2.5 stroke-[2.5]" />
                                </button>
                                <div className="min-w-0">
                                  <p
                                    className={`text-xs font-medium truncate ${
                                      task.completed
                                        ? 'line-through text-zinc-500'
                                        : 'text-zinc-200'
                                    }`}
                                  >
                                    {task.title}
                                  </p>
                                  <p className="text-[10px] text-zinc-500 truncate">
                                    {project.name}
                                  </p>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  onStartWork({
                                    boardId: board.id,
                                    projectId: project.id,
                                    taskId: task.id,
                                    subtaskId: null,
                                  });
                                  onClose();
                                }}
                                title="Start working on this task"
                                aria-label={`Start working on ${task.title}`}
                                className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white transition shrink-0"
                              >
                                <Play className="w-3 h-3" />
                              </button>
                            </div>
                          );
                        }

                        return null;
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
}
