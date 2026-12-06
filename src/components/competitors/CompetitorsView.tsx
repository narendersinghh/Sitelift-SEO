import React from 'react';
import { Website } from '../../types';

/** Placeholder screen; replaced by the full module. */
export const CompetitorsView: React.FC<{ website: Website }> = ({ website }) => (
  <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs text-sm text-slate-600">Competitor analysis for {website.name} is being set up.</div>
);
