import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Map as MapLibreMap, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Compass,
  Layers,
  MapPin,
  Navigation,
  Package,
  RefreshCw,
  ShieldAlert,
  Truck,
  X,
} from 'lucide-react';
import { SECTOR_CONFIG } from '../data/sampleData.js';
import { circlePolygonCoordinates, interpolateAlongWaypoints } from '../utils/geo.js';
import { isActiveTransitStatus } from '../agents/transitWorkflow.js';

const RISK_STYLE = {
  CRITICAL: {
    fill: '#ef4444',
    fillOpacity: 0.22,
    stroke: '#ef4444',
    badge: 'text-red-300 bg-red-500/20 border-red-500/40',
  },
  WARNING: {
    fill: '#f59e0b',
    fillOpacity: 0.18,
    stroke: '#f59e0b',
    badge: 'text-amber-300 bg-amber-500/20 border-amber-500/40',
  },
  WATCH: {
    fill: '#38bdf8',
    fillOpacity: 0.12,
    stroke: '#38bdf8',
    badge: 'text-sky-300 bg-sky-500/20 border-sky-500/40',
  },
  NORMAL: {
    fill: '#10b981',
    fillOpacity: 0.06,
    stroke: '#10b981',
    badge: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30',
  },
};

export default function InteractiveMap({
  zones,
  suppliers,
  reliefCentres,
  vehicles,
  deliveries,
  osmFacilities = [],
  simulationActive,
  selectedEntity,
  onSelectEntity,
  onAdvanceDelivery,
  onRetryRoute,
  onApproveDelivery,
}) {
  const maptilerKey = import.meta.env.VITE_MAPTILER_API_KEY?.trim();
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapError, setMapError] = useState(
    maptilerKey ? null : 'VITE_MAPTILER_API_KEY is not configured.'
  );

  const [layers, setLayers] = useState({
    zones: true,
    suppliers: true,
    centres: true,
    vehicles: true,
    routes: true,
    facilities: true,
  });

  const activeDeliveryByVehicle = useMemo(() => {
    const map = new Map();
    for (const d of deliveries) {
      if (d.status !== 'DELIVERED') {
        map.set(d.vehicleId, d);
      }
    }
    return map;
  }, [deliveries]);

  const positionedVehicles = useMemo(() => {
    // Group by rounded location so co-located parked vehicles spread slightly on the map
    const coordGroups = new Map();
    const baseList = vehicles.map((v) => {
      const activeDel = activeDeliveryByVehicle.get(v.id);
      let lat = v.lat;
      let lng = v.lng;
      if (
        activeDel &&
        (activeDel.hasRoadGeometry || activeDel.hasRouteGeometry) &&
        Array.isArray(activeDel.geojsonCoordinates) &&
        activeDel.geojsonCoordinates.length >= 2 &&
        isActiveTransitStatus(activeDel.status)
      ) {
        const pos = interpolateAlongWaypoints(activeDel.geojsonCoordinates, activeDel.progressPct);
        if (pos) {
          lat = pos.lat;
          lng = pos.lng;
        }
      }
      const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
      const count = coordGroups.get(key) || 0;
      coordGroups.set(key, count + 1);
      return { ...v, lat, lng, groupSlot: count, groupKey: key, activeDelivery: activeDel || null };
    });

    return baseList.map((v) => {
      const totalAtCoord = coordGroups.get(v.groupKey) || 1;
      if (totalAtCoord <= 1) {
        return { ...v, displayLat: v.lat, displayLng: v.lng };
      }
      const angle = (v.groupSlot / totalAtCoord) * 2 * Math.PI;
      const offsetDeg = 0.0022;
      return {
        ...v,
        displayLat: v.lat + Math.sin(angle) * offsetDeg,
        displayLng: v.lng + Math.cos(angle) * offsetDeg,
      };
    });
  }, [vehicles, activeDeliveryByVehicle]);

  // Keep fresh references for MapLibre click handlers
  const latestRef = useRef({});
  useEffect(() => {
    latestRef.current = {
      zones,
      suppliers,
      reliefCentres,
      positionedVehicles,
      deliveries,
      osmFacilities,
      onSelectEntity,
    };
  }, [
    zones,
    suppliers,
    reliefCentres,
    positionedVehicles,
    deliveries,
    osmFacilities,
    onSelectEntity,
  ]);

  // Initialize MapLibre GL JS with MapTiler dataviz-dark style
  useEffect(() => {
    if (!maptilerKey || !mapContainerRef.current) return undefined;

    setWorkerUrl(maplibreWorkerUrl);

    const styleUrl = `https://api.maptiler.com/maps/dataviz-dark/style.json?key=${encodeURIComponent(
      maptilerKey
    )}`;

    const map = new MapLibreMap({
      container: mapContainerRef.current,
      style: styleUrl,
      center: [SECTOR_CONFIG.center.lng, SECTOR_CONFIG.center.lat],
      zoom: 11.2,
      attributionControl: true,
    });

    map.addControl(new NavigationControl({ showCompass: true }), 'top-right');

    map.on('load', () => {
      setMapError(null);

      // 1. Hazard Zone Polygons & Labels
      map.addSource('hazard-zones', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'hazard-zones-fill',
        type: 'fill',
        source: 'hazard-zones',
        paint: {
          'fill-color': ['get', 'fillColor'],
          'fill-opacity': ['get', 'fillOpacity'],
        },
      });
      map.addLayer({
        id: 'hazard-zones-outline',
        type: 'line',
        source: 'hazard-zones',
        paint: {
          'line-color': ['get', 'strokeColor'],
          'line-width': 2,
          'line-dasharray': [3, 2],
        },
      });
      map.addSource('hazard-zone-labels', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'hazard-zone-labels-layer',
        type: 'symbol',
        source: 'hazard-zone-labels',
        layout: {
          'text-field': ['get', 'label'],
          'text-size': 10,
          'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'],
          'text-allow-overlap': false,
          'text-padding': 4,
        },
        paint: {
          'text-color': ['get', 'color'],
          'text-halo-color': '#040810',
          'text-halo-width': 2,
        },
      });

      // 2. Delivery Routes (3 distinct visual layers: Verified, Unverified, Hazard-Intersecting)
      map.addSource('delivery-routes', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      // Unverified road route: dashed yellow
      map.addLayer({
        id: 'delivery-routes-unverified',
        type: 'line',
        source: 'delivery-routes',
        filter: ['==', ['get', 'visualState'], 'UNVERIFIED'],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#facc15',
          'line-width': ['case', ['==', ['get', 'selected'], true], 5.5, 3],
          'line-opacity': 0.92,
          'line-dasharray': [2.5, 2],
        },
      });

      // Hazard-intersecting road route: solid red
      map.addLayer({
        id: 'delivery-routes-hazard',
        type: 'line',
        source: 'delivery-routes',
        filter: ['==', ['get', 'visualState'], 'HAZARD'],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#ef4444',
          'line-width': ['case', ['==', ['get', 'selected'], true], 6, 3.5],
          'line-opacity': 0.95,
        },
      });

      // Verified route: solid green/cyan
      map.addLayer({
        id: 'delivery-routes-verified',
        type: 'line',
        source: 'delivery-routes',
        filter: ['==', ['get', 'visualState'], 'VERIFIED'],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#10b981',
          'line-width': ['case', ['==', ['get', 'selected'], true], 5.5, 3.5],
          'line-opacity': 0.9,
        },
      });

      // Simulated navigable water corridor route: solid blue
      map.addLayer({
        id: 'delivery-routes-water',
        type: 'line',
        source: 'delivery-routes',
        filter: ['==', ['get', 'visualState'], 'WATER'],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#3b82f6',
          'line-width': ['case', ['==', ['get', 'selected'], true], 6, 4],
          'line-opacity': 0.92,
        },
      });

      // Simulated air flight vector route: dashed purple
      map.addLayer({
        id: 'delivery-routes-air',
        type: 'line',
        source: 'delivery-routes',
        filter: ['==', ['get', 'visualState'], 'AIR'],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#a855f7',
          'line-width': ['case', ['==', ['get', 'selected'], true], 5.5, 3.5],
          'line-opacity': 0.94,
          'line-dasharray': [3, 2],
        },
      });

      // 3. OSM Facilities (native circle layer)
      map.addSource('osm-facilities', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'osm-facilities-circle',
        type: 'circle',
        source: 'osm-facilities',
        paint: {
          'circle-radius': 5,
          'circle-color': ['get', 'color'],
          'circle-stroke-color': '#0f172a',
          'circle-stroke-width': 1.5,
        },
      });

      // 4. Suppliers (emerald circles + collision-handled labels)
      map.addSource('suppliers-source', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'suppliers-circle',
        type: 'circle',
        source: 'suppliers-source',
        paint: {
          'circle-radius': 8,
          'circle-color': ['get', 'color'],
          'circle-stroke-color': '#022c22',
          'circle-stroke-width': 2.5,
        },
      });
      map.addLayer({
        id: 'suppliers-label',
        type: 'symbol',
        source: 'suppliers-source',
        layout: {
          'text-field': ['get', 'label'],
          'text-size': 10.5,
          'text-variable-anchor': ['bottom', 'top', 'left', 'right'],
          'text-radial-offset': 1.1,
          'text-allow-overlap': false,
          'text-padding': 4,
        },
        paint: {
          'text-color': '#a7f3d0',
          'text-halo-color': '#040810',
          'text-halo-width': 2,
        },
      });

      // 5. Relief Centres (sky/rose circles + collision-handled labels)
      map.addSource('centres-source', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'centres-circle',
        type: 'circle',
        source: 'centres-source',
        paint: {
          'circle-radius': 8,
          'circle-color': ['get', 'color'],
          'circle-stroke-color': '#082f49',
          'circle-stroke-width': 2.5,
        },
      });
      map.addLayer({
        id: 'centres-label',
        type: 'symbol',
        source: 'centres-source',
        layout: {
          'text-field': ['get', 'label'],
          'text-size': 10.5,
          'text-variable-anchor': ['top', 'bottom', 'right', 'left'],
          'text-radial-offset': 1.1,
          'text-allow-overlap': false,
          'text-padding': 4,
        },
        paint: {
          'text-color': '#bae6fd',
          'text-halo-color': '#040810',
          'text-halo-width': 2,
        },
      });

      // 6. Fleet Vehicles (collision-aware & zoom-aware labels)
      map.addSource('vehicles-source', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'vehicles-circle',
        type: 'circle',
        source: 'vehicles-source',
        paint: {
          'circle-radius': ['case', ['get', 'isDispatched'], 7.5, 5.5],
          'circle-color': ['get', 'color'],
          'circle-stroke-color': '#0f172a',
          'circle-stroke-width': 2,
        },
      });
      map.addLayer({
        id: 'vehicles-label',
        type: 'symbol',
        source: 'vehicles-source',
        layout: {
          'text-field': [
            'step',
            ['zoom'],
            ['case', ['get', 'isDispatched'], ['get', 'label'], ''],
            12.5,
            ['get', 'label'],
          ],
          'text-size': ['interpolate', ['linear'], ['zoom'], 10, 9.5, 14, 11.5],
          'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
          'text-radial-offset': 1.15,
          'text-allow-overlap': false,
          'text-ignore-placement': false,
          'text-padding': 6,
        },
        paint: {
          'text-color': '#fde047',
          'text-halo-color': '#040810',
          'text-halo-width': 2,
        },
      });

      // Interactive Click Handlers (ordered highest-priority point layers first)
      const clickableLayers = [
        'vehicles-circle',
        'suppliers-circle',
        'centres-circle',
        'osm-facilities-circle',
        'delivery-routes-hazard',
        'delivery-routes-unverified',
        'delivery-routes-verified',
        'delivery-routes-water',
        'delivery-routes-air',
        'hazard-zones-fill',
      ];

      clickableLayers.forEach((layerId) => {
        map.on('mouseenter', layerId, () => {
          map.getCanvas().style.cursor = 'pointer';
        });
        map.on('mouseleave', layerId, () => {
          map.getCanvas().style.cursor = '';
        });
      });

      map.on('click', 'vehicles-circle', (e) => {
        const id = e.features?.[0]?.properties?.id;
        const found = latestRef.current.positionedVehicles.find((v) => v.id === id);
        if (found) latestRef.current.onSelectEntity({ type: 'vehicle', data: found });
      });

      map.on('click', 'suppliers-circle', (e) => {
        const id = e.features?.[0]?.properties?.id;
        const found = latestRef.current.suppliers.find((s) => s.id === id);
        if (found) latestRef.current.onSelectEntity({ type: 'supplier', data: found });
      });

      map.on('click', 'centres-circle', (e) => {
        const id = e.features?.[0]?.properties?.id;
        const found = latestRef.current.reliefCentres.find((c) => c.id === id);
        if (found) latestRef.current.onSelectEntity({ type: 'centre', data: found });
      });

      map.on('click', 'osm-facilities-circle', (e) => {
        const id = e.features?.[0]?.properties?.id;
        const found = latestRef.current.osmFacilities.find((f) => f.id === id);
        if (found) latestRef.current.onSelectEntity({ type: 'facility', data: found });
      });

      [
        'delivery-routes-hazard',
        'delivery-routes-unverified',
        'delivery-routes-verified',
        'delivery-routes-water',
        'delivery-routes-air',
      ].forEach(
        (layerId) => {
          map.on('click', layerId, (e) => {
            const id = e.features?.[0]?.properties?.id;
            const found = latestRef.current.deliveries.find((d) => d.id === id);
            if (found) latestRef.current.onSelectEntity({ type: 'delivery', data: found });
          });
        }
      );

      map.on('click', 'hazard-zones-fill', (e) => {
        // Only trigger zone click if no higher marker/route feature was at click point
        const upperFeatures = map.queryRenderedFeatures(e.point, {
          layers: [
            'vehicles-circle',
            'suppliers-circle',
            'centres-circle',
            'osm-facilities-circle',
            'delivery-routes-verified',
            'delivery-routes-water',
            'delivery-routes-air',
            'delivery-routes-hazard',
            'delivery-routes-unverified',
          ],
        });
        if (upperFeatures.length > 0) return;
        const zoneId = e.features?.[0]?.properties?.id;
        const found = latestRef.current.zones.find((z) => z.id === zoneId);
        if (found) latestRef.current.onSelectEntity({ type: 'zone', data: found });
      });

      setMapLoaded(true);
    });

    map.on('error', (evt) => {
      if (evt?.error?.message) {
        setMapError(`MapTiler error: ${evt.error.message}`);
      }
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      setMapLoaded(false);
    };
  }, [maptilerKey]);

  // Sync all GeoJSON sources cleanly whenever state or layer toggles change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const zoneSource = map.getSource('hazard-zones');
    const zoneLabelSource = map.getSource('hazard-zone-labels');
    if (zoneSource && zoneLabelSource) {
      const zoneFeatures = layers.zones
        ? zones.map((zone) => {
            const style = RISK_STYLE[zone.riskLevel] || RISK_STYLE.NORMAL;
            return {
              type: 'Feature',
              properties: {
                id: zone.id,
                fillColor: style.fill,
                fillOpacity: style.fillOpacity,
                strokeColor: style.stroke,
              },
              geometry: {
                type: 'Polygon',
                coordinates: circlePolygonCoordinates(zone.center, zone.radiusKm),
              },
            };
          })
        : [];
      const labelFeatures = layers.zones
        ? zones.map((zone) => {
            const style = RISK_STYLE[zone.riskLevel] || RISK_STYLE.NORMAL;
            return {
              type: 'Feature',
              properties: {
                id: zone.id,
                label: `${zone.id} (${zone.riskLevel})`,
                color: style.stroke,
              },
              geometry: {
                type: 'Point',
                coordinates: [zone.center.lng, zone.center.lat],
              },
            };
          })
        : [];
      zoneSource.setData({ type: 'FeatureCollection', features: zoneFeatures });
      zoneLabelSource.setData({ type: 'FeatureCollection', features: labelFeatures });
    }

      // Delivery Routes GeoJSON: real OSRM road geometry OR explicitly labelled simulated corridor geometry
    const routeSource = map.getSource('delivery-routes');
    if (routeSource) {
      const routeFeatures = layers.routes
        ? deliveries
            .filter(
              (d) =>
                (d.hasRoadGeometry || d.hasRouteGeometry) &&
                Array.isArray(d.geojsonCoordinates) &&
                d.geojsonCoordinates.length >= 2 &&
                d.visualState !== 'UNAVAILABLE'
            )
            .map((del) => {
              let visualState = del.visualState || 'UNVERIFIED';
              if (del.intersectsActiveHazard || del.blockedByHazard) {
                visualState = 'HAZARD';
              } else if (del.transportMode === 'WATER') {
                visualState = 'WATER';
              } else if (del.transportMode === 'AIR') {
                visualState = 'AIR';
              } else if (del.status === 'DELIVERED' || del.routeVerification === 'VERIFIED' || del.routeVerification === 'SIMULATED_AMPHIBIOUS_VERIFIED') {
                visualState = 'VERIFIED';
              }

              return {
                type: 'Feature',
                properties: {
                  id: del.id,
                  visualState,
                  selected:
                    selectedEntity?.type === 'delivery' && selectedEntity.data.id === del.id,
                },
                geometry: {
                  type: 'LineString',
                  // Exact GeoJSON [longitude, latitude] coordinate pairs
                  coordinates: del.geojsonCoordinates,
                },
              };
            })
        : [];
      routeSource.setData({ type: 'FeatureCollection', features: routeFeatures });
    }

    const supSource = map.getSource('suppliers-source');
    if (supSource) {
      supSource.setData({
        type: 'FeatureCollection',
        features: layers.suppliers
          ? suppliers.map((sup) => ({
              type: 'Feature',
              properties: {
                id: sup.id,
                label: sup.code,
                color: sup.status === 'LOW_STOCK' ? '#f59e0b' : '#10b981',
              },
              geometry: { type: 'Point', coordinates: [sup.lng, sup.lat] },
            }))
          : [],
      });
    }

    const centreSource = map.getSource('centres-source');
    if (centreSource) {
      centreSource.setData({
        type: 'FeatureCollection',
        features: layers.centres
          ? reliefCentres.map((rc) => ({
              type: 'Feature',
              properties: {
                id: rc.id,
                label: rc.id,
                color: rc.status === 'ELEVATED_ALERT' ? '#f43f5e' : '#38bdf8',
              },
              geometry: { type: 'Point', coordinates: [rc.lng, rc.lat] },
            }))
          : [],
      });
    }

    const facSource = map.getSource('osm-facilities');
    if (facSource) {
      facSource.setData({
        type: 'FeatureCollection',
        features: layers.facilities
          ? osmFacilities.map((fac) => ({
              type: 'Feature',
              properties: {
                id: fac.id,
                color:
                  fac.category === 'hospital'
                    ? '#c084fc'
                    : fac.category === 'pharmacy'
                      ? '#e879f9'
                      : fac.category === 'shelter'
                        ? '#2dd4bf'
                        : '#818cf8',
              },
              geometry: { type: 'Point', coordinates: [fac.lng, fac.lat] },
            }))
          : [],
      });
    }

    const vehSource = map.getSource('vehicles-source');
    if (vehSource) {
      vehSource.setData({
        type: 'FeatureCollection',
        features: layers.vehicles
          ? positionedVehicles.map((veh) => {
              const isDispatched = veh.status === 'DISPATCHED' || veh.status === 'IN_TRANSIT';
              const isReserved = veh.status === 'RESERVED_PENDING_APPROVAL';
              const modeColor =
                veh.transportMode === 'WATER'
                  ? '#3b82f6'
                  : veh.transportMode === 'AIR'
                    ? '#c084fc'
                    : veh.transportMode === 'AMPHIBIOUS'
                      ? '#2dd4bf'
                      : '#94a3b8';
              return {
                type: 'Feature',
                properties: {
                  id: veh.id,
                  label: veh.id,
                  isDispatched: isDispatched || isReserved,
                  color: isDispatched ? '#facc15' : isReserved ? '#fb923c' : modeColor,
                },
                geometry: {
                  type: 'Point',
                  coordinates: [veh.displayLng, veh.displayLat],
                },
              };
            })
          : [],
      });
    }
  }, [
    mapLoaded,
    zones,
    deliveries,
    suppliers,
    reliefCentres,
    osmFacilities,
    positionedVehicles,
    layers,
    selectedEntity,
  ]);

  const toggleLayer = (key) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <section
      aria-label="Interactive MapTiler Operations Map"
      className="relative flex flex-col overflow-hidden rounded-xl border border-slate-800/90 bg-[#090f1a] shadow-2xl"
    >
      {/* Map Top Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-[#0d1524]/95 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Compass className="h-4 w-4 text-cyan-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold tracking-wide text-slate-100">
            TACTICAL OPERATIONS MAP · {SECTOR_CONFIG.name}
          </h2>
          <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-300">
            MAPTILER + OSRM ROADS
          </span>
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
              simulationActive
                ? 'border-red-500/40 bg-red-500/15 text-red-300'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            {simulationActive ? 'SIMULATED FLOOD ZONES' : 'BASELINE MONITORING'}
          </span>
        </div>

        {/* Layer toggles */}
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/80 p-0.5 text-xs">
          <span className="hidden items-center gap-1 px-2 text-slate-400 sm:flex">
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          {[
            { key: 'zones', label: 'Zones' },
            { key: 'suppliers', label: 'Suppliers' },
            { key: 'centres', label: 'Relief' },
            { key: 'vehicles', label: 'Fleet' },
            { key: 'routes', label: 'Roads' },
            { key: 'facilities', label: `OSM (${osmFacilities.length})` },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => toggleLayer(item.key)}
              aria-pressed={layers[item.key]}
              className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                layers[item.key]
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/30'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {mapError && (
        <div
          role="alert"
          className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200"
        >
          {mapError} Configure <code className="font-mono">VITE_MAPTILER_API_KEY</code> in{' '}
          <code className="font-mono">.env</code> and allow this origin in MapTiler Cloud.
        </div>
      )}

      {/* MapLibre Viewport */}
      <div className="relative h-[440px] w-full overflow-hidden bg-[#050911] sm:h-[510px] lg:h-[550px]">
        <div ref={mapContainerRef} className="h-full w-full" />

        {/* Map Legend Overlay matching exact route & marker styles */}
        <div className="pointer-events-auto absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-lg border border-slate-800/90 bg-slate-950/90 px-3 py-2 text-[11px] text-slate-300 backdrop-blur">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" />
            Supplier
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-sky-400" />
            Relief Centre
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-yellow-400" />
            Fleet
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-emerald-500" />
            Verified Route
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-yellow-400" />
            Unverified Road
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-red-500" />
            Hazard Route
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-blue-500" />
            Water Route
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-purple-400" />
            Air Route
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full border border-dashed border-red-400 bg-red-500/30" />
            {simulationActive ? 'Simulated Hazard' : 'Zone Polygon'}
          </span>
        </div>

        {/* Selected Entity Inspector Card */}
        {selectedEntity && (
          <div className="absolute bottom-3 right-3 z-20 w-80 max-w-[calc(100%-1.5rem)] rounded-xl border border-slate-700/90 bg-slate-950/95 p-3.5 shadow-2xl backdrop-blur">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                {selectedEntity.type === 'supplier' && <Package className="h-4 w-4 text-emerald-400" />}
                {selectedEntity.type === 'centre' && <MapPin className="h-4 w-4 text-sky-400" />}
                {selectedEntity.type === 'vehicle' && <Truck className="h-4 w-4 text-yellow-400" />}
                {selectedEntity.type === 'zone' && <ShieldAlert className="h-4 w-4 text-red-400" />}
                {selectedEntity.type === 'delivery' && <Navigation className="h-4 w-4 text-cyan-400" />}
                {selectedEntity.type === 'facility' && <Building2 className="h-4 w-4 text-purple-400" />}
                <span className="text-xs font-bold uppercase tracking-wider text-slate-200">
                  {selectedEntity.type} · {selectedEntity.data.id}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onSelectEntity(null)}
                aria-label="Close map inspector"
                className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selectedEntity.type === 'zone' && (
              <div className="mt-2 space-y-1.5 text-xs text-slate-300">
                <p className="font-semibold text-white">{selectedEntity.data.name}</p>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                      RISK_STYLE[selectedEntity.data.riskLevel]?.badge
                    }`}
                  >
                    {selectedEntity.data.riskLevel}
                  </span>
                  {selectedEntity.data.isSimulated && (
                    <span className="rounded border border-red-500/40 bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-300">
                      SIMULATED
                    </span>
                  )}
                </div>
                <p className="font-mono text-slate-400">
                  Water level: {selectedEntity.data.waterLevelCm} cm · Pop affected:{' '}
                  {(selectedEntity.data.populationAffected || 0).toLocaleString()}
                </p>
                <p className="text-slate-400">{selectedEntity.data.notes}</p>
              </div>
            )}

            {selectedEntity.type === 'supplier' && (
              <div className="mt-2 space-y-1.5 text-xs text-slate-300">
                <p className="font-semibold text-white">{selectedEntity.data.name}</p>
                <p className="font-mono text-slate-400">
                  Status: {selectedEntity.data.status} · Elev: {selectedEntity.data.elevationM}m
                </p>
                <div className="grid grid-cols-3 gap-1 pt-1 font-mono text-[11px]">
                  {Object.entries(selectedEntity.data.inventory).map(([k, v]) => (
                    <div key={k} className="rounded bg-slate-900 px-1.5 py-1">
                      <span className="text-slate-400">{k}: </span>
                      <span className="text-emerald-300">{v}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedEntity.type === 'centre' && (
              <div className="mt-2 space-y-1.5 text-xs text-slate-300">
                <p className="font-semibold text-white">{selectedEntity.data.name}</p>
                <p className="font-mono text-slate-400">
                  Zone: {selectedEntity.data.zoneId} · Status: {selectedEntity.data.status}
                </p>
                <p className="font-mono text-sky-300">
                  Occupancy: {selectedEntity.data.occupancy} / {selectedEntity.data.capacity}
                </p>
              </div>
            )}

            {selectedEntity.type === 'facility' && (
              <div className="mt-2 space-y-1.5 text-xs text-slate-300">
                <p className="font-semibold text-white">{selectedEntity.data.name}</p>
                <p className="font-mono text-purple-300 uppercase">
                  {selectedEntity.data.category} · {selectedEntity.data.source}
                </p>
                {selectedEntity.data.address && (
                  <p className="text-slate-400">{selectedEntity.data.address}</p>
                )}
                <p className="font-mono text-[10px] text-slate-500">
                  Retrieved: {new Date(selectedEntity.data.retrievedAt).toLocaleString()}
                </p>
              </div>
            )}

            {selectedEntity.type === 'vehicle' && (
              <div className="mt-2 space-y-1.5 text-xs text-slate-300">
                <p className="font-semibold text-white">{selectedEntity.data.callsign}</p>
                <p className="font-mono text-slate-400">
                  {selectedEntity.data.typeLabel} · Cap: {selectedEntity.data.capacityUnits} units
                </p>
                <p className="font-mono text-slate-300">
                  Tracking: {selectedEntity.data.trackingMode || 'SIMULATED_GPS'} ·{' '}
                  {selectedEntity.data.lat.toFixed(4)}, {selectedEntity.data.lng.toFixed(4)}
                </p>
                <p className="font-mono text-slate-300">
                  Flood-Capable: {selectedEntity.data.floodCapable ? 'YES' : 'NO'} ·{' '}
                  {selectedEntity.data.status.replace(/_/g, ' ')}
                </p>
                {selectedEntity.data.activeDelivery && (
                  <p className="text-yellow-300">
                    Assigned: {selectedEntity.data.activeDelivery.id} →{' '}
                    {selectedEntity.data.activeDelivery.reliefCentreId} (
                    {selectedEntity.data.activeDelivery.progressPct}%)
                  </p>
                )}
              </div>
            )}

            {selectedEntity.type === 'delivery' && (
              <div className="mt-2 space-y-2 text-xs text-slate-300">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-white">
                    {selectedEntity.data.vehicleCallsign} → {selectedEntity.data.reliefCentreName}
                  </p>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                    {selectedEntity.data.transportModeLabel || 'Road'}
                  </span>
                </div>
                <p className="font-mono text-[11px] text-slate-400">
                  {selectedEntity.data.transportMode === 'WATER'
                    ? 'Water Corridor: '
                    : selectedEntity.data.transportMode === 'AIR'
                      ? 'Air Vector: '
                      : 'Route Dist: '}
                  {selectedEntity.data.distanceKm !== null
                    ? `${selectedEntity.data.distanceKm} km (~${selectedEntity.data.etaMinutes}m)`
                    : `Unavailable (Est. direct: ${selectedEntity.data.estimatedStraightLineKm} km)`}{' '}
                  · {selectedEntity.data.coordinateCount || 0} pts
                </p>
                <p className="font-mono text-[11px] text-cyan-300">
                  {selectedEntity.data.routeProvider} · {selectedEntity.data.routeVerification}
                </p>
                {selectedEntity.data.isSimulatedRoute && (
                  <p className="font-mono text-[10px] text-purple-300">
                    SIMULATED MULTI-MODAL CORRIDOR (APPROVAL REQUIRED)
                  </p>
                )}
                <div className="flex items-start gap-1.5 rounded border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>{selectedEntity.data.safetyNotice}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {onRetryRoute && (
                    <button
                      type="button"
                      onClick={() => onRetryRoute(selectedEntity.data.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:border-cyan-500"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Retry Route
                    </button>
                  )}
                  {selectedEntity.data.status === 'PENDING_APPROVAL' &&
                    selectedEntity.data.canApproveDispatch &&
                    onApproveDelivery && (
                      <button
                        type="button"
                        onClick={() => onApproveDelivery(selectedEntity.data.id)}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve & Dispatch
                      </button>
                    )}
                  {isActiveTransitStatus(selectedEntity.data.status) && onAdvanceDelivery && (
                    <button
                        type="button"
                        onClick={() => onAdvanceDelivery(selectedEntity.data.id)}
                        className="flex-1 rounded-lg bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30"
                      >
                        Advance Transit
                      </button>
                    )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
