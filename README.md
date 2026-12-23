# Tomato Dispatch — Delivery Workspace

A single-process Node.js, Express and SQLite dispatch prototype with a responsive four-portal workspace. It uses synthetic kitchens, customers and riders. The dashboard connects to the local API, dispatch worker and tracking streams.

## Status and scope

**Local demonstration only.** JWT roles, signed payment ingestion and token-producing evaluation actors are not implemented. Demo payment confirmation is synthetic. The service must not be exposed as a production or public payment service. The server binds to loopback by default.

## Run

Use Node.js 24 or newer. The built-in SQLite module may print an experimental warning.

~~~sh
npm ci
npm start
~~~

Open http://127.0.0.1:3003/ for the workspace, http://127.0.0.1:3003/docs/ for Swagger, and http://127.0.0.1:3003/openapi.json for the API description. Set PORT to choose another port and DB_PATH to choose the SQLite file. The default file is tomato.db beside the server.

## Explore the workspace

1. In Customer, filter the menu, add dishes from one kitchen, choose a dropoff on the map and optionally apply TOMATO50 or FREEDEL.
2. Place the order, then select Confirm demo payment in its history.
3. In Kitchen, select the matching kitchen and accept the paid order, then mark it ready.
4. In Rider, create or select a demo rider and go online. Accept or reject the timed offer. Simulate a ride toward the pickup or dropoff, then confirm pickup or delivery.
5. Return to Customer to view the live tracking map and ask the grounded support widget about the order.
6. Live ops shows fleet, order and ETA metrics. Run mini traffic simulation to generate four riders and six synthetic orders.

Leaflet and OpenStreetMap tiles require network access. A clickable schematic map remains available if Leaflet cannot load. The simulated ride and mini traffic simulation run in the open browser tab.

## Architecture

~~~text
Customer / Kitchen / Rider / Live ops
           | REST requests
           v
       Express API ---- SSE tracking ----> Customer
           |
       Dispatch service <---- event-driven wake + periodic sweep
           |                        |
       SQLite WAL              Geographic buckets
           |                        |
       Orders, offers, riders <--- Haversine candidates
~~~

## How is double assignment prevented?

Offer acceptance executes in a SQLite immediate transaction. It checks the offer state and deadline, rider freshness, remaining capacity and the order's current assignment. It updates the order and rejects competing offers in the same transaction. Active load is derived from assigned, unfinished orders.

## What happens after 30 seconds?

Acceptance checks the deadline directly. The periodic worker marks expired offers and searches for another eligible nearby rider. Riders recently offered the same order are temporarily excluded. Rejecting an offer also wakes the worker. A rider without a heartbeat for over 60 seconds is excluded.

## How do location writes scale?

Each heartbeat updates one SQLite rider row and its geographic bucket. Candidate lookup uses nearby buckets followed by Haversine distance. Assigned-order listeners receive tracking updates. SQLite writes and the in-memory index are intended for one process. Multi-instance operation and sustained high write rates require further architecture and load testing.

## Verification

~~~sh
npm test
npm run simulate
~~~

The automated suite covers order transitions, original-response idempotency, capacity, concurrent acceptance, offer expiry and rejection, offline riders, persistence, SSE, promotions, tracking, support and served assets. The simulator runs 200 orders and 100 moving riders using five-second simulated pings.

## Files

- dispatch.js — SQLite state, geographic index and dispatch lifecycle
- server.js — Express routes, background dispatch and SSE
- openapi.js — Swagger description of implemented endpoints
- public/ — responsive portals, maps and illustrations
- simulate.js — reproducible in-memory workload
- test/ — domain and HTTP integration tests

## Limitations

The demo does not implement the requested production authentication, signed webhook verification, replay handling or exact evaluation actor tokens. It uses a local synthetic payment action and a shared demonstration dataset. ETAs are straight-line estimates at 18 km/h, without road or traffic routing. The local UI cannot establish identity or authorize access.
