# RELIEFGRID AI — Autonomous Emergency Response Platform

An AI-powered emergency response and supply chain logistics command platform coordinating live meteorological and disaster feeds, supply allocation, OSRM hazard-aware routing, and human-approved fleet dispatch.

## Architecture & Integrations
- **Frontend:** React 19 + Vite + Tailwind CSS v4
- **Interactive Maps:** MapTiler Cloud (`dataviz-dark`) + MapLibre GL JS (`VITE_MAPTILER_API_KEY`)
- **AI Intelligence:** Official `@google/genai` SDK (`GEMINI_API_KEY` on backend only) with structured JSON schema output and strict client/server validation
- **Routing & Hazard Intelligence:** Configurable OSRM routing (`/api/routes` via `OSRM_BASE_URL`) with application-level hazard polygon intersection checks, route rejection, alternative selection, and unverified-route safety warnings
- **Weather & Hydrology:** Open-Meteo Weather API + Open-Meteo Flood API (GloFAS)
- **Official Disaster Feeds:** NDMA SACHET JSON CAP alerts, GDACS RSS XML events, and IMD API status checks (handled gracefully if IP-whitelisting is required)
- **Nearby Facilities:** OpenStreetMap Overpass API (`/api/facilities`) with multi-mirror fallback and caching

## Security & Environment Variables
Copy `.env.example` to `.env`.
- `GEMINI_API_KEY` and `OSRM_BASE_URL` are kept strictly on the backend (`server/apiHandlers.js`).
- `VITE_MAPTILER_API_KEY` is configured for frontend map rendering; restrict allowed HTTP origins in the MapTiler Cloud dashboard.
- Never commit `.env` (gitignored).

## Scripts
```bash
npm install
npm run dev      # Start Vite dev server + backend API proxy
npm test         # Run Vitest unit tests
npm run lint     # Run oxlint
npm run build    # Build production bundle to dist/
npm start        # Serve dist/ and /api/* via Node server (PORT=4173)
```
