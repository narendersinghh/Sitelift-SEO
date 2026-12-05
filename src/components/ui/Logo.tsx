import React from 'react';

/**
 * Sitelift brand mark.
 *
 * Concept: a geometric "S" drawn as a single route that enters from below the
 * tile (deep in the search results), climbs through two bowls and lands just
 * under a yellow dot: the #1 position. The royal-blue tile reads on both the
 * dark sidebar and white surfaces, so one mark works everywhere.
 *
 * Built on a 64-unit grid: strokes are 8 units and the bars sit on multiples
 * of 4, so at 16px every horizontal edge lands on a whole pixel.
 */

export const BRAND = {
  blue: '#101ec5',
  yellow: '#f5d708',
  ink: '#0a0b10',
} as const;

interface LogoMarkProps {
  className?: string;
  /** Accessible name. When omitted the mark is decorative (aria-hidden). */
  title?: string;
}

export const LogoMark: React.FC<LogoMarkProps> = ({ className = 'w-9 h-9', title }) => (
  <svg
    viewBox="0 0 64 64"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    role={title ? 'img' : undefined}
    aria-label={title}
    aria-hidden={title ? undefined : true}
    focusable="false"
  >
    {title && <title>{title}</title>}
    <rect width="64" height="64" rx="15" fill={BRAND.blue} />
    {/* Lower bar bleeds off the left edge, following the tile's corner */}
    <path d="M0 48H36V56H1.734A15 15 0 0 1 0 49Z" fill="#fff" />
    <path
      d="M36 52a8 8 0 0 0 0-16H27a8 8 0 0 1 0-16h7"
      fill="none"
      stroke="#fff"
      strokeWidth="8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="49" cy="13" r="6.5" fill={BRAND.yellow} />
  </svg>
);

interface WordmarkProps {
  className?: string;
  /** Text colour: 'light' for dark backgrounds, 'dark' for light backgrounds. */
  variant?: 'light' | 'dark';
  showTag?: boolean;
}

export const Wordmark: React.FC<WordmarkProps> = ({ className = '', variant = 'dark', showTag = true }) => (
  <span className={`inline-flex items-center gap-1.5 leading-none ${className}`}>
    <span
      className={`font-heading font-extrabold tracking-[-0.03em] ${variant === 'light' ? 'text-white' : 'text-[#0a0b10]'}`}
    >
      Sitelift
    </span>
    {showTag && (
      <span
        className="font-heading font-bold text-[0.55em] tracking-[0.08em] leading-none px-[0.45em] py-[0.3em] rounded-[0.35em] bg-[#f5d708] text-[#0a0b10] translate-y-[-0.05em]"
      >
        SEO
      </span>
    )}
  </span>
);

interface LogoProps {
  className?: string;
  /** Text colour: 'light' for dark backgrounds, 'dark' for light backgrounds. */
  variant?: 'light' | 'dark';
  showTag?: boolean;
  /** Size of the mark; defaults to roughly 1.6x the wordmark's cap height. */
  markClassName?: string;
}

/** Mark + "Sitelift" wordmark with an optional "SEO" tag. Font size drives the lockup (e.g. `text-xl`). */
export const Logo: React.FC<LogoProps> = ({ className = 'text-lg', variant = 'dark', showTag = true, markClassName = 'w-[1.75em] h-[1.75em]' }) => (
  <span className={`inline-flex items-center gap-[0.5em] ${className}`} aria-label="Sitelift SEO" role="img">
    <LogoMark className={`${markClassName} shrink-0`} />
    <Wordmark variant={variant} showTag={showTag} />
  </span>
);
