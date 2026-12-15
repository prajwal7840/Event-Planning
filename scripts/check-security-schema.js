const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config();
if (process.env.CHECK_PRODUCTION === '1') require('dotenv').config({ path: path.join(__dirname, '../.env.production'), override: true });
const mysql = require('mysql2/promise');

async function main() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', database: process.env.DB_NAME || 'eventplanningdb',
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false', ...(process.env.DB_SSL_CA_FILE ? { ca: fs.readFileSync(process.env.DB_SSL_CA_FILE, 'utf8') } : {}) } : undefined
  });
  try {
    const [tables] = await connection.execute(`SELECT TABLE_NAME FROM information_schema.tables
      WHERE table_schema = DATABASE() AND TABLE_NAME IN ('auth_session', 'account_token', 'audit_log', 'invitation_send_quota', 'schema_migration')`);
    const [columns] = await connection.execute(`SELECT COLUMN_NAME FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = 'app_user'
        AND column_name IN ('email_verified_at', 'password_changed_at', 'failed_login_count', 'locked_until')`);
    const [migrationRows] = await connection.execute(`SELECT migration_name FROM schema_migration
      WHERE migration_name IN ('005_account_security_lifecycle.sql', '006_login_protection.sql', '007_invitation_quota.sql')`);
    const expectedTables = ['account_token', 'audit_log', 'auth_session', 'invitation_send_quota', 'schema_migration'];
    const expectedColumns = ['email_verified_at', 'password_changed_at', 'failed_login_count', 'locked_until'];
    const foundTables = tables.map(row => row.TABLE_NAME).sort();
    const foundColumns = columns.map(row => row.COLUMN_NAME).sort();
    const foundMigrations = migrationRows.map(row => row.migration_name).sort();
    const expectedMigrations = ['005_account_security_lifecycle.sql', '006_login_protection.sql', '007_invitation_quota.sql'];
    const missing = [...expectedTables.filter(item => !foundTables.includes(item)), ...expectedColumns.filter(item => !foundColumns.includes(item)), ...expectedMigrations.filter(item => !foundMigrations.includes(item))];
    console.log(JSON.stringify({ ready: missing.length === 0, foundTables, foundColumns, foundMigrations, missing }));
    process.exitCode = missing.length ? 1 : 0;
  } finally { await connection.end(); }
}

main().catch(error => { console.error(`DATABASE_CHECK_FAILED: ${error.code || error.message}`); process.exitCode = 1; });
