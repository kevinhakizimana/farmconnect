import { migrate, pool } from './server.js';

migrate().catch((error) => {
  console.error('FarmConnect migration failed.', error);
  process.exitCode = 1;
}).finally(() => pool.end());
