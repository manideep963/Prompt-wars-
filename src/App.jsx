import React, { Suspense, lazy, useCallback, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  LayoutDashboard,
  Lock,
  LogOut,
  Map as MapIcon,
  Package,
  Radio,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { INITIAL_ZONES, SECTOR_CONFIG } from './data/sampleData.js';
import { syncServerOperations } from './services/apiService.js';
import { useLiveTelemetry } from './hooks/useLiveTelemetry.js';
import { useEmergencyOperations } from './hooks/useEmergencyOperations.js';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import OperatorAuthModal from './components/OperatorAuthModal.jsx';
import OverviewSection from './components/OverviewSection.jsx';

const LiveOperationsSection = lazy(() => import('./components/LiveOperationsSection.jsx'));
const ResourcesSection = lazy(() => import('./components/ResourcesSection.jsx'));
const ActivityLogsPanel = lazy(() => import('./components/ActivityLogsPanel.jsx'));

const NAV_ITEMS = [
  { id: 'overview', label: 'OVERVIEW', icon: LayoutDashboard },
  { id: 'operations', label: 'LIVE OPERATIONS', icon: MapIcon },
  { id: 'resources', label: 'RESOURCES', icon: Package },
  { id: 'activity', label: 'ACTIVITY LOG', icon: Activity },
];

const MAX_ACTIVITY_LOGS = 150;

function TabLoadingFallback({ label }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-xl border border-slate-800/90 bg-[#0b1220] p-8 text-center text-xs text-slate-300"
    >
      Loading {label}...
    </div>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState('overview');
  const [activeEmergency, setActiveEmergency] = useState(null);
  const [zones, setZones] = useState(INITIAL_ZONES);
  const [disasterAssessment, setDisasterAssessment] = useState(null);
  const [logs, setLogs] = useState([]);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const simulationActive = Boolean(activeEmergency?.isSimulated);
  const targetLat = activeEmergency?.latitude ?? SECTOR_CONFIG.center.lat;
  const targetLng = activeEmergency?.longitude ?? SECTOR_CONFIG.center.lng;
  const targetLocationName = activeEmergency?.locationName ?? SECTOR_CONFIG.name;

  const appendLogs = useCallback((newEntries) => {
    setLogs((prev) => {
      const seenIds = new Set(prev.map((item) => item.id));
      const uniqueNew = [];
      for (const entry of newEntries.slice().reverse()) {
        if (!seenIds.has(entry.id)) {
          seenIds.add(entry.id);
          uniqueNew.push(entry);
        }
      }
      return [...uniqueNew, ...prev].slice(0, MAX_ACTIVITY_LOGS);
    });
  }, []);

  const telemetry = useLiveTelemetry({
    targetLat,
    targetLng,
    targetLocationName,
    zones,
    simulationActive,
    onZonesUpdated: setZones,
    onAssessmentUpdated: setDisasterAssessment,
    onAppendLogs: appendLogs,
  });

  const requireCommanderSession = useCallback(() => {
    if (telemetry.authSession.authenticated) return true;
    setAuthModalOpen(true);
    return false;
  }, [telemetry.authSession.authenticated]);

  const ops = useEmergencyOperations({
    telemetry,
    requireCommanderSession,
    onRequireAuthModal: () => setAuthModalOpen(true),
    appendLogs,
    zones,
    setZones,
    setDisasterAssessment,
    disasterAssessment,
    activeEmergency,
    setActiveEmergency,
  });

  const handleOperatorLogin = async (username, passcode) => {
    const res = await telemetry.signInOperator(username, passcode);
    if (res.ok) {
      ops.setApprovalError('');
      await syncServerOperations({
        suppliers: ops.suppliers,
        vehicles: ops.vehicles,
        requests: ops.requests,
        deliveries: ops.deliveries,
        emergencyActive: simulationActive,
      });
    }
    return res;
  };

  const handleActivateWithFeedback = async () => {
    if (!telemetry.authSession.authenticated) {
      ops.setApprovalError('Commander sign-in required to activate the flood emergency scenario.');
      setAuthModalOpen(true);
      return;
    }
    await ops.handleActivateFloodEmergency();
  };

  return (
    <div className="min-h-screen bg-[#060a12] text-slate-100 flex flex-col">
      {/* WCAG 2.2 Bypass Blocks Skip Link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-cyan-400 focus:px-3 focus:py-2 focus:text-xs focus:font-bold focus:text-slate-950"
      >
        Skip to main content
      </a>

      {/* Live region for screen-reader state updates */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {ops.statusAnnouncement}
      </div>

      {/* Top Header + Simplified 4-Tab Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#080e1a]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-500/40 bg-cyan-500/15 text-cyan-300">
              <Radio className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-bold tracking-wider text-white sm:text-lg">
                  RELIEFGRID AI
                </h1>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    simulationActive
                      ? 'border-red-500/40 bg-red-500/15 text-red-300'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  {simulationActive ? 'SIMULATED FLOOD ACTIVE' : 'MONITORING'}
                </span>
              </div>
              <p className="text-xs text-slate-300">
                Autonomous Emergency Response &amp; Relief Logistics
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {telemetry.authSession.authenticated ? (
              <button
                type="button"
                onClick={telemetry.signOutOperator}
                title={`Signed in as ${telemetry.authSession.operator?.username || 'commander'} — click to sign out`}
                aria-label={`Signed in as ${telemetry.authSession.operator?.username || 'commander'}. Sign out`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{telemetry.authSession.operator?.username || 'commander'}</span>
                <LogOut className="h-3 w-3 opacity-80" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Commander Sign In
              </button>
            )}

            {simulationActive && (
              <button
                type="button"
                onClick={ops.handleResetSimulation}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset Simulation
              </button>
            )}

            <button
              type="button"
              onClick={handleActivateWithFeedback}
              disabled={ops.orchestrating}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold uppercase tracking-wider shadow-lg transition disabled:opacity-60 ${
                simulationActive
                  ? 'border border-amber-500/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                  : 'bg-red-600 text-white shadow-red-600/25 hover:bg-red-500'
              }`}
            >
              <AlertOctagon className="h-4 w-4" aria-hidden="true" />
              {ops.orchestrating
                ? 'Coordinating...'
                : simulationActive
                  ? 'Re-Run Flood Emergency'
                  : 'Activate Flood Emergency'}
            </button>
          </div>
        </div>

        {/* 4 Simplified Primary Navigation Tabs with keyboard arrow support */}
        <nav aria-label="Primary Navigation" className="border-t border-slate-800/70 bg-[#070c16]">
          <div
            role="tablist"
            aria-label="Dashboard sections"
            className="mx-auto flex max-w-[1600px] flex-wrap gap-1 px-4 py-1.5"
          >
            {NAV_ITEMS.map((item, idx) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  id={`nav-tab-${item.id}`}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`nav-panel-${item.id}`}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => setActiveTab(item.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight') {
                      const next = NAV_ITEMS[(idx + 1) % NAV_ITEMS.length];
                      setActiveTab(next.id);
                      document.getElementById(`nav-tab-${next.id}`)?.focus();
                    } else if (e.key === 'ArrowLeft') {
                      const prev = NAV_ITEMS[(idx - 1 + NAV_ITEMS.length) % NAV_ITEMS.length];
                      setActiveTab(prev.id);
                      document.getElementById(`nav-tab-${prev.id}`)?.focus();
                    }
                  }}
                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold tracking-wide transition ${
                    isActive
                      ? 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                      : 'border border-transparent text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{item.label}</span>
                  {item.id === 'operations' &&
                    (ops.metrics.pendingApprovalCount > 0 || ops.metrics.blockedCount > 0) && (
                      <span
                        aria-label={`${ops.metrics.pendingApprovalCount + ops.metrics.blockedCount} pending actions`}
                        className="rounded-full bg-amber-500/25 px-1.5 py-0.5 font-mono text-[10px] text-amber-200"
                      >
                        {ops.metrics.pendingApprovalCount + ops.metrics.blockedCount}
                      </span>
                    )}
                </button>
              );
            })}
          </div>
        </nav>

        {simulationActive && (
          <div className="border-t border-red-500/30 bg-red-950/35 px-4 py-1.5 text-center text-xs text-red-200">
            <strong>SIMULATED EMERGENCY ACTIVE:</strong> Flood hazard zones and emergency requests
            are simulated. Weather observations (Open-Meteo) and external alerts (NDMA SACHET /
            GDACS) are live.
          </div>
        )}
      </header>

      {/* Main Content Landmark */}
      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[1600px] flex-1 p-4 lg:p-5">
        <ErrorBoundary fallbackTitle="Dashboard section failed to load">
          {activeTab === 'overview' && (
            <div id="nav-panel-overview" role="tabpanel" aria-labelledby="nav-tab-overview">
              <OverviewSection
                activeEmergency={activeEmergency}
                simulationActive={simulationActive}
                disasterAssessment={disasterAssessment}
                weather={telemetry.weather}
                weatherLoading={telemetry.weatherLoading}
                weatherError={telemetry.weatherError}
                onRefreshWeather={() => telemetry.refreshWeather({ forceRefresh: true })}
                metrics={ops.metrics}
                attentionItems={ops.attentionItems}
                onNavigate={setActiveTab}
                onActivateFlood={handleActivateWithFeedback}
                orchestrating={ops.orchestrating}
              />
            </div>
          )}

          {activeTab === 'operations' && (
            <div id="nav-panel-operations" role="tabpanel" aria-labelledby="nav-tab-operations">
              <Suspense fallback={<TabLoadingFallback label="Live Operations & Map" />}>
                <LiveOperationsSection
                  workflowSteps={ops.workflowSteps}
                  zones={zones}
                  suppliers={ops.suppliers}
                  reliefCentres={ops.reliefCentres}
                  vehicles={ops.vehicles}
                  deliveries={ops.deliveries}
                  osmFacilities={telemetry.facilitiesData.facilities || []}
                  simulationActive={simulationActive}
                  selectedMapEntity={ops.selectedMapEntity}
                  onSelectMapEntity={ops.setSelectedMapEntity}
                  onAdvanceDelivery={ops.handleAdvanceDelivery}
                  onRetryRoute={ops.handleRetryRoute}
                  onApproveDelivery={ops.handleApproveDelivery}
                  onRejectDelivery={ops.handleRejectDelivery}
                  onApproveAllDeliveries={ops.handleApproveAllDeliveries}
                  onRunAutoTransit={ops.handleRunAutoTransit}
                  autoTransitRunning={ops.autoTransitRunning}
                  autoTransitProgress={ops.autoTransitProgress}
                  autoTransitSummary={ops.autoTransitSummary}
                  retryingDeliveryId={ops.retryingDeliveryId}
                  simulatedTransit={ops.simulatedTransit}
                  onToggleSimulatedTransit={() => ops.setSimulatedTransit((v) => !v)}
                  approvalError={ops.approvalError}
                  pendingApprovalCount={ops.metrics.pendingApprovalCount}
                  blockedCount={ops.metrics.blockedCount}
                  aiBrief={ops.aiBrief}
                  alertsData={telemetry.alertsData}
                  alertsLoading={telemetry.alertsLoading}
                  onRefreshAlerts={telemetry.refreshAlerts}
                  facilitiesData={telemetry.facilitiesData}
                  facilitiesLoading={telemetry.facilitiesLoading}
                  onRefreshFacilities={telemetry.refreshFacilities}
                  weather={telemetry.weather}
                  weatherLoading={telemetry.weatherLoading}
                  weatherError={telemetry.weatherError}
                  onRefreshWeather={() => telemetry.refreshWeather({ forceRefresh: true })}
                  onReRunCoordination={() => ops.executeOrchestration()}
                  orchestrating={ops.orchestrating}
                />
              </Suspense>
            </div>
          )}

          {activeTab === 'resources' && (
            <div id="nav-panel-resources" role="tabpanel" aria-labelledby="nav-tab-resources">
              <Suspense fallback={<TabLoadingFallback label="Resources & Fleet" />}>
                <ResourcesSection
                  suppliers={ops.suppliers}
                  vehicles={ops.vehicles}
                  requests={ops.requests}
                  reliefCentres={ops.reliefCentres}
                  onRestockSupplier={ops.handleRestockSupplier}
                  onToggleVehicleMaintenance={ops.handleToggleVehicleMaintenance}
                  onAddRequest={ops.handleAddRequest}
                  onRunCoordinator={() => ops.executeOrchestration()}
                  orchestrating={ops.orchestrating}
                />
              </Suspense>
            </div>
          )}

          {activeTab === 'activity' && (
            <div id="nav-panel-activity" role="tabpanel" aria-labelledby="nav-tab-activity">
              <Suspense fallback={<TabLoadingFallback label="Activity Log" />}>
                <ActivityLogsPanel
                  logs={logs}
                  apiStatus={telemetry.apiStatus}
                  weatherSource={telemetry.weather.source}
                  alertsData={telemetry.alertsData}
                  facilitiesData={telemetry.facilitiesData}
                />
              </Suspense>
            </div>
          )}
        </ErrorBoundary>
      </main>

      <footer className="border-t border-slate-800/80 bg-[#070c16] px-4 py-3 text-center text-[11px] text-slate-400">
        RELIEFGRID AI · Multi-Modal Emergency Logistics Platform · Weather by Open-Meteo.com · Road
        geometry via OSRM &amp; Valhalla · Simulated transit &amp; water/air corridors require human
        commander approval before dispatch.
      </footer>

      <OperatorAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onLogin={handleOperatorLogin}
        usingDefaultPasscode={telemetry.authSession.usingDefaultPasscode}
      />
    </div>
  );
}
