import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering failure.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <section
          role="alert"
          aria-label="Section error recovery"
          className="rounded-xl border border-red-500/40 bg-[#0b1220] p-6 text-center"
        >
          <AlertTriangle className="mx-auto h-6 w-6 text-red-400" aria-hidden="true" />
          <h2 className="mt-2 text-sm font-semibold text-white">
            {this.props.fallbackTitle || 'Component failed to render'}
          </h2>
          <p className="mt-1 text-xs text-slate-300">{this.state.errorMessage}</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, errorMessage: '' })}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:border-cyan-400"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry Section
          </button>
        </section>
      );
    }

    return this.props.children;
  }
}
