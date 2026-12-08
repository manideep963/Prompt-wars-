export type TransportMode = 'ROAD' | 'WATER' | 'AMPHIBIOUS' | 'AIR';
export type PriorityLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type RiskLevel = 'NORMAL' | 'WATCH' | 'WARNING' | 'CRITICAL';

export type DeliveryStatus =
  | 'PENDING_APPROVAL'
  | 'BLOCKED_NO_SAFE_ROUTE'
  | 'ROUTE_UNAVAILABLE'
  | 'COULD_NOT_PREPARE'
  | 'HUMAN_INTERVENTION_REQUIRED'
  | 'DISPATCHED'
  | 'EN_ROUTE'
  | 'AT_CHECKPOINT'
  | 'DELIVERED'
  | 'CANCELLED';

export type VehicleStatus =
  | 'AVAILABLE'
  | 'RESERVED_PENDING_APPROVAL'
  | 'IN_TRANSIT'
  | 'DISPATCHED'
  | 'MAINTENANCE';

export interface LatLng {
  lat: number;
  lng: number;
}

export type GeoJsonCoordinate = [number, number];

export interface Supplier {
  id: string;
  name: string;
  code: string;
  lat: number;
  lng: number;
  elevationM: number;
  status: 'OPERATIONAL' | 'LOW_STOCK' | 'OFFLINE';
  waterAccess?: { accessible: boolean; waterwayId: string | null; dockName: string | null };
  airAccess?: { hasHelipad: boolean; landingZoneId: string | null; authorised: boolean };
  inventory: Record<string, number>;
}

export interface VehicleOperatingConstraints {
  maxFloodDepthCm: number;
  maxWindKmh: number;
  maxRainfallMmH: number;
  requiresWaterway: boolean;
  requiresLandingZone: boolean;
  isSimulatedConstraints?: boolean;
}

export interface Vehicle {
  id: string;
  callsign: string;
  type: string;
  typeLabel: string;
  transportMode: TransportMode;
  transportCategory: string;
  supportedModes: TransportMode[];
  capacityUnits: number;
  floodCapable: boolean;
  operatingConstraints?: VehicleOperatingConstraints;
  status: VehicleStatus;
  trackingMode: string;
  homeHubId?: string;
  lat: number;
  lng: number;
  assignedDeliveryId: string | null;
}

export interface ReliefCentre {
  id: string;
  name: string;
  zoneId: string;
  lat: number;
  lng: number;
  capacity: number;
  occupancy: number;
  status: string;
  waterAccess?: {
    accessible: boolean;
    waterwayId: string | null;
    dockCoords: LatLng | null;
  };
  airAccess?: {
    hasHelipad: boolean;
    landingZoneId: string | null;
    helipadCoords: LatLng | null;
    authorised: boolean;
  };
}

export interface HazardZone {
  id: string;
  name: string;
  center: LatLng;
  radiusKm: number;
  riskLevel: RiskLevel;
  waterLevelCm: number;
  populationAffected: number;
  isSimulated: boolean;
  notes: string;
}

export interface Delivery {
  id: string;
  allocationId?: string;
  requestId: string;
  vehicleId: string;
  vehicleCallsign: string;
  vehicleType?: string;
  transportMode: TransportMode;
  transportCategory?: string;
  transportModeLabel?: string;
  floodCapable: boolean;
  trackingMode?: string;
  originCoords: LatLng;
  pickupCoords?: LatLng | null;
  supplierId: string;
  supplierName: string;
  reliefCentreId: string;
  reliefCentreName: string;
  destinationCoords: LatLng;
  priority: PriorityLevel;
  isSimulated: boolean;
  isSimulatedRoute?: boolean;
  items: Record<string, number>;
  totalUnits: number;
  payloadWeightKg?: number;
  status: DeliveryStatus;
  approvalStatus: string;
  progressPct: number;
  hasRoadGeometry: boolean;
  hasRouteGeometry?: boolean;
  geojsonCoordinates: GeoJsonCoordinate[];
  coordinateCount: number;
  distanceKm: number | null;
  etaMinutes: number | null;
  estimatedStraightLineKm?: number;
  routeProvider: string;
  routeVerification: string;
  visualState?: string;
  blockedByHazard: boolean;
  canApproveDispatch: boolean;
  requiresHumanIntervention?: boolean;
  failureReason?: string | null;
  recoveryReason?: string | null;
  recoveryAttempts?: number;
  safetyNotice: string;
}

export interface WeatherTelemetry {
  status: 'LOADING' | 'LIVE' | 'UNAVAILABLE';
  source: string;
  attribution: string;
  locationName: string;
  latitude: number;
  longitude: number;
  observationTime: string | null;
  fetchedAt: string | null;
  forecastDisclaimer: string;
  error?: string;
  current: {
    temperatureC: number;
    apparentTemperatureC: number;
    rainfallMmH: number;
    windSpeedKmh: number;
    humidityPct: number;
    conditionLabel: string;
  } | null;
  hourly: Array<{
    hour: string;
    timestamp?: string;
    rainMm: number;
    precipProbPct?: number;
  }>;
  floodForecast?: { daily?: Array<{ date: string; dischargeM3s?: number }> } | null;
}

export interface ApiStatus {
  ok: boolean;
  geminiConfigured: boolean;
  maptilerConfigured: boolean;
  osrmBaseUrl: string;
  geminiModel: string | null;
}

export interface AuthSession {
  authenticated: boolean;
  operator: { username: string; role: string } | null;
  usingDefaultPasscode: boolean;
}
