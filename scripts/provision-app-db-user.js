require('dotenv').config();
const crypto = require('node:crypto');
const mysql = require('mysql2/promise');

async function main() {
  const database = process.env.DB_NAME || 'eventplanningdb';
  const appUser = process.env.DB_APP_USER || process.env.DB_USER || 'gather_app';
  const appHost = process.env.DB_APP_HOST || 'localhost';
  const appPassword = process.env.DB_APP_PASSWORD || process.env.DB_PASSWORD;
  if (!/^[A-Za-z0-9_]+$/.test(database)) throw new Error('DB_NAME contains unsupported characters');
  if (!/^[A-Za-z0-9_]+$/.test(appUser) || !/^[A-Za-z0-9.%_-]+$/.test(appHost)) throw new Error('DB_APP_USER or DB_APP_HOST contains unsupported characters');
  if (!appPassword || appPassword.length < 24) throw new Error('Set a DB_APP_PASSWORD of at least 24 characters in the secret store');
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_ADMIN_USER, password: process.env.DB_ADMIN_PASSWORD,
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined
  });
  try {
    if (!process.env.DB_ADMIN_USER || !process.env.DB_ADMIN_PASSWORD) throw new Error('Set DB_ADMIN_USER and DB_ADMIN_PASSWORD only while provisioning the database user');
    const escapedPassword = mysql.escape(appPassword);
    await connection.query(`CREATE USER IF NOT EXISTS '${appUser}'@'${appHost}' IDENTIFIED BY ${escapedPassword}`);
    await connection.query(`ALTER USER '${appUser}'@'${appHost}' IDENTIFIED BY ${escapedPassword}`);
    await connection.query(`GRANT SELECT, INSERT, UPDATE, DELETE, EXECUTE ON \`${database}\`.* TO '${appUser}'@'${appHost}'`);
    await connection.query('FLUSH PRIVILEGES');
    console.log(JSON.stringify({ database, appUser, appHost, provisioned: true }));
  } finally { await connection.end(); }
}

main().catch(error => { console.error(`PROVISION_FAILED: ${error.code || error.message}`); process.exitCode = 1; });
