import React from 'react';

interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  inverted?: boolean;
  showSubtitle?: boolean;
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  size = 'md',
  inverted = false,
  showSubtitle = false,
}) => {
  const iconBox =
    size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-11 h-11' : 'w-9 h-9';
  const titleText =
    size === 'sm' ? 'text-base' : size === 'lg' ? 'text-2xl' : 'text-lg';

  return (
    <div className="flex items-center gap-3 select-none">
      <div
        className={`${iconBox} rounded-xl flex items-center justify-center shrink-0 shadow-sm ${
          inverted
            ? 'bg-white/15 border border-white/25 text-white'
            : 'bg-gradient-to-br from-[#0F265C] to-[#1465A8] text-white'
        }`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 32 32" className="w-5 h-5" fill="none">
          <path
            d="M16 4C11.5 4 8 7.6 8 12.2C8 18.4 16 27 16 27C16 27 24 18.4 24 12.2C24 7.6 20.5 4 16 4Z"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <path
            d="M16 9V17M12 13H20"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <div className="min-w-0">
        <div
          className={`font-display font-extrabold tracking-tight leading-tight whitespace-nowrap ${titleText} ${
            inverted ? 'text-white' : 'text-[#0F265C] dark:text-white'
          }`}
        >
          FertiCare ERP
        </div>
        {showSubtitle && (
          <div
            className={`text-[11px] leading-tight mt-0.5 truncate ${
              inverted ? 'text-sky-200/80' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Business Management System Powered by KABEYA
          </div>
        )}
      </div>
    </div>
  );
};
