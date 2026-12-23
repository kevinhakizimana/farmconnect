# FarmConnect

FarmConnect tracks fields, crop cycles and harvest lots in a farm workspace. Its agricultural scope was inferred from the portfolio name because the supplied specification ends before this project.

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
- Record graded harvest lots and complete crop cycles.
- View field, cycle and harvest totals.

## Development

Run `npm run build` in both directories and `npm test` in `api`. The API tests use an in-memory PostgreSQL emulator. Run the migration and exercise the workflow against PostgreSQL before production deployment.

## License

MIT, by Kevin Hakizimana.
