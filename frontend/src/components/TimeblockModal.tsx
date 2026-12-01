'use client';

import React, { useEffect, useState } from 'react';
import { CalendarRange, Trash2, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { Timeblock } from '@/types/kanso';
import { KansoDateInput, KansoTimeInput } from './KansoDateTimeInputs';

const TIMEBLOCK_PALETTE = [
  { label: 'Sky', hex: '#38BDF8' },
  { label: 'Violet', hex: '#A78BFA' },
  { label: 'Emerald', hex: '#34D399' },
  { label: 'Amber', hex: '#FBBF24' },
  { label: 'Rose', hex: '#FB7185' },
  { label: 'Orange', hex: '#FB923C' },
  { label: 'Indigo', hex: '#818CF8' },
  { label: 'Teal', hex: '#2DD4BF' },
  { label: 'Pure White', hex: '#FFFFFF' },
] as const;

interface TimeblockModalProps {
  open: boolean;
  initialDateKey: string;
  initialEndDateKey?: string;
  initialMode?: 'timed' | 'all-day';
  initialTimeblock: Timeblock | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function TimeblockModal({
  open,
  initialDateKey,
  initialEndDateKey,
  initialMode = 'timed',
  initialTimeblock,
  onClose,
  onSaved,
}: TimeblockModalProps) {
  const [label, setLabel] = useState('');
  const [color, setColor] = useState<string>('#38BDF8');
  const [mode, setMode] = useState<'timed' | 'all-day'>('timed');
  const [startDate, setStartDate] = useState(initialDateKey);
  const [endDate, setEndDate] = useState(initialDateKey);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('11:00');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (initialTimeblock) {
      setLabel(initialTimeblock.label);
      setColor(initialTimeblock.color || '#38BDF8');
      const isTimed = Boolean(
        initialTimeblock.start_time && initialTimeblock.end_time
      );
      setMode(isTimed ? 'timed' : 'all-day');
      setStartDate(initialTimeblock.start_date);
      setEndDate(initialTimeblock.end_date);
      setStartTime(initialTimeblock.start_time || '09:00');
      setEndTime(initialTimeblock.end_time || '11:00');
    } else {
      setLabel('');
      setColor('#38BDF8');
      setMode(initialMode);
      setStartDate(initialDateKey);
      setEndDate(
        initialEndDateKey && initialEndDateKey >= initialDateKey
          ? initialEndDateKey
          : initialDateKey
      );
      setStartTime('09:00');
      setEndTime('11:00');
    }
  }, [
    open,
    initialDateKey,
    initialEndDateKey,
    initialMode,
    initialTimeblock,
  ]);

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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      setError('Please enter a label for this timeblock.');
      return;
    }
    if (!startDate || !endDate) {
      setError('Please enter valid start and end dates.');
      return;
    }
    if (endDate < startDate) {
      setError('End date must be on or after start date.');
      return;
    }
    if (mode === 'timed') {
      if (!startTime || !endTime) {
        setError('Please enter both start and end times.');
        return;
      }
      if (endTime <= startTime) {
        setError('End time must be after start time.');
        return;
      }
    }

    const payload = {
      label: trimmedLabel,
      color,
      start_date: startDate,
      end_date: endDate,
      start_time: mode === 'timed' ? startTime : null,
      end_time: mode === 'timed' ? endTime : null,
    };

    setBusy(true);
    setError(null);
    try {
      if (initialTimeblock) {
        await api.updateTimeblock(initialTimeblock.id, payload);
      } else {
        await api.createTimeblock(payload);
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to save timeblock'
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!initialTimeblock) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteTimeblock(initialTimeblock.id);
      await onSaved();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to delete timeblock'
      );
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
        className="w-full max-w-md rounded-3xl border border-white/15 bg-[#121216] p-6 shadow-[0_24px_90px_rgba(0,0,0,0.9)]"
      >
        <div className="flex items-start justify-between mb-4">
          <div>
            <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-zinc-500 mb-1.5">
              TIMEBLOCK // PROTECT FOCUS PERIODS
            </p>
            <div className="flex items-center gap-2">
              <CalendarRange className="w-4 h-4 text-zinc-200" />
              <h2 className="text-lg font-bold tracking-wide text-white">
                {initialTimeblock ? 'Edit Timeblock' : 'New Timeblock'}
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
            onClick={onClose}
            aria-label="Close timeblock modal"
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="mb-4 flex items-center justify-between rounded-2xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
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

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Label
            </label>
            <input
              type="text"
              required
              autoFocus
              maxLength={120}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Deep Work, Finals Week, Class"
              className="w-full rounded-xl border border-white/15 bg-white/[0.07] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-white/40 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Color
            </label>
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2.5">
              {TIMEBLOCK_PALETTE.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  onClick={() => setColor(swatch.hex)}
                  title={swatch.label}
                  aria-label={swatch.label}
                  style={{ backgroundColor: swatch.hex }}
                  className={`h-5 w-5 rounded-full transition-transform ${
                    color === swatch.hex
                      ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#121216]'
                      : 'opacity-70 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Type Toggle: Timed vs All Day / Days */}
          <div className="grid grid-cols-2 gap-1 rounded-full border border-white/15 bg-[#0A0A0C] p-1">
            <button
              type="button"
              onClick={() => setMode('timed')}
              className={`rounded-full py-1.5 text-xs font-medium transition ${
                mode === 'timed'
                  ? 'bg-white text-[#0A0A0C] font-semibold'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Timed
            </button>
            <button
              type="button"
              onClick={() => setMode('all-day')}
              className={`rounded-full py-1.5 text-xs font-medium transition ${
                mode === 'all-day'
                  ? 'bg-white text-[#0A0A0C] font-semibold'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              All Day / Days
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                Start Date (DD/MM/YYYY)
              </label>
              <KansoDateInput
                value={startDate}
                onChange={(next) => {
                  setStartDate(next);
                  if (next && (!endDate || next > endDate)) {
                    setEndDate(next);
                  }
                }}
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                End Date (DD/MM/YYYY)
              </label>
              <KansoDateInput
                value={endDate}
                onChange={setEndDate}
                required
              />
            </div>
          </div>

          {mode === 'timed' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  Start Time (24h)
                </label>
                <KansoTimeInput
                  value={startTime}
                  onChange={setStartTime}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  End Time (24h)
                </label>
                <KansoTimeInput
                  value={endTime}
                  onChange={setEndTime}
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2">
            {initialTimeblock ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleDelete}
                className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 px-3.5 py-2 text-xs font-medium text-rose-300 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-white/15 px-4 py-2 text-xs text-zinc-400 hover:text-white transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-full bg-white text-[#0A0A0C] hover:bg-zinc-200 disabled:opacity-50 px-5 py-2 text-xs font-semibold transition"
              >
                {busy ? 'Saving...' : 'Save Timeblock'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
