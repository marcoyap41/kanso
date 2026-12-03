'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatLoggedDuration, parseLocalDateKey, toLocalDateKey } from '@/lib/time';
import type { Timeblock } from '@/types/kanso';

const MICRO_WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

interface YearCalendarGridProps {
  year: number;
  todayKey: string;
  selectedDateKey: string;
  scheduledItemsByDate: Map<string, Array<{ board: { color: string } }>>;
  sessionsByDate: Map<string, Array<{ duration_seconds: number }>>;
  timeblocks: Timeblock[];
  onOpenMonth: (firstOfMonthKey: string) => void;
  onEditTimeblock: (tb: Timeblock) => void;
  onCreateMonthTimeblock: (startDate: string, endDate: string) => void;
}

interface MonthSlot {
  dateKey: string | null;
  dayNum: number | null;
}

function buildMonthWeeks(year: number, monthIndex: number): MonthSlot[][] {
  const firstOfMonth = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const jsDay = firstOfMonth.getDay();
  const leadingEmpty = jsDay === 0 ? 6 : jsDay - 1; // Monday = 0

  const flat: MonthSlot[] = [];
  for (let i = 0; i < leadingEmpty; i++) {
    flat.push({ dateKey: null, dayNum: null });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const dt = new Date(year, monthIndex, day);
    flat.push({ dateKey: toLocalDateKey(dt), dayNum: day });
  }
  while (flat.length % 7 !== 0) {
    flat.push({ dateKey: null, dayNum: null });
  }

  const weeks: MonthSlot[][] = [];
  for (let i = 0; i < flat.length; i += 7) {
    weeks.push(flat.slice(i, i + 7));
  }
  return weeks;
}

