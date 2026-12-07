export interface User {
  id: number;
  email: string;
  name?: string | null;
  username: string;
  created_at?: string;
}

export interface Subtask {
  id: number;
  task_id: number;
  title: string;
  completed: boolean;
  time_spent_seconds: number;
  scheduled_date?: string | null;
  scheduled_time?: string | null;
  scheduled_duration_minutes?: number | null;
  position: number;
  created_at?: string;
}

export interface Task {
  id: number;
  project_id: number;
  title: string;
  completed: boolean;
  time_spent_seconds: number;
  scheduled_date?: string | null;
  scheduled_time?: string | null;
  scheduled_duration_minutes?: number | null;
  position: number;
  created_at?: string;
  subtasks: Subtask[];
}

export interface FocusSession {
  id: number;
  user_id: number;
  board_id: number | null;
  project_id: number | null;
  task_id: number | null;
  subtask_id: number | null;
  task_title: string;
  subtask_title?: string | null;
  project_name: string;
  board_name: string;
  board_color: string;
  mode: TimerMode;
  duration_seconds: number;
  started_at: string;
  ended_at: string;
  session_date: string;
}

export type CardSize = 'sm' | 'md' | 'lg';

export interface Project {
  id: number;
  board_id: number;
  name: string;
  description: string;
  highlighted?: boolean;
  card_size?: CardSize;
  position: number;
  created_at?: string;
  tasks: Task[];
}

export interface TaskBoard {
  id: number;
  name: string;
  color: string;
  highlighted?: boolean;
  card_size?: CardSize;
  card_scale?: number;
  spotlight_scale?: number;
  home_x?: number | null;
  home_y?: number | null;
  spotlight_x?: number | null;
  spotlight_y?: number | null;
  position: number;
  created_at?: string;
  projects: Project[];
}

export interface FocusSelection {
  boardId: number | null;
  projectId: number | null;
  taskId: number | null;
  subtaskId: number | null;
}

export interface MonthlyTargetItem {
  id: number;
  target_id: number;
  kind: 'project' | 'task';
  project_id: number | null;
  task_id: number | null;
  position: number;
}

export interface MonthlyTarget {
  id: number;
  user_id: number;
  board_id: number;
  month_key: string; // YYYY-MM
  title: string;
  completed: boolean;
  created_at?: string;
  updated_at?: string;
  items: MonthlyTargetItem[];
}

export interface Timeblock {
  id: number;
  user_id: number;
  label: string;
  color: string;
  scope: 'day' | 'month';
  start_date: string; // YYYY-MM-DD
  end_date: string; // YYYY-MM-DD
  start_time?: string | null; // HH:MM (24h) or null for all-day
  end_time?: string | null; // HH:MM (24h) or null for all-day
  created_at?: string;
  updated_at?: string;
}

export type TimerMode = 'pomodoro' | 'normal';
export type PomodoroPreset = '25:5' | '50:10' | 'custom';
export type PomodoroPhase = 'work' | 'break';

/**
 * Page indices match horizontal spatial layout:
 * 0: Task Management (Left) <- 1: Home (Center) -> 2: Calendar (Right)
 */
export type PageIndex = 0 | 1 | 2;

export const BOARD_COLOR_PALETTE = [
  { label: 'Pure White', hex: '#FFFFFF' },
  { label: 'Sky', hex: '#38BDF8' },
  { label: 'Violet', hex: '#A78BFA' },
  { label: 'Emerald', hex: '#34D399' },
  { label: 'Amber', hex: '#FBBF24' },
  { label: 'Rose', hex: '#FB7185' },
  { label: 'Orange', hex: '#FB923C' },
] as const;

export const MAX_TASK_BOARDS = 5;
