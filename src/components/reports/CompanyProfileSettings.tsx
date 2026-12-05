import React, { useRef, useState } from 'react';
import { Building2, Upload, X, Image as ImageIcon, FileText, AlertCircle } from 'lucide-react';
import { CompanyProfile } from '../../types';
import { safeLogoUrl, safeColor, tint } from './reportShared';

/** Max size of an uploaded logo once stored as a data URL (bytes of the data URL string). */
const MAX_LOGO_BYTES = 300 * 1024;
const RASTER = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('Could not read the file.'));
    r.readAsDataURL(blob);
  });

/** Downscale a raster logo so it fits in ~300 KB (logos are printed small anyway). */
const shrinkImage = async (dataUrl: string, type: string): Promise<string> => {
  const img = new Image();
  await new Promise<void>((res, rej) => {
    img.onload = () => res();
    img.onerror = () => rej(new Error('That file is not a readable image.'));
    img.src = dataUrl;
  });
  for (const maxW of [800, 600, 400, 300]) {
    const scale = Math.min(1, maxW / img.naturalWidth, (maxW / 2.5) / img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL(type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.88);
    if (out.length <= MAX_LOGO_BYTES) return out;
  }
  throw new Error('The logo is too large. Use an image under 300 KB (a PNG or SVG around 400×150 px works well).');
};

const input = 'w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-xs focus:bg-white focus:border-blue-500 focus:outline-none';
const labelCls = 'block text-slate-700 font-bold mb-1 text-xs';

export const CompanyProfileSettings: React.FC<{
  value: CompanyProfile;
  onChange: (next: CompanyProfile) => void;
}> = ({ value, onChange }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [logoError, setLogoError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof CompanyProfile>(k: K, v: CompanyProfile[K]) => onChange({ ...value, [k]: v });

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoError('');
    setBusy(true);
    try {
      if (!RASTER.includes(file.type) && file.type !== 'image/svg+xml') throw new Error('Upload a PNG, JPG, WebP, GIF or SVG image.');
      let url = await readAsDataUrl(file);
      if (url.length > MAX_LOGO_BYTES) {
        if (file.type === 'image/svg+xml') throw new Error('The SVG is larger than 300 KB. Simplify it or use a hosted logo URL.');
        url = await shrinkImage(url, file.type);
      }
      if (!safeLogoUrl(url)) throw new Error('That image format is not supported.');
      set('logoUrl', url);
    } catch (err: any) {
      setLogoError(err?.message || 'Could not use that image.');
    } finally {
      setBusy(false);
    }
  };

  const logo = safeLogoUrl(value.logoUrl);
  const isDataLogo = value.logoUrl.startsWith('data:');
  const color = safeColor(value.brandColor);
  const contact = [value.website, value.email, value.phone].map(s => s.trim()).filter(Boolean);
  const logoUrlInvalid = !!value.logoUrl.trim() && !logo;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
      <div className="xl:col-span-3 bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-4 shadow-xs min-w-0">
        <div>
          <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-600" />
            Company / Agency profile
          </div>
          <p className="text-xs text-slate-600 mt-1">
            Shown on the cover and footer of every monthly report you generate. Leave a field empty to hide it.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="cp-company-name" className={labelCls}>Company name</label>
            <input id="cp-company-name" className={input} value={value.name} onChange={e => set('name', e.target.value)} placeholder="Your agency name" maxLength={120} />
          </div>
          <div>
            <label htmlFor="cp-prepared-by-default" className={labelCls}>Prepared by (default)</label>
            <input id="cp-prepared-by-default" className={input} value={value.preparedBy} onChange={e => set('preparedBy', e.target.value)} placeholder="e.g. account manager name" maxLength={120} />
          </div>
        </div>

        <div>
          <label htmlFor="cp-logo" className={labelCls}>Logo</label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input id="cp-logo"
              className={`${input} min-w-0`}
              value={isDataLogo ? '' : value.logoUrl}
              onChange={e => set('logoUrl', e.target.value)}
              placeholder={isDataLogo ? 'Uploaded image in use' : 'https://… logo URL, or upload'}
            />
            <div className="flex gap-2 shrink-0">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
                className="px-3 py-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5 text-blue-600" />
                {busy ? 'Reading…' : 'Upload'}
              </button>
              {value.logoUrl && (
                <button
                  type="button"
                  onClick={() => set('logoUrl', '')}
                  className="px-3 py-2 bg-white hover:bg-rose-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-600 flex items-center gap-1.5"
                  title="Remove logo"
                >
                  <X className="w-3.5 h-3.5" />
                  Remove
                </button>
              )}
            </div>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" className="hidden" onChange={onFile} />
          </div>
          <p className="text-[11px] text-slate-500 mt-1">PNG, JPG, WebP, GIF or SVG. Uploads are stored inside the workspace (max ~300 KB; large images are scaled down).</p>
          {(logoError || logoUrlInvalid) && (
            <p className="text-[11px] text-rose-700 mt-1 flex items-center gap-1">
              <AlertCircle className="w-3 h-3 shrink-0" />
              {logoError || 'The logo URL must start with https:// or http://.'}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="cp-website" className={labelCls}>Website</label>
            <input id="cp-website" className={input} value={value.website} onChange={e => set('website', e.target.value)} placeholder="www.example.com" maxLength={200} />
          </div>
          <div>
            <label htmlFor="cp-email" className={labelCls}>Email</label>
            <input id="cp-email" className={input} type="email" value={value.email} onChange={e => set('email', e.target.value)} placeholder="hello@example.com" maxLength={200} />
          </div>
          <div>
            <label htmlFor="cp-phone" className={labelCls}>Phone</label>
            <input id="cp-phone" className={input} value={value.phone} onChange={e => set('phone', e.target.value)} placeholder="+1 555 0100" maxLength={60} />
          </div>
          <div>
            <label htmlFor="cp-brand-colour" className={labelCls}>Brand colour</label>
            <div className="flex gap-2">
              <input id="cp-brand-colour"
                type="color"
                value={color}
                onChange={e => set('brandColor', e.target.value)}
                className="w-11 h-9 shrink-0 bg-slate-50 border border-slate-300 rounded-xl cursor-pointer"
                aria-label="Pick brand colour"
              />
              <input className={`${input} font-mono`} value={value.brandColor} onChange={e => set('brandColor', e.target.value)} placeholder="#101ec5" maxLength={7} />
            </div>
          </div>
        </div>

        <div>
          <label htmlFor="cp-address" className={labelCls}>Address</label>
          <textarea id="cp-address" className={input} rows={2} value={value.address} onChange={e => set('address', e.target.value)} placeholder="Street, city, country" maxLength={300} />
        </div>

        <div>
          <label htmlFor="cp-report-footer-disclaimer" className={labelCls}>Report footer / disclaimer</label>
          <textarea id="cp-report-footer-disclaimer"
            className={input}
            rows={3}
            value={value.footerText}
            onChange={e => set('footerText', e.target.value)}
            placeholder="e.g. Confidential. Data from Google Search Console and Google Analytics 4; figures may differ slightly from the Google interfaces."
            maxLength={1000}
          />
        </div>
      </div>

      {/* Live preview of the report header */}
      <div className="xl:col-span-2 space-y-2 min-w-0">
        <div className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
          <FileText className="w-4 h-4" /> Report header preview
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="h-1.5" style={{ background: color }} />
          <div className="p-5 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                {logo ? (
                  <img src={logo} alt="" className="max-h-10 max-w-[160px] object-contain mb-1.5" />
                ) : (
                  <div className="w-10 h-10 rounded-lg bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center mb-1.5">
                    <ImageIcon className="w-4 h-4 text-slate-400" />
                  </div>
                )}
                <div className="text-xs font-bold text-slate-900 truncate">{value.name || 'Company name'}</div>
                {contact.length > 0 && <div className="text-[10px] text-slate-500 break-words">{contact.join(' · ')}</div>}
              </div>
              <span className="text-[10px] font-bold rounded-full px-2.5 py-1 whitespace-nowrap shrink-0" style={{ background: tint(color, 0.9), color }}>
                Month 2026
              </span>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-widest" style={{ color }}>Monthly SEO report</div>
              <div className="text-lg font-bold text-slate-900 font-heading leading-tight mt-1">SEO Performance Report</div>
              <div className="text-xs text-slate-600 font-semibold">Client website</div>
            </div>
            <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-[10px]">
              <div>
                <div className="uppercase tracking-wider font-bold text-slate-400">Prepared by</div>
                <div className="font-semibold text-slate-800 truncate">{[value.preparedBy, value.name].filter(Boolean).join(', ') || 'Not set'}</div>
              </div>
              <div>
                <div className="uppercase tracking-wider font-bold text-slate-400">Generated</div>
                <div className="font-semibold text-slate-800">{new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</div>
              </div>
            </div>
            {value.footerText.trim() && <div className="text-[10px] text-slate-500 border-t border-slate-100 pt-2 whitespace-pre-line break-words">{value.footerText}</div>}
          </div>
        </div>
        <p className="text-[11px] text-slate-500">Changes apply to all reports, including ones generated earlier. Click “Save Changes” to keep them.</p>
      </div>
    </div>
  );
};
