import React, { useLayoutEffect, useRef, useState } from 'react';
import { CompanyProfile, MonthlyReport, ReportDesign, Website } from '../../../types';
import { Modal } from '../../ui/Modal';
import { ReportViewer } from '../ReportViewer';

interface PreviewProps {
  report: MonthlyReport;
  website: Website;
  company: CompanyProfile;
  designs: ReportDesign[];
}

/** Width the report is laid out at before it is scaled down to the preview column. */
const BASE_WIDTH = 920;

/**
 * The report laid out at a desktop width and scaled to fit its column (read-only, not focusable).
 * Updates live as the draft changes.
 */
export const ScaledPreview: React.FC<PreviewProps> = ({ report, website, company, designs }) => {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const [height, setHeight] = useState(0);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const measure = () => {
      const s = Math.min(1, outer.clientWidth / BASE_WIDTH) || 0.5;
      setScale(s);
      setHeight(inner.scrollHeight * s);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(outer);
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={outerRef} className="relative overflow-hidden w-full" style={{ height }} data-testid="live-preview">
      <div ref={innerRef} inert style={{ width: BASE_WIDTH, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
        <ReportViewer report={report} website={website} company={company} designs={designs} />
      </div>
    </div>
  );
};

/** Full-size read-only preview in a dialog (phones and tablets, where there is no preview column). */
export const PreviewDialog: React.FC<PreviewProps & { onClose: () => void }> = ({ onClose, ...p }) => (
  <Modal
    onClose={onClose}
    ariaLabel="Report preview"
    className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-5xl"
    bodyClassName="p-0"
    closeButtonClassName="top-2 right-2"
  >
    <ReportViewer {...p} />
  </Modal>
);
