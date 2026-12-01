'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
} from 'lucide-react';
import { parseLocalDateKey, toLocalDateKey } from '@/lib/time';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const HOURS_24 = Array.from({ length: 24 }, (_, i) =>
  String(i).padStart(2, '0')
);
const MINUTES_STEP_5 = Array.from({ length: 12 }, (_, i) =>
  String(i * 5).padStart(2, '0')
);

/**
 * Format YYYY-MM-DD into DD/MM/YYYY for display.
 */
export function formatDateKeyDDMMYYYY(dateKey: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return '';
  const [y, m, d] = dateKey.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * Parse DD/MM/YYYY into YYYY-MM-DD if it represents a real calendar date.
 */
function parseDDMMYYYYToDateKey(raw: string): string | null {
  const match = raw.trim().match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(year, month - 1, day);
  if (
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day
  ) {
    return null;
  }
  return toLocalDateKey(dt);
}

/**
 * Normalize typed 24-hour time ("9:30", "0930", "14:05") into strict "HH:MM".
 */
function normalize24HourTime(raw: string): string | null {
  const cleaned = raw.trim();
  if (!cleaned) return '';

  let hhStr = '';
  let mmStr = '';

  const colonMatch = cleaned.match(/^(\d{1,2}):(\d{1,2})$/);
  if (colonMatch) {
    hhStr = colonMatch[1];
    mmStr = colonMatch[2];
  } else {
    const digitsMatch = cleaned.match(/^(\d{2})(\d{2})$/);
    if (digitsMatch) {
      hhStr = digitsMatch[1];
      mmStr = digitsMatch[2];
    } else {
      return null;
    }
  }

  const hh = Number(hhStr);
  const mm = Number(mmStr);
  if (
    !Number.isInteger(hh) ||
    !Number.isInteger(mm) ||
    hh < 0 ||
    hh > 23 ||
    mm < 0 ||
    mm > 59
  ) {
    return null;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

interface KansoDateInputProps {
  value: string; // YYYY-MM-DD or ""
  onChange: (nextDateKey: string) => void;
  required?: boolean;
  compact?: boolean;
  placeholder?: string;
}

export function KansoDateInput({
  value,
  onChange,
  required = false,
  compact = false,
  placeholder = 'DD/MM/YYYY',
}: KansoDateInputProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(() => formatDateKeyDDMMYYYY(value));
  const [viewCursor, setViewCursor] = useState<Date>(() =>
    value ? parseLocalDateKey(value) : new Date()
  );
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setText(formatDateKeyDDMMYYYY(value));
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      setViewCursor(parseLocalDateKey(value));
    }
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const todayKey = toLocalDateKey(new Date());

  const calendarCells = useMemo(() => {
    const year = viewCursor.getFullYear();
    const month = viewCursor.getMonth();
    const first = new Date(year, month, 1);
    const jsDay = first.getDay();
    const offset = jsDay === 0 ? 6 : jsDay - 1; // Monday = 0
    const start = new Date(year, month, 1 - offset);

    const cells: Array<{ dateKey: string; day: number; inMonth: boolean }> = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(
        start.getFullYear(),
        start.getMonth(),
        start.getDate() + i
      );
      cells.push({
        dateKey: toLocalDateKey(d),
        day: d.getDate(),
        inMonth: d.getMonth() === month,
      });
    }
    const lastRow = cells.slice(35);
    if (lastRow.every((c) => !c.inMonth)) {
      return cells.slice(0, 35);
    }
    return cells;
  }, [viewCursor]);

  function handleTextChange(raw: string) {
    setText(raw);
    const parsed = parseDDMMYYYYToDateKey(raw);
    if (parsed) {
      onChange(parsed);
      setViewCursor(parseLocalDateKey(parsed));
    }
  }

  function handleBlur() {
    const parsed = parseDDMMYYYYToDateKey(text);
    if (parsed) {
      onChange(parsed);
      setText(formatDateKeyDDMMYYYY(parsed));
    } else if (!text.trim() && !required) {
      onChange('');
      setText('');
    } else {
      setText(formatDateKeyDDMMYYYY(value));
    }
  }

  const monthHeading = viewCursor.toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <input
          type="text"
          inputMode="numeric"
          required={required}
          maxLength={10}
          value={text}
          onChange={(e) => handleTextChange(e.target.value)}
          onBlur={handleBlur}
          placeholder={placeholder}
          className={`w-full rounded-xl border border-white/15 bg-white/[0.07] font-mono text-white placeholder:text-zinc-600 focus:border-white/40 focus:outline-none pr-8 ${
            compact
              ? 'rounded-lg px-2.5 py-1.5 text-xs'
              : 'px-3 py-2 text-sm'
          }`}
        />
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-label="Open date picker"
          className="absolute right-1.5 rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition"
        >
          <CalendarIcon className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
        </button>
      </div>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 z-50 w-64 rounded-2xl border border-white/15 bg-[#121216] p-3 shadow-[0_20px_70px_rgba(0,0,0,0.9)]">
          <div className="flex items-center justify-between mb-2.5">
            <button
              type="button"
              onClick={() =>
                setViewCursor(
                  (d) => new Date(d.getFullYear(), d.getMonth() - 1, 1)
                )
              }
              aria-label="Previous month"
              className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="text-xs font-semibold text-white">
              {monthHeading}
            </span>
            <button
              type="button"
              onClick={() =>
                setViewCursor(
                  (d) => new Date(d.getFullYear(), d.getMonth() + 1, 1)
                )
              }
              aria-label="Next month"
              className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 mb-1">
            {WEEKDAYS.map((w) => (
              <div
                key={w}
                className="text-center text-[10px] font-mono text-zinc-500 py-0.5"
              >
                {w}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((cell) => {
              const isSelected = cell.dateKey === value;
              const isToday = cell.dateKey === todayKey;
              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  onClick={() => {
                    onChange(cell.dateKey);
                    setOpen(false);
                  }}
                  className={`h-7 rounded-lg text-[11px] font-mono transition flex items-center justify-center ${
                    isSelected
                      ? 'bg-white text-[#0A0A0C] font-bold'
                      : isToday
                        ? 'border border-white/35 text-white hover:bg-white/10'
                        : cell.inMonth
                          ? 'text-zinc-200 hover:bg-white/10'
                          : 'text-zinc-600 hover:bg-white/[0.04]'
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 pt-2 border-t border-white/10 flex items-center justify-between">
            <span className="text-[10px] font-mono text-zinc-500">
              DD/MM/YYYY
            </span>
            <button
              type="button"
              onClick={() => {
                onChange(todayKey);
                setOpen(false);
              }}
              className="rounded-full border border-white/15 bg-white/[0.05] hover:bg-white hover:text-[#0A0A0C] px-2.5 py-0.5 text-[10px] font-medium text-zinc-200 transition"
            >
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface KansoTimeInputProps {
  value: string; // 24-hour "HH:MM" or ""
  onChange: (nextTime: string) => void;
  allowEmpty?: boolean;
  compact?: boolean;
  placeholder?: string;
}

export function KansoTimeInput({
  value,
  onChange,
  allowEmpty = false,
  compact = false,
  placeholder = 'HH:MM',
}: KansoTimeInputProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setText(value);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const currentParts = useMemo(() => {
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
      const [hh, mm] = value.split(':');
      return { hh, mm };
    }
    return { hh: '09', mm: '00' };
  }, [value]);

  function handleTextChange(raw: string) {
    setText(raw);
    if (!raw.trim() && allowEmpty) {
      onChange('');
      return;
    }
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(raw.trim())) {
      onChange(raw.trim());
    }
  }

  function handleBlur() {
    if (!text.trim()) {
      if (allowEmpty) {
        onChange('');
        setText('');
      } else {
        setText(value);
      }
      return;
    }
    const normalized = normalize24HourTime(text);
    if (normalized !== null) {
      onChange(normalized);
      setText(normalized);
    } else {
      setText(value);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <input
          type="text"
          inputMode="numeric"
          maxLength={5}
          value={text}
          onChange={(e) => handleTextChange(e.target.value)}
          onBlur={handleBlur}
          placeholder={placeholder}
          className={`w-full rounded-xl border border-white/15 bg-white/[0.07] font-mono text-white placeholder:text-zinc-600 focus:border-white/40 focus:outline-none pr-8 ${
            compact
              ? 'rounded-lg px-2.5 py-1.5 text-xs'
              : 'px-3 py-2 text-sm'
          }`}
        />
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-label="Open 24-hour time picker"
          className="absolute right-1.5 rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition"
        >
          <Clock className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
        </button>
      </div>

      {open && (
        <div className="absolute right-0 top-full mt-1.5 z-50 w-44 rounded-2xl border border-white/15 bg-[#121216] p-3 shadow-[0_20px_70px_rgba(0,0,0,0.9)]">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
              24H TIME
            </span>
            {allowEmpty && value && (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
                className="text-[10px] font-medium text-zinc-400 hover:text-white transition"
              >
                All day
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <p className="text-[10px] font-mono text-zinc-500 text-center mb-1">
                HR
              </p>
              <div className="max-h-40 overflow-y-auto space-y-0.5 pr-1">
                {HOURS_24.map((hh) => {
                  const active = value !== '' && currentParts.hh === hh;
                  return (
                    <button
                      key={hh}
                      type="button"
                      onClick={() => {
                        onChange(`${hh}:${currentParts.mm}`);
                      }}
                      className={`w-full rounded-lg py-1 text-xs font-mono transition ${
                        active
                          ? 'bg-white text-[#0A0A0C] font-bold'
                          : 'text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {hh}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="text-[10px] font-mono text-zinc-500 text-center mb-1">
                MIN
              </p>
              <div className="max-h-40 overflow-y-auto space-y-0.5 pr-1">
                {MINUTES_STEP_5.map((mm) => {
                  const active = value !== '' && currentParts.mm === mm;
                  return (
                    <button
                      key={mm}
                      type="button"
                      onClick={() => {
                        onChange(`${currentParts.hh}:${mm}`);
                        setOpen(false);
                      }}
                      className={`w-full rounded-lg py-1 text-xs font-mono transition ${
                        active
                          ? 'bg-white text-[#0A0A0C] font-bold'
                          : 'text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {mm}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
