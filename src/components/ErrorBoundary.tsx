import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  errorMessage: string;
  errorDetail: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '', errorDetail: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let message = error.message || 'An unexpected error occurred.';
    let detail = '';
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && typeof parsed === 'object' && 'operationType' in parsed) {
        message = `Database permission or connectivity issue during ${parsed.operationType} on ${parsed.path || 'record'}.`;
        detail = String(parsed.error || '');
      }
    } catch {
      // Standard error string
    }
    return { hasError: true, errorMessage: message, errorDetail: detail };
  }

  componentDidCatch(error: Error) {
    console.error('FertiCare ERP ErrorBoundary caught:', error);
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '', errorDetail: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-lg bg-red-50 text-red-600 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold text-slate-900">
                  Unable to complete this operation
                </h2>
                <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                  {this.state.errorMessage}
                </p>
                {this.state.errorDetail && (
                  <p className="text-xs font-mono-num text-slate-500 mt-3 p-3 bg-slate-50 border border-slate-200 rounded-lg break-words">
                    {this.state.errorDetail}
                  </p>
                )}
                <div className="mt-5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={this.handleReset}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#162C6B] hover:bg-[#0F265C] rounded-xl transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className="w-4 h-4" />
                    Return to Workspace
                  </button>
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Reload Page
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
