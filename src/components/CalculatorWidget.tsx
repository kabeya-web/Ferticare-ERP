import React, { useCallback, useEffect, useState } from 'react';
import { Calculator, Delete, X } from 'lucide-react';

interface CalculatorWidgetProps {
  open: boolean;
  onClose: () => void;
}

export const CalculatorWidget: React.FC<CalculatorWidgetProps> = ({ open, onClose }) => {
  const [display, setDisplay] = useState('0');
  const [storedValue, setStoredValue] = useState<number | null>(null);
  const [operator, setOperator] = useState<'+' | '-' | '*' | '/' | null>(null);
  const [resetOnNextDigit, setResetOnNextDigit] = useState(false);
  const [historyExpr, setHistoryExpr] = useState('');

  const formatResult = (val: number): string => {
    if (!Number.isFinite(val)) return 'Error';
    const rounded = Math.round(val * 1_000_000) / 1_000_000;
    return String(rounded);
  };

  const applyOp = (a: number, b: number, op: '+' | '-' | '*' | '/'): number => {
    switch (op) {
      case '+':
        return a + b;
      case '-':
        return a - b;
      case '*':
        return a * b;
      case '/':
        return b === 0 ? NaN : a / b;
    }
  };

  const inputDigit = useCallback(
    (d: string) => {
      setDisplay((prev) => {
        if (prev === 'Error' || resetOnNextDigit) {
          setResetOnNextDigit(false);
          return d === '.' ? '0.' : d;
        }
        if (d === '.' && prev.includes('.')) return prev;
        if (prev === '0' && d !== '.') return d;
        return prev.length >= 16 ? prev : prev + d;
      });
    },
    [resetOnNextDigit]
  );

  const chooseOperator = useCallback(
    (nextOp: '+' | '-' | '*' | '/') => {
      const current = parseFloat(display);
      if (Number.isNaN(current)) return;

      if (storedValue !== null && operator && !resetOnNextDigit) {
        const res = applyOp(storedValue, current, operator);
        const formatted = formatResult(res);
        setDisplay(formatted);
        setStoredValue(Number.isFinite(res) ? res : null);
        setHistoryExpr(`${formatted} ${nextOp}`);
      } else {
        setStoredValue(current);
        setHistoryExpr(`${current} ${nextOp}`);
      }
      setOperator(nextOp);
      setResetOnNextDigit(true);
    },
    [display, storedValue, operator, resetOnNextDigit]
  );

  const computeEquals = useCallback(() => {
    if (storedValue === null || !operator) return;
    const current = parseFloat(display);
    if (Number.isNaN(current)) return;
    const res = applyOp(storedValue, current, operator);
    const formatted = formatResult(res);
    setHistoryExpr(`${storedValue} ${operator} ${current} =`);
    setDisplay(formatted);
    setStoredValue(null);
    setOperator(null);
    setResetOnNextDigit(true);
  }, [display, storedValue, operator]);

  const handlePercent = useCallback(() => {
    const current = parseFloat(display);
    if (Number.isNaN(current)) return;
    const next = storedValue !== null ? (storedValue * current) / 100 : current / 100;
    setDisplay(formatResult(next));
  }, [display, storedValue]);

  const handleBackspace = useCallback(() => {
    if (resetOnNextDigit) return;
    setDisplay((prev) => (prev.length <= 1 || prev === 'Error' ? '0' : prev.slice(0, -1)));
  }, [resetOnNextDigit]);

  const handleClearEntry = useCallback(() => {
    setDisplay('0');
  }, []);

  const handleAllClear = useCallback(() => {
    setDisplay('0');
    setStoredValue(null);
    setOperator(null);
    setResetOnNextDigit(false);
    setHistoryExpr('');
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (/^[0-9.]$/.test(e.key)) {
        e.preventDefault();
        inputDigit(e.key);
      } else if (e.key === '+' || e.key === '-' || e.key === '*' || e.key === '/') {
        e.preventDefault();
        chooseOperator(e.key);
      } else if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault();
        computeEquals();
      } else if (e.key === '%') {
        e.preventDefault();
        handlePercent();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, inputDigit, chooseOperator, computeEquals, handlePercent, handleBackspace, onClose]);

  if (!open) return null;

  const btnBase =
    'h-11 rounded-xl text-sm font-bold transition-colors active:scale-95 flex items-center justify-center select-none';

  return (
    <div className="no-print fixed bottom-5 right-5 z-50 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden animate-modal-in">
      {/* Header */}
      <div className="px-4 py-2.5 bg-[#0F265C] text-white flex items-center justify-between">
        <div className="inline-flex items-center gap-2 text-xs font-bold">
          <Calculator className="w-4 h-4 text-sky-300" />
          FertiCare Calculator
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-white/75 hover:text-white rounded-lg"
          aria-label="Close calculator"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Screen */}
      <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-right">
        <div className="text-[11px] font-mono-num text-slate-400 h-4 truncate">{historyExpr}</div>
        <div className="text-2xl font-mono-num font-extrabold text-slate-900 dark:text-white truncate">
          {display}
        </div>
      </div>

      {/* Keypad */}
      <div className="p-3 grid grid-cols-4 gap-2">
        <button type="button" onClick={handleAllClear} className={`${btnBase} bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100`}>
          AC
        </button>
        <button type="button" onClick={handleClearEntry} className={`${btnBase} bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200`}>
          C
        </button>
        <button type="button" onClick={handlePercent} className={`${btnBase} bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200`}>
          %
        </button>
        <button type="button" onClick={() => chooseOperator('/')} className={`${btnBase} bg-sky-100 dark:bg-sky-950 text-[#132B67] dark:text-sky-300 hover:bg-sky-200`}>
          ÷
        </button>

        {['7', '8', '9'].map((d) => (
          <button key={d} type="button" onClick={() => inputDigit(d)} className={`${btnBase} bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white hover:bg-slate-100`}>
            {d}
          </button>
        ))}
        <button type="button" onClick={() => chooseOperator('*')} className={`${btnBase} bg-sky-100 dark:bg-sky-950 text-[#132B67] dark:text-sky-300 hover:bg-sky-200`}>
          ×
        </button>

        {['4', '5', '6'].map((d) => (
          <button key={d} type="button" onClick={() => inputDigit(d)} className={`${btnBase} bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white hover:bg-slate-100`}>
            {d}
          </button>
        ))}
        <button type="button" onClick={() => chooseOperator('-')} className={`${btnBase} bg-sky-100 dark:bg-sky-950 text-[#132B67] dark:text-sky-300 hover:bg-sky-200`}>
          −
        </button>

        {['1', '2', '3'].map((d) => (
          <button key={d} type="button" onClick={() => inputDigit(d)} className={`${btnBase} bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white hover:bg-slate-100`}>
            {d}
          </button>
        ))}
        <button type="button" onClick={() => chooseOperator('+')} className={`${btnBase} bg-sky-100 dark:bg-sky-950 text-[#132B67] dark:text-sky-300 hover:bg-sky-200`}>
          +
        </button>

        <button type="button" onClick={() => inputDigit('0')} className={`${btnBase} bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white hover:bg-slate-100`}>
          0
        </button>
        <button type="button" onClick={() => inputDigit('.')} className={`${btnBase} bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white hover:bg-slate-100`}>
          .
        </button>
        <button type="button" onClick={handleBackspace} className={`${btnBase} bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200`} aria-label="Backspace">
          <Delete className="w-4 h-4" />
        </button>
        <button type="button" onClick={computeEquals} className={`${btnBase} bg-[#DC2626] hover:bg-[#B91C1C] text-white`}>
          =
        </button>
      </div>
    </div>
  );
};
