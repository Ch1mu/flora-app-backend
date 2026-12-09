// Develop uses only its dedicated database and synthetic tenant data.
process.loadEnvFile('.env.develop');
require('../scripts/provision-develop.cjs');
