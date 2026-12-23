import React, { useMemo } from 'react';
import { deviceArt, spotArt } from './art';
import type { SpotName } from './art';

/** Drawn picture (our own SVG text, no user content except escaped image addresses). */
export const Spot: React.FC<{ name: SpotName; className?: string }> = ({ name, className = '' }) => {
  const html = useMemo(() => spotArt(name), [name]);
  return <div className={`[&>svg]:w-full [&>svg]:h-auto [&>svg]:block ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
};

/** Laptop and phone with the website's screenshots, or drawn pages when an audit has none. */
export const Devices: React.FC<{ desktop?: string | null; mobile?: string | null; className?: string }> = ({ desktop, mobile, className = '' }) => {
  const html = useMemo(() => deviceArt({ desktop, mobile }), [desktop, mobile]);
  return <div className={`[&>svg]:w-full [&>svg]:h-auto [&>svg]:block ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
};
