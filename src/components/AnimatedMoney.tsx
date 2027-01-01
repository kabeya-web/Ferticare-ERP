import React, { useEffect, useRef, useState } from 'react';
import { formatMoney } from '../lib/format';

interface AnimatedMoneyProps {
  amount: number;
  currency?: string;
  durationMs?: number;
  className?: string;
}

/**
 * Smooth, clean numeric counter strictly for financial amounts.
 * - Animates ONLY when the actual numeric amount changes from its previous value.
 * - Never animates unchanged figures or re-renders.
 * - Short, refined ~380ms ease-out cubic transition with tabular-nums.
 * - Honors `prefers-reduced-motion: reduce`.
 */
export const AnimatedMoney: React.FC<AnimatedMoneyProps> = ({
  amount,
  currency = 'TZS',
  durationMs = 380,
  className = '',
}) => {
  const safeTarget = Number.isFinite(amount) ? amount : 0;
  const [displayValue, setDisplayValue] = useState<number>(safeTarget);
  const prevValueRef = useRef<number>(safeTarget);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const startVal = prevValueRef.current;
    if (startVal === safeTarget) {
      setDisplayValue(safeTarget);
      return;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced || durationMs <= 0) {
      prevValueRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }

    const startTime = performance.now();
    const diff = safeTarget - startVal;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Ease-out cubic for clean executive deceleration
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = startVal + diff * eased;

      if (progress < 1) {
        setDisplayValue(Math.round(current));
        rafRef.current = requestAnimationFrame(tick);
      } else {
        prevValueRef.current = safeTarget;
        setDisplayValue(safeTarget);
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      prevValueRef.current = safeTarget;
    };
  }, [safeTarget, durationMs]);

  return <span className={`tabular-nums ${className}`}>{formatMoney(displayValue, currency)}</span>;
};

const CURRENCY_STRING_RE = /^([A-Z]{2,4})\s+(-?[\d,]+(?:\.\d+)?)$/;

/**
 * Smart wrapper for pre-formatted KPI values (e.g. "TZS 1,450,000").
 * Animates ONLY financial currency figures when their numeric amount changes;
 * renders non-financial labels/counts statically without any animation.
 */
export const AnimatedFinancialValue: React.FC<{ value: string | number; className?: string }> = ({
  value,
  className = '',
}) => {
  if (typeof value === 'string') {
    const match = CURRENCY_STRING_RE.exec(value.trim());
    if (match) {
      const currency = match[1];
      const numeric = Number(match[2].replace(/,/g, ''));
      if (Number.isFinite(numeric)) {
        return <AnimatedMoney amount={numeric} currency={currency} className={className} />;
      }
    }
  }
  return <span className={className}>{value}</span>;
};
