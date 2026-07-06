# Trippza Web

Trippza is a cookie-scoped railway booking service. It exposes a standard state API, serves the public booking UI from static pages, and stores per-user bookings, payments, passengers, refunds, and ticket refresh metadata in server state.

## State loading

Load runtime data with `PUT /api/state`. The server stores the payload for the current user cookie, initializes ticket availability, and performs the first refresh.

## Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000/index.html`.
