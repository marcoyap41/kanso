'use client';

import React from 'react';
import { Check, CornerDownRight, Layers } from 'lucide-react';
import { formatDateKeyDDMMYYYY } from './KansoDateTimeInputs';
import type { Project, Subtask, Task, TaskBoard } from '@/types/kanso';

interface HierarchyPickerProps {
  boards: TaskBoard[];
  mode: 'project' | 'task' | 'task-or-subtask';
  selectedProjectId?: number | null;
  selectedTaskId?: number | null;
  selectedSubtaskId?: number | null;
  onSelectProject?: (projectId: number) => void;
  onSelectTask?: (task: Task, project: Project, board: TaskBoard) => void;
  onSelectSubtask?: (
    subtask: Subtask,
    task: Task,
    project: Project,
    board: TaskBoard
  ) => void;
}

export function HierarchyPicker({
  boards,
  mode,
  selectedProjectId = null,
  selectedTaskId = null,
  selectedSubtaskId = null,
  onSelectProject,
  onSelectTask,
  onSelectSubtask,
}: HierarchyPickerProps) {
  const visibleBoards = boards.filter((board) => {
    if (mode === 'project') return board.projects.length > 0;
    return board.projects.some((proj) => proj.tasks.length > 0);
  });

  if (visibleBoards.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-white/10 bg-[#0A0A0C]/60 p-4 text-center text-xs text-zinc-500">
        {mode === 'project'
          ? 'No projects available in any Task Board yet.'
          : 'No tasks available in any Task Board yet.'}
      </div>
    );
  }

  return (
    <div className="max-h-64 overflow-y-auto space-y-2.5 pr-1">
      {visibleBoards.map((board) => {
        const visibleProjects =
          mode === 'project'
            ? board.projects
            : board.projects.filter((proj) => proj.tasks.length > 0);

        return (
          <div
            key={board.id}
            style={{ borderColor: `${board.color}38` }}
            className="rounded-2xl border bg-[#0A0A0C]/90 p-3 space-y-2.5"
          >
            {/* Board Box Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{
                    backgroundColor: board.color,
                    boxShadow: `0 0 7px ${board.color}65`,
                  }}
                />
                <span className="text-[11px] font-mono uppercase tracking-[0.16em] text-zinc-300 truncate">
                  {board.name}
                </span>
              </div>
              <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                {visibleProjects.length}{' '}
                {visibleProjects.length === 1 ? 'project' : 'projects'}
              </span>
            </div>

            {/* Projects inside this Board */}
            <div className="space-y-2">
              {visibleProjects.map((project) => {
                if (mode === 'project') {
                  const isSelected = selectedProjectId === project.id;
                  return (
                    <button
                      key={project.id}
                      type="button"
                      onClick={() => onSelectProject?.(project.id)}
                      className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                        isSelected
                          ? 'border-white/40 bg-white/[0.1] text-white'
                          : 'border-white/10 bg-white/[0.025] text-zinc-300 hover:border-white/25 hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`flex h-4 w-4 items-center justify-center rounded border shrink-0 transition ${
                            isSelected
                              ? 'border-white bg-white text-[#0A0A0C]'
                              : 'border-white/25 bg-transparent'
                          }`}
                        >
                          {isSelected && (
                            <Check className="w-3 h-3 stroke-[2.5]" />
                          )}
                        </span>
                        <Layers className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                        <span className="text-xs font-semibold truncate">
                          {project.name}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                        {project.tasks.length} tasks
                      </span>
                    </button>
                  );
                }

                return (
                  <div key={project.id} className="space-y-1">
                    {/* Project Section Header */}
                    <div className="flex items-center justify-between gap-2 px-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Layers className="w-3 h-3 text-zinc-500 shrink-0" />
                        <span className="text-[11px] font-semibold text-zinc-400 truncate">
                          {project.name}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-zinc-600 shrink-0">
                        {project.tasks.filter((t) => t.completed).length}/
                        {project.tasks.length}
                      </span>
                    </div>

                    {/* Tasks under Project */}
                    <div className="space-y-1">
                      {project.tasks.map((task) => {
                        const isTaskSelected =
                          selectedTaskId === task.id && !selectedSubtaskId;

                        return (
                          <div key={task.id} className="space-y-1">
                            <button
                              type="button"
                              onClick={() => onSelectTask?.(task, project, board)}
                              className={`w-full flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left transition ${
                                isTaskSelected
                                  ? 'border-white/40 bg-white/[0.1] text-white'
                                  : 'border-white/[0.08] bg-white/[0.02] text-zinc-300 hover:border-white/25 hover:bg-white/[0.05]'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`flex h-3.5 w-3.5 items-center justify-center rounded border shrink-0 transition ${
                                    isTaskSelected
                                      ? 'border-white bg-white text-[#0A0A0C]'
                                      : 'border-white/25 bg-transparent'
                                  }`}
                                >
                                  {isTaskSelected && (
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

                              <div className="flex items-center gap-1.5 shrink-0">
                                {task.scheduled_date && (
                                  <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-mono text-zinc-400">
                                    {formatDateKeyDDMMYYYY(task.scheduled_date)}
                                  </span>
                                )}
                                {task.completed && (
                                  <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-mono text-emerald-300">
                                    Done
                                  </span>
                                )}
                              </div>
                            </button>

                            {/* Indented Subtasks in task-or-subtask mode */}
                            {mode === 'task-or-subtask' &&
                              task.subtasks.length > 0 && (
                                <div className="pl-4 space-y-1">
                                  {task.subtasks.map((sub) => {
                                    const isSubSelected =
                                      selectedSubtaskId === sub.id;
                                    return (
                                      <button
                                        key={sub.id}
                                        type="button"
                                        onClick={() =>
                                          onSelectSubtask?.(
                                            sub,
                                            task,
                                            project,
                                            board
                                          )
                                        }
                                        className={`w-full flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1 text-left transition ${
                                          isSubSelected
                                            ? 'border-white/40 bg-white/[0.1] text-white'
                                            : 'border-white/[0.06] bg-transparent text-zinc-400 hover:border-white/20 hover:text-zinc-200'
                                        }`}
                                      >
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          <CornerDownRight className="w-3 h-3 text-zinc-500 shrink-0" />
                                          <span
                                            className={`flex h-3 w-3 items-center justify-center rounded border shrink-0 transition ${
                                              isSubSelected
                                                ? 'border-white bg-white text-[#0A0A0C]'
                                                : 'border-white/25 bg-transparent'
                                            }`}
                                          >
                                            {isSubSelected && (
                                              <Check className="w-2 h-2 stroke-[2.5]" />
                                            )}
                                          </span>
                                          <span
                                            className={`text-[11px] truncate ${
                                              sub.completed
                                                ? 'line-through text-zinc-500'
                                                : ''
                                            }`}
                                          >
                                            {sub.title}
                                          </span>
                                        </div>

                                        <div className="flex items-center gap-1.5 shrink-0">
                                          {sub.scheduled_date && (
                                            <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[9px] font-mono text-zinc-400">
                                              {formatDateKeyDDMMYYYY(
                                                sub.scheduled_date
                                              )}
                                            </span>
                                          )}
                                          {sub.completed && (
                                            <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-mono text-emerald-300">
                                              Done
                                            </span>
                                          )}
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
