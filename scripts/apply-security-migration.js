require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

async function main() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', database: process.env.DB_NAME || 'eventplanningdb', multipleStatements: true
  });
  try {
    const sql = fs.readFileSync(path.join(__dirname, '../migrations/005_account_security_lifecycle.sql'), 'utf8');
    await connection.query(sql);
    console.log('Applied migration 005_account_security_lifecycle.sql');
  } finally { await connection.end(); }
}

main().catch(error => { console.error(`MIGRATION_FAILED: ${error.code || error.message}`); process.exitCode = 1; });
