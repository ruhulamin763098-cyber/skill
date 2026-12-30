import { useEffect, useRef, useState } from 'react';
import { hexToRgb, normalizeHexColor } from '../utils/validation';

interface StudioSliderProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  debounceMs?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}

export function StudioSlider({
  id,
  label,
  value,
  min,
  max,
  step,
  unit = '',
  debounceMs = 0,
  disabled = false,
  onChange,
}: StudioSliderProps) {
  const [localVal, setLocalVal] = useState(value);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setLocalVal(value);
  }, [value]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleInput = (next: number) => {
    setLocalVal(next);
    if (debounceMs <= 0) {
      onChange(next);
      return;
    }
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      onChange(next);
    }, debounceMs);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate"
        >
          {label}
        </label>
        <span className="text-[11px] font-mono tabular-nums text-cyan-700 dark:text-cyan-300 shrink-0">
          {Number.isInteger(step) ? localVal.toFixed(0) : localVal.toFixed(2)}
          {unit}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={localVal}
        disabled={disabled}
        onChange={(e) => handleInput(parseFloat(e.target.value))}
        className="studio-slider disabled:opacity-40"
      />
    </div>
  );
}

interface ColorControlProps {
  id: string;
  label: string;
  value: string;
  onChange: (hex: string) => void;
  recentColors?: string[];
  disabled?: boolean;
}

export function ColorControl({
  id,
  label,
  value,
  onChange,
  recentColors = [],
  disabled = false,
}: ColorControlProps) {
  const [hexDraft, setHexDraft] = useState(value);
  useEffect(() => {
    setHexDraft(value);
  }, [value]);

  const rgb = hexToRgb(value);

  return (
    <div className={`space-y-2 ${disabled ? 'opacity-45 pointer-events-none' : ''}`}>
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={`${id}-hex`}
          className="text-xs font-medium text-slate-700 dark:text-slate-300"
        >
          {label}
        </label>
        <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
          rgb({rgb.r}, {rgb.g}, {rgb.b})
        </span>
      </div>

      <div className="flex items-center gap-2">
        <input
          id={id}
          type="color"
          aria-label={`${label} color picker`}
          value={normalizeHexColor(value)}
          onChange={(e) => onChange(e.target.value)}
          className="w-8 h-8 rounded border border-slate-300 dark:border-white/15 bg-white dark:bg-[#181c24] cursor-pointer shrink-0 p-0.5"
        />
        <input
          id={`${id}-hex`}
          type="text"
          value={hexDraft}
          onChange={(e) => {
            const raw = e.target.value;
            setHexDraft(raw);
            if (/^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
              onChange(raw.trim().toLowerCase());
            }
          }}
          onBlur={() => setHexDraft(value)}
          maxLength={7}
          className="flex-1 min-w-0 bg-slate-100 dark:bg-[#171b24] border border-slate-200 dark:border-white/[0.08] rounded-md px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-200 focus:outline-none focus:border-cyan-600 dark:focus:border-cyan-400/60"
        />
      </div>

      {recentColors.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          {recentColors.slice(0, 8).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => onChange(c)}
              aria-label={`Apply color ${c} to ${label}`}
              title={c}
              style={{ backgroundColor: c }}
              className={`w-4 h-4 rounded-sm border transition-transform hover:scale-110 cursor-pointer ${
                c.toLowerCase() === value.toLowerCase()
                  ? 'border-slate-900 dark:border-white ring-1 ring-cyan-500 dark:ring-cyan-400'
                  : 'border-slate-300 dark:border-white/20'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
