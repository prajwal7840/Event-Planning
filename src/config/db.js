const mysql = require("mysql2/promise");
const fs = require('fs');
const { getConfig } = require('./env');

const config = getConfig();
const db = config.database;

const pool = mysql.createPool({
  host: db.host, port: db.port, user: db.user, password: db.password, database: db.name,
  waitForConnections: true,
  connectionLimit: db.connectionLimit,
  queueLimit: db.queueLimit,
  connectTimeout: db.connectTimeoutMs,
  dateStrings: true,
  ssl: db.ssl ? {
    rejectUnauthorized: db.rejectUnauthorized,
    ...(db.sslCaFile ? { ca: fs.readFileSync(db.sslCaFile, 'utf8') } : {})
  } : undefined
});

module.exports = pool;
