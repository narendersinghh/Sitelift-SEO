import React, { useEffect, useMemo, useRef, useState } from 'react';
import { deviceArt, SCREEN, spotArt } from './art';
import type { SpotName } from './art';

/** Drawn picture (our own SVG text, no user content except escaped image addresses). */
export const Spot: React.FC<{ name: SpotName; className?: string }> = ({ name, className = '' }) => {
  const html = useMemo(() => spotArt(name), [name]);
  return <div className={`[&>svg]:w-full [&>svg]:h-auto [&>svg]:block ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
};

const pct = (n: number, of: number) => `${(n / of) * 100}%`;

/** The saved homepage in one of the screens: a real page at 1280 or 390 pixels, scaled down. Closed off by the server (no scripts, no clicks). */
const Page: React.FC<{ url: string; device: 'desktop' | 'mobile' }> = ({ url, device }) => {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const o = new ResizeObserver(() => setWidth(el.clientWidth));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const [x, y, w, h] = SCREEN[device];
  const [W, H] = SCREEN.box;
  const view = device === 'desktop' ? 1280 : 390;
  return (
    <div
      ref={box}
      className={`absolute overflow-hidden bg-white pointer-events-none transition-opacity duration-300 ${ready ? 'opacity-100' : 'opacity-0'}`}
      style={{ left: pct(x, W), top: pct(y, H), width: pct(w, W), height: pct(h, H), borderRadius: device === 'desktop' ? '4px' : `${width * 0.12}px` }}
    >
      {width > 0 && (
        <iframe
          src={url}
          sandbox=""
          tabIndex={-1}
          aria-hidden="true"
          title=""
          referrerPolicy="no-referrer"
          onLoad={() => setReady(true)}
          style={{ width: view, height: Math.ceil((view * h) / w), transform: `scale(${width / view})`, transformOrigin: '0 0', border: 0, display: 'block' }}
        />
      )}
    </div>
  );
};

const Art: React.FC<{ html: string; className?: string }> = ({ html, className = '' }) => <div className={`[&>svg]:w-full [&>svg]:h-auto [&>svg]:block ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;

/** Laptop and phone with the website's screenshots; without one the homepage kept with the audit (`page`), else a drawn page. */
export const Devices: React.FC<{ desktop?: string | null; mobile?: string | null; page?: string | null; className?: string }> = ({ desktop, mobile, page, className = '' }) => {
  const live = !!page && (!desktop || !mobile);
  const html = useMemo(() => (live ? [deviceArt({ desktop, part: 'laptop' }), deviceArt({ mobile, part: 'phone' })] : [deviceArt({ desktop, mobile })]), [desktop, mobile, live]);
  if (!live) return <Art html={html[0]} className={className} />;
  return (
    <div className={`relative ${className}`} data-page-preview>
      <Art html={html[0]} />
      {!desktop && <Page key={page + 'd'} url={page!} device="desktop" />}
      <Art html={html[1]} className="absolute inset-0" />
      {!mobile && <Page key={page + 'm'} url={page!} device="mobile" />}
    </div>
  );
};
