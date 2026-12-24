# FarmConnect

FarmConnect tracks fields and harvest lots and supports agricultural marketplace listings, orders, counteroffers, delivery records, messages, payments and reviews.

## Getting started

Use Node.js 22 or later and PostgreSQL. Create a database named `farmconnect`.

1. Copy `api/.env.example` to `api/.env`. Set the database URL and generate a unique JWT secret of at least 32 characters.
2. In `api`, run `npm ci`, then `npm run migrate` and `npm run dev`.
3. In `web`, run `npm ci` and `npm run dev`.
4. Open http://localhost:5173 and create a workspace.

The API listens on port 3001 by default. Set `VITE_API_URL` in `web/.env` to change the API address. Set `WEB_ORIGIN` to the browser origin in the API configuration. Production cookies require HTTPS.

## Features

- Register a farm workspace and sign in.
- Record fields and their area and soil type.
- Plan crop cycles with planting and target harvest dates.
- Record graded harvest lots and publish them to the marketplace.
- Reserve quantities on order submission, negotiate terms and record delivery and payment information.
- Exchange order messages, review completed trades and view completed sales.
- View field, cycle and harvest totals.

## Development

Run `npm run build` in both directories and `npm test` in `api`. With the API running against a disposable PostgreSQL database, run `node scripts/marketplace-check.mjs` from `api` to exercise a complete trade. It creates test accounts and records.

The alpha still lacks the full account and organization workflows, image uploads, notifications, disputes and partial fulfillment described in the master specification. Payments are manual records and do not initiate transfers.

## Interface preview

[View the local interface screenshot](./screenshots/workspace.png). Example data is used where applicable.

## License

MIT, by Kevin Hakizimana.
