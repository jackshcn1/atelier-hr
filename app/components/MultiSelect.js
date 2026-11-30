'use client';
import { useState, useRef, useEffect } from 'react';

/**
 * A filter that can hold more than one answer.
 *
 * A single drop-down can only say one thing at a time, so a person looking
 * for "the open jobs" had to pick them one at a time and remember what they
 * had already picked. This one holds a set: tick what you want, and the
 * button says how many are ticked.
 *
 * @param {{label: string, options: {value: string, label: string}[], value: string[], onChange: (string[]) => void, emptyLabel?: string}} props
 */
export default function MultiSelect({ label, options, value, onChange, emptyLabel = 'All' }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const picked = value || [];

  // Clicking away closes it, the way every other menu does.
  useEffect(() => {
    if (!open) return;
    const onClickAway = (event) => {
      if (box.current && !box.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClickAway);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClickAway);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = (optionValue) => {
    onChange(
      picked.includes(optionValue)
        ? picked.filter(v => v !== optionValue)
        : [...picked, optionValue]
    );
  };

  const summary = picked.length === 0
    ? emptyLabel
    : picked.length === 1
      ? (options.find(o => o.value === picked[0])?.label || picked[0])
      : `${picked.length} picked`;

  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        className="field text-sm bg-white flex items-center justify-between gap-2 text-left"
      >
        <span className="truncate">
          <span className="text-[#6b635c] mr-1">{label}:</span>
          <span className={picked.length ? 'text-[#1e1812]' : 'text-[#6b635c]'}>{summary}</span>
        </span>
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5 shrink-0 text-[#8b6f4e]"><path d="M6 9l6 6 6-6"/></svg>
      </button>

      {open && (
        <div className="absolute z-30 mt-1 w-full min-w-[200px] bg-white border border-[#ebe8e4] rounded-card shadow-lg p-1 max-h-64 overflow-y-auto">
          <label className="flex items-center gap-2 px-2 py-1.5 text-sm cursor-pointer hover:bg-[#f6f4f2]">
            <input
              type="checkbox"
              checked={picked.length === 0}
              onChange={() => onChange([])}
            />
            <span className="text-[#6b635c]">{emptyLabel}</span>
          </label>
          <div className="border-t border-[#ebe8e4] my-1" />
          {options.map(option => (
            <label key={option.value} className="flex items-center gap-2 px-2 py-1.5 text-sm cursor-pointer hover:bg-[#f6f4f2]">
              <input
                type="checkbox"
                checked={picked.includes(option.value)}
                onChange={() => toggle(option.value)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
