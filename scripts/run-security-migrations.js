require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

const migrations = ['005_account_security_lifecycle.sql', '006_login_protection.sql', '007_invitation_quota.sql'];

async function existingTables(connection, names) {
  const placeholders = names.map(() => '?').join(', ');
  const [rows] = await connection.execute(`SELECT TABLE_NAME FROM information_schema.tables WHERE table_schema = DATABASE() AND TABLE_NAME IN (${placeholders})`, names);
  return new Set(rows.map(row => row.TABLE_NAME));
}

async function migrationAlreadyApplied(connection, migration) {
  if (migration === '007_invitation_quota.sql') return (await existingTables(connection, ['invitation_send_quota'])).has('invitation_send_quota');
  const columns = migration === '005_account_security_lifecycle.sql' ? ['email_verified_at', 'password_changed_at'] : ['failed_login_count', 'locked_until'];
  const placeholders = columns.map(() => '?').join(', ');
  const [rows] = await connection.execute(`SELECT COLUMN_NAME FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'app_user' AND column_name IN (${placeholders})`, columns);
  if (rows.length !== columns.length) return false;
  return migration !== '005_account_security_lifecycle.sql' || (await existingTables(connection, ['auth_session', 'account_token', 'audit_log'])).size === 3;
}

async function main() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', database: process.env.DB_NAME || 'eventplanningdb',
    multipleStatements: true,
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false', ...(process.env.DB_SSL_CA_FILE ? { ca: fs.readFileSync(process.env.DB_SSL_CA_FILE, 'utf8') } : {}) } : undefined
  });
  try {
    await connection.execute(`CREATE TABLE IF NOT EXISTS schema_migration (
      migration_name VARCHAR(255) NOT NULL PRIMARY KEY,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    for (const migration of migrations) {
      const [applied] = await connection.execute('SELECT migration_name FROM schema_migration WHERE migration_name = ?', [migration]);
      if (applied.length) continue;
      if (await migrationAlreadyApplied(connection, migration)) {
        await connection.execute('INSERT INTO schema_migration (migration_name) VALUES (?)', [migration]);
        console.log(`Recorded existing ${migration}`);
        continue;
      }
      await connection.query(fs.readFileSync(path.join(__dirname, '../migrations', migration), 'utf8'));
      await connection.execute('INSERT INTO schema_migration (migration_name) VALUES (?)', [migration]);
      console.log(`Applied ${migration}`);
    }
  } finally { await connection.end(); }
}

main().catch(error => { console.error(`MIGRATION_FAILED: ${error.code || error.message}: ${error.sqlMessage || error.message}`); process.exitCode = 1; });
