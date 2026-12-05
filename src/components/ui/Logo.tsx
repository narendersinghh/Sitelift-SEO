import React, { useId } from 'react';

/**
 * Sitelift brand mark: "Peak".
 *
 * A rounded hexagon split by two chevron cuts into three rising layers: a deep
 * royal-blue base, a brighter blue middle and a yellow apex, the #1 position
 * a client site is lifted to. Every layer is folded down the centre line (a
 * lit left facet and a shaded right facet), which gives the stack its depth.
 *
 * Built on a 64-unit grid: hexagon circumradius 28 with 4-unit corner radii,
 * chevron cuts parallel to the top edges (30 degrees) and 6 units wide, so the
 * gaps stay at least 1px wide at 16px. The silhouette carries its own colour,
 * so it needs no tile and sits on both the dark sidebar and white surfaces.
 */

export const BRAND = {
  blue: '#101ec5',
  bright: '#3a4bff',
  navy: '#070b3a',
  yellow: '#f5d708',
  ink: '#0b0b12',
} as const;

/** Facet outlines: [left, right] per layer. The right side mirrors the left. */
const FACETS = {
  apex: [
    'M32 12L3.75 28.31V18A4 4 0 0 1 5.75 14.54L30 .54A4 4 0 0 1 32 0Z',
    'M32 12L60.25 28.31V18A4 4 0 0 0 58.25 14.54L34 .54A4 4 0 0 0 32 0Z',
  ],
  mid: [
    'M32 18L3.75 34.31V44.31L32 28Z',
    'M32 18L60.25 34.31V44.31L32 28Z',
  ],
  base: [
    'M32 34L5.49 49.3A4 4 0 0 0 5.75 49.46L30 63.46A4 4 0 0 0 32 64Z',
    'M32 34L58.51 49.3A4 4 0 0 1 58.25 49.46L34 63.46A4 4 0 0 1 32 64Z',
  ],
} as const;

/** Gradient stops per facet: [top, bottom], lit left / shaded right. */
const TONES = {
  apex: [['#fff06a', '#ffe02e'], ['#f5d708', '#e6c300']],
  mid: [['#7a89ff', '#5a6bff'], ['#3a4bff', '#2b3cec']],
  base: [['#2c3cf4', '#1a29d8'], ['#101ec5', '#0a1494']],
} as const;

/** Vertical span of each layer, used for the gradient vectors. */
const SPAN = { apex: [0, 30], mid: [18, 45], base: [34, 64] } as const;

type Layer = keyof typeof FACETS;
const LAYERS: Layer[] = ['base', 'mid', 'apex'];

interface LogoMarkProps {
  className?: string;
  /** Accessible name. When omitted the mark is decorative (aria-hidden). */
  title?: string;
}

export const LogoMark: React.FC<LogoMarkProps> = ({ className = 'w-9 h-9', title }) => {
  // Unique per instance: several marks can render on one page.
  const uid = 'sl' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return (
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
      <defs>
        {LAYERS.map((layer) =>
          TONES[layer].map(([top, bottom], side) => (
            <linearGradient
              key={`${layer}${side}`}
              id={`${uid}-${layer}${side}`}
              x1="0"
              y1={SPAN[layer][0]}
              x2="0"
              y2={SPAN[layer][1]}
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0" stopColor={top} />
              <stop offset="1" stopColor={bottom} />
            </linearGradient>
          )),
        )}
      </defs>
      {LAYERS.map((layer) =>
        FACETS[layer].map((d, side) => <path key={`${layer}${side}`} d={d} fill={`url(#${uid}-${layer}${side})`} />),
      )}
    </svg>
  );
};

/*
 * "Sitelift" set in Inter Tight ExtraBold, outlined, tracked to -0.025em.
 * The dot of the "i" in "lift" is replaced by an upward tick (see LIFT_TICK).
 * Units are font units (2048/em), baseline at y=0.
 */
