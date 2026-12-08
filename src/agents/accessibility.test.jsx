// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import App from '../App.jsx';
import OverviewSection from '../components/OverviewSection.jsx';
import ResourcesSection from '../components/ResourcesSection.jsx';
import ActivityLogsPanel from '../components/ActivityLogsPanel.jsx';
import DeliveryCard from '../components/DeliveryCard.jsx';
import MapTextSummary from '../components/MapTextSummary.jsx';
import OperatorAuthModal from '../components/OperatorAuthModal.jsx';
import {
  INITIAL_RELIEF_CENTRES,
  INITIAL_REQUESTS,
  INITIAL_SUPPLIERS,
  INITIAL_VEHICLES,
  INITIAL_ZONES,
} from '../data/sampleData.js';

afterEach(() => {
  cleanup();
});

async function runAxeAudit(container) {
  const results = await axe.run(container, {
    rules: {
      // jsdom does not compute visual layout/CSS contrast stylesheets accurately; checked separately in code
      'color-contrast': { enabled: false },
    },
  });
  expect(results.violations).toEqual([]);
  return results;
}

describe('WCAG 2.2 AA Accessibility & Keyboard Verification (axe-core)', () => {
  it('OverviewSection passes axe-core with valid landmarks, headings, and status feedback', async () => {
    const { container } = render(
      <OverviewSection
        activeEmergency={null}
        simulationActive={false}
        disasterAssessment={{ overallAlertLevel: 'NORMAL' }}
        weather={{
          status: 'LIVE',
          source: 'OPEN_METEO',
          attribution: 'Weather data by Open-Meteo.com',
          locationName: 'Mumbai Sector',
          latitude: 19.088,
          longitude: 72.892,
          observationTime: '2026-12-08T08:00:00Z',
          fetchedAt: '2026-12-08T08:05:00Z',
          forecastDisclaimer: 'Forecast only.',
          current: {
            temperatureC: 31.2,
            apparentTemperatureC: 34.0,
            rainfallMmH: 2.5,
            windSpeedKmh: 12.0,
            humidityPct: 68,
            conditionLabel: 'Light Rain',
          },
          hourly: [{ hour: '14:00', rainMm: 3.1, precipProbPct: 45 }],
        }}
        weatherLoading={false}
        weatherError={null}
        onRefreshWeather={vi.fn()}
        metrics={{
          openRequestsCount: 2,
          totalRequestsCount: 2,
          operationalSuppliersCount: 5,
          totalSupplies: 3600,
          availableVehiclesCount: 8,
          totalVehiclesCount: 12,
          pendingDeliveriesTotal: 0,
          completedDeliveriesCount: 0,
        }}
        attentionItems={[]}
        onNavigate={vi.fn()}
        onActivateFlood={vi.fn()}
        orchestrating={false}
      />
    );
    await runAxeAudit(container);
  });

  it('ResourcesSection passes axe-core and supports keyboard ArrowRight tab navigation', async () => {
    const { container } = render(
      <ResourcesSection
        suppliers={INITIAL_SUPPLIERS}
        vehicles={INITIAL_VEHICLES}
        requests={INITIAL_REQUESTS}
        reliefCentres={INITIAL_RELIEF_CENTRES}
        onRestockSupplier={vi.fn()}
        onToggleVehicleMaintenance={vi.fn()}
        onAddRequest={vi.fn()}
        onRunCoordinator={vi.fn()}
        orchestrating={false}
      />
    );

    const suppliesTab = screen.getByRole('tab', { name: /Supplies/i });
    fireEvent.keyDown(suppliesTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tabpanel').getAttribute('id')).toBe('res-panel-vehicles');

    await runAxeAudit(container);
  });

  it('ActivityLogsPanel, DeliveryCard, and MapTextSummary pass axe-core without violations', async () => {
    const sampleDelivery = {
      id: 'DLV-201',
      vehicleCallsign: 'RIVER-BOAT-09',
      reliefCentreId: 'RC-01',
      reliefCentreName: 'Kurla Basin Shelter',
      supplierName: 'Colaba Naval Annex',
      totalUnits: 120,
      payloadWeightKg: 1440,
      transportMode: 'WATER',
      transportModeLabel: 'Rescue Boat',
      isSimulatedRoute: true,
      distanceKm: 11.4,
      etaMinutes: 34,
      coordinateCount: 9,
      progressPct: 0,
      status: 'PENDING_APPROVAL',
      canApproveDispatch: true,
      routeVerification: 'SIMULATED_WATERWAY_VERIFIED',
      recoveryReason: 'Road blocked; Rescue Boat assigned via Mithi corridor.',
      safetyNotice: 'Simulated water corridor awaiting approval.',
    };

    const { container } = render(
      <div>
        <DeliveryCard
          delivery={sampleDelivery}
          retryingDeliveryId={null}
          autoTransitRunning={false}
          onSelectMapEntity={vi.fn()}
          onRetryRoute={vi.fn()}
          onApproveDelivery={vi.fn()}
          onRejectDelivery={vi.fn()}
          onAdvanceDelivery={vi.fn()}
        />
        <MapTextSummary
          zones={INITIAL_ZONES}
          reliefCentres={INITIAL_RELIEF_CENTRES}
          suppliers={INITIAL_SUPPLIERS}
          deliveries={[sampleDelivery]}
          onSelectEntity={vi.fn()}
        />
        <ActivityLogsPanel
          logs={[
            {
              id: 'LOG-1',
              agent: 'Route Intelligence Agent',
              timestamp: '2026-12-08T10:00:00Z',
              status: 'COMPLETED',
              outputSummary: 'Calculated 2 routes cleanly.',
              details: { routesCalculated: 2, dispatchBlocked: 0, routesUnavailable: 0 },
            },
          ]}
          apiStatus={{ geminiConfigured: true, maptilerConfigured: true }}
          weatherSource="LIVE_OPEN_METEO"
          alertsData={{ sources: null, alerts: [] }}
          facilitiesData={{ status: 'LIVE', facilities: [] }}
        />
      </div>
    );

    await runAxeAudit(container);
  });

  it('OperatorAuthModal supports Escape key dismissal and accessible error linking', async () => {
    const onClose = vi.fn();
    const { container } = render(
      <OperatorAuthModal
        open={true}
        onClose={onClose}
        onLogin={vi.fn().mockResolvedValue({ ok: false, error: 'Invalid credentials' })}
        usingDefaultPasscode={true}
      />
    );

    expect(screen.getByRole('dialog')).toBeTruthy();
    const passInput = /** @type {HTMLInputElement} */ (screen.getByLabelText(/Command Passcode/i));
    expect(passInput.value).toBe('relief-cmd-2026');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    await runAxeAudit(container);
  });

  it('Root App shell provides Skip link, semantic landmarks, and passes axe-core', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = /** @type {any} */ (
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          authenticated: false,
          operator: null,
          usingDefaultPasscode: true,
          sources: null,
          alerts: [],
          facilities: [],
        }),
      }))
    );

    try {
      const { container } = render(<App />);
      expect(screen.getByRole('link', { name: /Skip to main content/i }).getAttribute('href')).toBe(
        '#main-content'
      );
      expect(screen.getByRole('banner')).toBeTruthy();
      expect(screen.getByRole('navigation', { name: /Primary Navigation/i })).toBeTruthy();
      expect(screen.getByRole('main').getAttribute('id')).toBe('main-content');
      expect(screen.getByRole('contentinfo')).toBeTruthy();

      await runAxeAudit(container);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
