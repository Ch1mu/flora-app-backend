const fs = require('node:fs'),
  crypto = require('node:crypto');
if (fs.existsSync('.env.develop')) {
  console.log('.env.develop existente: se conserva');
  process.exit(0);
}
const password = crypto.randomBytes(24).toString('hex');
const values = {
  APP_ENV: 'develop',
  DATABASE_URL:
    'postgresql://app_develop:' +
    password +
    '@localhost:5544/app_develop?schema=tenant_demo',
  CATALOG_DATABASE_URL:
    'postgresql://app_develop:' +
    password +
    '@localhost:5544/app_develop?schema=platform',
  JWT_SECRET: crypto.randomBytes(48).toString('hex'),
  JWT_EXPIRES_IN: '8h',
  PORT: '3100',
  FRONTEND_URL: 'http://localhost:4200',
  DEVELOP_DATABASE_PASSWORD: password,
  DEVELOP_SEED_PASSWORD: crypto.randomBytes(18).toString('base64url'),
};
fs.writeFileSync(
  '.env.develop',
  Object.entries(values)
    .map(([key, value]) => key + '=' + value)
    .join('\n') + '\n',
  { mode: 0o600, flag: 'wx' },
);
console.log(
  'Credenciales nuevas guardadas en .env.develop (ignorado por Git).',
);
