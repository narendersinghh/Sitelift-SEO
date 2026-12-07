import React from 'react';
import { AlertTriangle, RefreshCw, FileText, Check } from 'lucide-react';
import { reportException, isChunkLoadError, reloadForNewVersion } from '../../services/errorReporter';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** React key: change it (e.g. to the screen id) to reset the boundary. */
  key?: React.Key;
  /** Short name of the area for the message, e.g. "This screen". */
  label?: string;
  /** "page" = full-screen fallback (whole app), "view" = card inside the layout. */
  variant?: 'page' | 'view';
}

interface ErrorBoundaryState {
  error: Error | null;
  componentStack: string;
  reported: boolean;
  showDetails: boolean;
}

/**
 * Catches render errors so one broken screen does not take down the whole app.
 * Every caught error is sent to Logs → Errors automatically; "Report details" sends it again with the
 * full component stack (the server merges it into the same entry) and shows the details on screen.
 */
// The project has no @types/react, so give the class component base an explicit shape.
interface BoundaryBase {
  props: ErrorBoundaryProps;
  state: ErrorBoundaryState;
  setState(patch: Partial<ErrorBoundaryState>): void;
}
const BoundaryComponent = React.Component as unknown as new (props: ErrorBoundaryProps) => BoundaryBase;

export class ErrorBoundary extends BoundaryComponent {
  state: ErrorBoundaryState = { error: null, componentStack: '', reported: false, showDetails: false };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // the app was probably updated while this tab was open: load the new build instead of showing an error
    if (isChunkLoadError(error) && reloadForNewVersion()) return;
    const componentStack = (info?.componentStack || '').trim();
    this.setState({ componentStack });
    reportException(error, { detail: componentStack ? componentStack.split('\n').slice(0, 15).join('\n') : undefined });
  }

  private reset = () => this.setState({ error: null, componentStack: '', reported: false, showDetails: false });

  private reportDetails = () => {
    const { error, componentStack } = this.state;
    if (error) {
      reportException(error, { detail: componentStack, force: true });
    }
    this.setState({ reported: true, showDetails: true });
  };

  render() {
    const { error, componentStack, reported, showDetails } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkLoadError(error);
    const page = this.props.variant === 'page';
    const title = chunk ? 'This screen could not be loaded' : `${this.props.label || 'This screen'} ran into a problem`;
    const text = chunk
      ? 'Sitelift may have been updated, or the connection dropped while loading. Reload the page to get the latest version.'
      : 'The problem was recorded in Logs, Errors so it can be fixed. Reload the page, or open another screen from the menu.';

    const card = (
      <div role="alert" className="bg-white border border-rose-200 rounded-2xl p-6 shadow-xs max-w-xl w-full mx-auto space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900">{title}</h2>
            <p className="text-sm text-slate-600 mt-1">{text}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#101ec5] hover:bg-[#0c179c] text-white text-xs font-bold"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Reload
          </button>
          <button
            type="button"
            onClick={this.reportDetails}
            disabled={reported}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold disabled:opacity-70"
          >
            {reported ? <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" /> : <FileText className="w-3.5 h-3.5" aria-hidden="true" />}
            {reported ? 'Details reported' : 'Report details'}
          </button>
          {!page && (
            <button type="button" onClick={this.reset} className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100">
              Try again
            </button>
          )}
        </div>
        {showDetails && (
          <pre className="text-[12px] leading-relaxed bg-slate-50 border border-slate-200 rounded-xl p-3 max-h-60 overflow-auto whitespace-pre-wrap break-words text-slate-700">
            {String(error?.stack || error?.message || error)}
            {componentStack ? '\n\n' + componentStack : ''}
          </pre>
        )}
      </div>
    );
    if (page) {
      return <div className="min-h-screen flex items-center justify-center bg-[#f4f6fb] p-4">{card}</div>;
    }
    return <div className="py-8">{card}</div>;
  }
}