function getMonthBounds(
  year: number,
  monthIndex: number
): { startKey: string; endKey: string } {
  const mm = String(monthIndex + 1).padStart(2, '0');
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  return {
    startKey: `${year}-${mm}-01`,
    endKey: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function YearCalendarGrid({
  year,
  todayKey,
  selectedDateKey,
  scheduledItemsByDate,
  sessionsByDate,
  timeblocks,
  onOpenMonth,
  onEditTimeblock,
  onCreateMonthTimeblock,
}: YearCalendarGridProps) {
  const [monthDragRange, setMonthDragRange] = useState<{
    anchor: number;
    current: number;
    active: boolean;
  } | null>(null);
  const monthDragRangeRef = useRef<{
    anchor: number;
    current: number;
    active: boolean;
  } | null>(null);
  const suppressMonthClickRef = useRef(false);

  const todayDate = useMemo(() => parseLocalDateKey(todayKey), [todayKey]);
  const todayYear = todayDate.getFullYear();
  const todayMonth = todayDate.getMonth();

  const monthTimeblocks = useMemo(
    () => timeblocks.filter((tb) => tb.scope === 'month'),
    [timeblocks]
  );

  const dayTimeblocks = useMemo(
    () => timeblocks.filter((tb) => tb.scope !== 'month'),
    [timeblocks]
  );

  useEffect(() => {
    if (!monthDragRange) return;
    const handleMouseUp = () => {
      const cur = monthDragRangeRef.current;
      monthDragRangeRef.current = null;
      setMonthDragRange(null);
      if (cur?.active) {
        suppressMonthClickRef.current = true;
        window.setTimeout(() => {
          suppressMonthClickRef.current = false;
        }, 0);
        const startM = Math.min(cur.anchor, cur.current);
        const endM = Math.max(cur.anchor, cur.current);
        const startBounds = getMonthBounds(year, startM);
        const endBounds = getMonthBounds(year, endM);
        onCreateMonthTimeblock(startBounds.startKey, endBounds.endKey);
      }
    };
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, [monthDragRange, year, onCreateMonthTimeblock]);

  function startMonthDrag(monthIndex: number, e: React.MouseEvent) {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.tb-label-btn')) return;
    const next = { anchor: monthIndex, current: monthIndex, active: false };
    monthDragRangeRef.current = next;
    setMonthDragRange(next);
  }

  function moveMonthDrag(monthIndex: number) {
    const cur = monthDragRangeRef.current;
    if (!cur || cur.current === monthIndex) return;
    const next = {
      ...cur,
      current: monthIndex,
      active: cur.active || monthIndex !== cur.anchor,
    };
    monthDragRangeRef.current = next;
    setMonthDragRange(next);
  }

  const months = useMemo(() => {
    return Array.from({ length: 12 }, (_, monthIndex) => {
      const monthName = new Date(year, monthIndex, 1).toLocaleDateString(
        'en-US',
        { month: 'long' }
      );
      const { startKey, endKey } = getMonthBounds(year, monthIndex);
      const weeks = buildMonthWeeks(year, monthIndex);

      let monthFocusSeconds = 0;
      for (const week of weeks) {
        for (const slot of week) {
          if (!slot.dateKey) continue;
          const daySess = sessionsByDate.get(slot.dateKey);
          if (daySess) {
            for (const s of daySess) {
              monthFocusSeconds += s.duration_seconds || 0;
            }
          }
        }
      }

      const monthDayTimeblocks = dayTimeblocks.filter(
        (tb) => tb.end_date >= startKey && tb.start_date <= endKey
      );
      const monthSpanTimeblocks = monthTimeblocks.filter(
        (tb) => tb.end_date >= startKey && tb.start_date <= endKey
      );

      return {
        monthIndex,
        monthName,
        firstOfMonthKey: startKey,
        lastOfMonthKey: endKey,
        weeks,
        monthFocusSeconds,
        monthDayTimeblocks,
        monthSpanTimeblocks,
      };
    });
  }, [year, sessionsByDate, dayTimeblocks, monthTimeblocks]);

  const monthRows = useMemo(() => {
    const rows: Array<typeof months> = [];
    for (let i = 0; i < months.length; i += 3) {
      rows.push(months.slice(i, i + 3));
    }
    return rows;
  }, [months]);

  const activeDragIndices = monthDragRange?.active
    ? {
        start: Math.min(monthDragRange.anchor, monthDragRange.current),
        end: Math.max(monthDragRange.anchor, monthDragRange.current),
      }
    : null;

  return (
    <div
      className={`p-4 sm:p-5 ${monthDragRange?.active ? 'select-none' : ''}`}
    >
      <div className="space-y-4">
        {monthRows.map((rowMonths, rowIdx) => {
          const rowStartIdx = rowMonths[0].monthIndex;
          const rowEndIdx = rowMonths[rowMonths.length - 1].monthIndex;
          const rowStartKey = rowMonths[0].firstOfMonthKey;
          const rowEndKey = rowMonths[rowMonths.length - 1].lastOfMonthKey;

          const rowMonthTimeblocks = monthTimeblocks.filter(
            (tb) => tb.end_date >= rowStartKey && tb.start_date <= rowEndKey
          );

          const rowDragOverlaps = Boolean(
            activeDragIndices &&
              activeDragIndices.end >= rowStartIdx &&
              activeDragIndices.start <= rowEndIdx
          );

          return (
            <div key={`year-row-${rowIdx}`} className="relative">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {rowMonths.map(
                  ({
                    monthIndex,
                    monthName,
                    firstOfMonthKey,
                    weeks,
                    monthFocusSeconds,
                    monthDayTimeblocks,
                    monthSpanTimeblocks,
                  }) => {
                    const isCurrentMonth =
                      year === todayYear && monthIndex === todayMonth;

                    return (
                      <div
                        key={monthIndex}
                        role="button"
                        tabIndex={0}
                        onMouseDown={(e) => startMonthDrag(monthIndex, e)}
                        onMouseEnter={() => moveMonthDrag(monthIndex)}
                        onClick={() => {
                          if (suppressMonthClickRef.current) return;
                          onOpenMonth(firstOfMonthKey);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onOpenMonth(firstOfMonthKey);
                          }
                        }}
                        className={`group relative z-10 rounded-2xl border p-3.5 bg-[#0C0C10] cursor-pointer flex flex-col justify-between transition ${
                          isCurrentMonth
                            ? 'border-white/25 shadow-[0_0_24px_rgba(255,255,255,0.05)] hover:border-white/40'
                            : 'border-white/10 hover:border-white/30'
                        }`}
                      >
                        <div>
                          {/* Month Card Header */}
                          <div className="flex items-center justify-between gap-2 mb-2.5">
                            <span className="text-sm font-bold tracking-tight text-white group-hover:text-zinc-200 transition flex items-center gap-1.5">
                              <span>{monthName}</span>
                              {isCurrentMonth && (
                                <span className="h-1.5 w-1.5 rounded-full bg-white" />
                              )}
                            </span>

                            {monthFocusSeconds > 0 && (
                              <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-mono text-emerald-300">
                                {formatLoggedDuration(monthFocusSeconds)}
                              </span>
                            )}
                          </div>

                          {/* Mobile-only monthly timeblock pills (desktop uses connected row overlay) */}
                          {monthSpanTimeblocks.length > 0 && (
                            <div className="md:hidden flex flex-wrap gap-1 mb-2">
                              {monthSpanTimeblocks.map((tb) => (
                                <button
                                  key={`mob-mtb-${monthIndex}-${tb.id}`}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onEditTimeblock(tb);
                                  }}
                                  style={{
                                    backgroundColor: `${tb.color}24`,
                                    borderColor: `${tb.color}70`,
                                  }}
                                  className="tb-label-btn inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold text-white"
                                >
                                  <span
                                    className="h-1.5 w-1.5 rounded-full shrink-0"
                                    style={{ backgroundColor: tb.color }}
                                  />
                                  <span className="truncate">{tb.label}</span>
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Micro Weekday Header */}
                          <div className="grid grid-cols-7 gap-0.5 mb-1">
                            {MICRO_WEEKDAYS.map((w) => (
                              <div
                                key={w}
                                className="text-center text-[9px] font-mono text-zinc-500 py-0.5"
                              >
                                {w}
                              </div>
                            ))}
                          </div>

                          {/* Week Rows + Connected Day-Level Highlighter Overlays */}
                          <div className="space-y-1">
                            {weeks.map((week, wIdx) => {
                              const inMonthIndices = week
                                .map((s, idx) => (s.dateKey ? idx : -1))
                                .filter((idx) => idx !== -1);
                              const firstIdx = inMonthIndices[0];
                              const lastIdx =
                                inMonthIndices[inMonthIndices.length - 1];
                              const rowStartDateKey =
                                week[firstIdx]?.dateKey || '';
                              const rowEndDateKey =
                                week[lastIdx]?.dateKey || '';

                              const rowTimeblocks =
                                rowStartDateKey && rowEndDateKey
                                  ? dayTimeblocks.filter(
                                      (tb) =>
                                        tb.end_date >= rowStartDateKey &&
                                        tb.start_date <= rowEndDateKey
                                    )
                                  : [];

                              return (
                                <div
                                  key={`${monthIndex}-w-${wIdx}`}
                                  className="relative"
                                >
                                  {/* Day Cells */}
                                  <div className="grid grid-cols-7 gap-0.5">
                                    {week.map((slot, cIdx) => {
                                      if (
                                        !slot.dateKey ||
                                        slot.dayNum === null
                                      ) {
                                        return (
                                          <div
                                            key={`empty-${monthIndex}-${wIdx}-${cIdx}`}
                                            className="h-7"
                                          />
                                        );
                                      }

                                      const dateKey = slot.dateKey;
                                      const isToday = dateKey === todayKey;
                                      const isSelected =
                                        dateKey === selectedDateKey;
                                      const dayItems =
                                        scheduledItemsByDate.get(dateKey) || [];
                                      const daySessions =
                                        sessionsByDate.get(dateKey) || [];
                                      const hasFocus = daySessions.length > 0;
                                      const firstItemColor =
                                        dayItems[0]?.board.color;

                                      return (
                                        <div
                                          key={dateKey}
                                          className={`relative z-10 h-7 rounded-lg text-[11px] font-mono flex flex-col items-center justify-center ${
                                            isToday
                                              ? 'bg-white text-[#0A0A0C] font-bold'
                                              : isSelected
                                                ? 'ring-1 ring-white/50 bg-white/10 text-white font-semibold'
                                                : 'text-zinc-300'
                                          }`}
                                        >
                                          <span className="leading-none">
                                            {slot.dayNum}
                                          </span>
                                          {(hasFocus || firstItemColor) && (
                                            <span className="mt-0.5 flex items-center gap-0.5 h-1">
                                              {hasFocus && (
                                                <span
                                                  className={`h-1 w-1 rounded-full ${
                                                    isToday
                                                      ? 'bg-emerald-600'
                                                      : 'bg-emerald-400'
                                                  }`}
                                                />
                                              )}
                                              {firstItemColor && (
                                                <span
                                                  className="h-1 w-1 rounded-full"
                                                  style={{
                                                    backgroundColor: isToday
                                                      ? '#0A0A0C'
                                                      : firstItemColor,
                                                  }}
                                                />
                                              )}
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>

                                  {/* Connected Day-Level Highlighter Overlay */}
                                  {rowTimeblocks.length > 0 && (
                                    <div className="pointer-events-none absolute inset-0 z-[5] grid grid-cols-7 gap-0.5">
                                      {rowTimeblocks.map((tb) => {
                                        const startCol =
                                          tb.start_date <= rowStartDateKey
                                            ? firstIdx
                                            : week.findIndex(
                                                (s) =>
                                                  s.dateKey === tb.start_date
                                              );
                                        const endCol =
                                          tb.end_date >= rowEndDateKey
                                            ? lastIdx
                                            : week.findIndex(
                                                (s) => s.dateKey === tb.end_date
                                              );
                                        if (startCol === -1 || endCol === -1)
                                          return null;

                                        const continuesLeft =
                                          tb.start_date < rowStartDateKey;
                                        const continuesRight =
                                          tb.end_date > rowEndDateKey;

                                        return (
                                          <div
                                            key={`ytb-${monthIndex}-${wIdx}-${tb.id}`}
                                            style={{
                                              gridColumn: `${startCol + 1} / ${endCol + 2}`,
                                              gridRow: 1,
                                              backgroundColor: `${tb.color}28`,
                                              borderColor: `${tb.color}70`,
                                            }}
                                            className={`h-full border-y ${
                                              continuesLeft
                                                ? 'rounded-l-none border-l-0'
                                                : 'rounded-l-lg border-l'
                                            } ${
                                              continuesRight
                                                ? 'rounded-r-none border-r-0'
                                                : 'rounded-r-lg border-r'
                                            }`}
                                          />
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* Preserved Day-Level Timeblock Labels inside Month Card */}
                        {monthDayTimeblocks.length > 0 && (
                          <div className="mt-2.5 pt-2 border-t border-white/[0.08] flex flex-wrap gap-1 relative z-20">
                            {monthDayTimeblocks.map((tb) => (
                              <button
                                key={`ytb-lbl-${monthIndex}-${tb.id}`}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onEditTimeblock(tb);
                                }}
                                title={`${tb.label}${
                                  tb.start_time && tb.end_time
                                    ? ` (${tb.start_time}–${tb.end_time})`
                                    : ''
                                } — Click to edit`}
                                style={{
                                  backgroundColor: `${tb.color}20`,
                                  borderColor: `${tb.color}55`,
                                }}
                                className="tb-label-btn inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium text-white hover:brightness-125 transition"
                              >
                                <span
                                  className="h-1.5 w-1.5 rounded-full shrink-0"
                                  style={{ backgroundColor: tb.color }}
                                />
                                <span className="truncate">{tb.label}</span>
                                {tb.start_time && tb.end_time && (
                                  <span className="text-[9px] font-mono text-zinc-300/80 shrink-0">
                                    {tb.start_time}
                                  </span>
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  }
                )}
              </div>

              {/* Connected Monthly Highlighter Pen Overlay across 3-Month Row */}
              {(rowMonthTimeblocks.length > 0 || rowDragOverlaps) && (
                <div className="pointer-events-none hidden md:grid absolute inset-0 z-[15] grid-cols-3 gap-4">
                  {rowMonthTimeblocks.map((tb, idx) => {
                    const startCol =
                      tb.start_date <= rowStartKey
                        ? 0
                        : Math.max(
                            0,
                            rowMonths.findIndex(
                              (m) => tb.start_date <= m.lastOfMonthKey
                            )
                          );
                    let endCol = 2;
                    if (tb.end_date < rowEndKey) {
                      const found = rowMonths.findIndex(
                        (m) =>
                          tb.end_date >= m.firstOfMonthKey &&
                          tb.end_date <= m.lastOfMonthKey
                      );
                      endCol = found === -1 ? 2 : found;
                    }
                    const continuesLeft = tb.start_date < rowStartKey;
                    const continuesRight = tb.end_date > rowEndKey;

                    return (
                      <div
                        key={`mtb-row-${rowIdx}-${tb.id}`}
                        style={{
                          gridColumn: `${startCol + 1} / ${endCol + 2}`,
                          gridRow: 1,
                          backgroundColor: `${tb.color}1E`,
                          borderColor: `${tb.color}75`,
                          boxShadow: `inset 0 0 28px ${tb.color}16`,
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
                            onEditTimeblock(tb);
                          }}
                          title={`${tb.label} — Click to edit monthly timeblock`}
                          style={{
                            borderColor: `${tb.color}85`,
                            top: `${-10 + (idx % 2) * 18}px`,
                          }}
                          className="tb-label-btn pointer-events-auto absolute left-3 inline-flex max-w-[calc(100%-24px)] items-center gap-1.5 rounded-full border bg-[#0C0C10]/95 px-2.5 py-0.5 text-[10px] font-semibold text-white shadow-md hover:brightness-125 transition"
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: tb.color }}
                          />
                          <span className="truncate">{tb.label}</span>
                        </button>
                      </div>
                    );
                  })}

                  {rowDragOverlaps && activeDragIndices && (
                    <div
                      style={{
                        gridColumn: `${
                          Math.max(0, activeDragIndices.start - rowStartIdx) + 1
                        } / ${
                          Math.min(2, activeDragIndices.end - rowStartIdx) + 2
                        }`,
                        gridRow: 1,
                      }}
                      className="relative h-full rounded-2xl border-[1.5px] border-dashed border-sky-400/85 bg-sky-400/[0.16] shadow-[0_0_24px_rgba(56,189,248,0.18)]"
                    >
                      <span className="absolute -top-2.5 left-3 inline-flex items-center gap-1 rounded-full border border-sky-400/80 bg-[#0C0C10]/95 px-2.5 py-0.5 text-[10px] font-semibold text-sky-200 shadow-md">
                        New month timeblock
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
        Click any month to open · Drag across months to timeblock
      </p>
    </div>
  );
}