const WORDMARK_PATH =
  'M663 20Q476 20 337 -36Q198 -93 120 -208Q43 -322 41 -496H385Q390 -425 424 -376Q459 -328 518 -303Q578 -278 658 -278Q731 -278 782 -298Q834 -318 862 -353Q890 -388 890 -434Q890 -476 864 -506Q838 -535 786 -558Q733 -580 651 -598L494 -634Q302 -678 191 -778Q80 -877 80 -1048Q80 -1186 155 -1290Q230 -1394 362 -1452Q493 -1510 663 -1510Q836 -1510 964 -1452Q1092 -1393 1162 -1288Q1232 -1182 1234 -1043H888Q882 -1123 824 -1168Q767 -1212 662 -1212Q592 -1212 546 -1194Q499 -1176 476 -1144Q452 -1112 452 -1072Q452 -1028 478 -997Q504 -966 554 -945Q603 -924 670 -909L797 -880Q907 -856 992 -816Q1077 -776 1136 -721Q1194 -666 1224 -594Q1254 -522 1254 -433Q1254 -291 1184 -190Q1113 -88 981 -34Q849 20 663 20ZM1328 0V-1118H1684V0ZM1505 -1246Q1430 -1246 1376 -1296Q1322 -1346 1322 -1417Q1322 -1488 1376 -1538Q1430 -1587 1505 -1587Q1581 -1587 1634 -1538Q1688 -1488 1688 -1417Q1688 -1346 1634 -1296Q1581 -1246 1505 -1246ZM2431 -1118V-855H1727V-1118ZM1874 -1384H2229V-352Q2229 -307 2251 -284Q2273 -262 2320 -262Q2338 -262 2361 -266Q2385 -270 2398 -274L2451 -16Q2391 1 2339 8Q2288 16 2238 16Q2060 16 1967 -68Q1874 -153 1874 -312ZM3016 21Q2840 21 2713 -48Q2586 -118 2519 -247Q2451 -376 2451 -555Q2451 -728 2519 -858Q2587 -987 2711 -1060Q2835 -1132 3003 -1132Q3122 -1132 3222 -1094Q3321 -1057 3394 -984Q3466 -912 3506 -806Q3545 -700 3545 -561V-473H2574V-678H3376L3210 -630Q3210 -707 3187 -762Q3164 -816 3119 -846Q3074 -876 3007 -876Q2940 -876 2894 -846Q2848 -816 2824 -762Q2800 -709 2800 -636V-489Q2800 -411 2828 -354Q2855 -297 2906 -266Q2956 -236 3022 -236Q3068 -236 3106 -249Q3144 -262 3171 -288Q3198 -313 3212 -349L3538 -340Q3518 -230 3450 -149Q3382 -68 3272 -24Q3162 21 3016 21ZM3972 -1490V0H3616V-1490ZM4089 0V-1118H4445V0ZM5202 -1118V-855H4485V-1118ZM4635 0V-1174Q4635 -1304 4683 -1390Q4731 -1475 4817 -1518Q4904 -1560 5018 -1560Q5092 -1560 5158 -1548Q5224 -1537 5255 -1528L5199 -1268Q5179 -1274 5151 -1278Q5124 -1283 5098 -1283Q5036 -1283 5012 -1255Q4989 -1227 4989 -1179V0ZM5897 -1118V-855H5193V-1118ZM5340 -1384H5695V-352Q5695 -307 5717 -284Q5739 -262 5786 -262Q5804 -262 5827 -266Q5851 -270 5864 -274L5917 -16Q5857 1 5805 8Q5754 16 5704 16Q5526 16 5433 -68Q5340 -153 5340 -312Z';

const WM = { width: 5958, top: 1700, bottom: 40 } as const;

/** Upward tick replacing the dot of the "i" in "lift", in font units. */
const LIFT_TICK = 'M4041 -1256L4266 -1666L4491 -1256Z';

interface WordmarkProps {
  className?: string;
  /** Text colour: 'light' for dark backgrounds, 'dark' for light backgrounds. */
  variant?: 'light' | 'dark';
  showTag?: boolean;
}

export const Wordmark: React.FC<WordmarkProps> = ({ className = '', variant = 'dark', showTag = true }) => {
  const light = variant === 'light';
  return (
    <span className={`inline-flex items-center gap-[0.4em] leading-none ${className}`}>
      <svg
        viewBox={`0 ${-WM.top} ${WM.width} ${WM.top + WM.bottom}`}
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="Sitelift"
        focusable="false"
        className={light ? 'text-white' : 'text-[#0b0b12]'}
        style={{ height: `${(WM.top + WM.bottom) / 2048}em`, width: `${WM.width / 2048}em`, overflow: 'visible' }}
      >
        <path d={WORDMARK_PATH} fill="currentColor" />
        <path
          d={LIFT_TICK}
          fill={light ? BRAND.yellow : BRAND.blue}
          stroke={light ? BRAND.yellow : BRAND.blue}
          strokeWidth="70"
          strokeLinejoin="round"
        />
      </svg>
      {showTag && (
        <span
          className={`font-heading font-extrabold text-[0.5em] tracking-[0.12em] leading-none px-[0.55em] py-[0.42em] rounded-[0.45em] ${
            light ? 'bg-[#f5d708] text-[#0b0b12]' : 'bg-[#0b0b12] text-[#f5d708]'
          }`}
        >
          SEO
        </span>
      )}
    </span>
  );
};

interface LogoProps {
  className?: string;
  /** Text colour: 'light' for dark backgrounds, 'dark' for light backgrounds. */
  variant?: 'light' | 'dark';
  showTag?: boolean;
  /** Size of the mark; defaults to 1.6em, a little over twice the wordmark's cap height. */
  markClassName?: string;
}

/** Mark + "Sitelift" wordmark with an optional "SEO" tag. Font size drives the lockup (e.g. `text-xl`). */
export const Logo: React.FC<LogoProps> = ({ className = 'text-lg', variant = 'dark', showTag = true, markClassName = 'w-[1.6em] h-[1.6em]' }) => (
  <span className={`inline-flex items-center gap-[0.5em] ${className}`} aria-label="Sitelift SEO" role="img">
    <LogoMark className={`${markClassName} shrink-0`} />
    <Wordmark variant={variant} showTag={showTag} />
  </span>
);
