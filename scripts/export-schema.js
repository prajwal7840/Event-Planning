// Writes a schema-only db/schema.sql (tables, views, procedures; never rows) from the local database.
// mysqldump prompts for the admin password itself, so this script never sees or stores it.
require('dotenv').config();
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const MYSQL_BIN = process.env.MYSQL_BIN || 'C:/Program Files/MySQL/MySQL Server 8.0/bin';
const database = process.env.DB_NAME || 'eventplanningdb';
const adminUser = process.env.DB_ADMIN_USER || 'root';
const output = path.join(__dirname, '../db/schema.sql');
const required = {
  tables: ['account_token', 'app_user', 'audit_log', 'auth_session', 'availability_slot', 'booking', 'event', 'expense', 'invitation',
    'invitation_send_quota', 'notification', 'schema_migration', 'vendor_offering', 'vendor_profile', 'venue'],
  views: ['v_event_budget_summary', 'v_invitee_event'],
  procedures: ['sp_assert_booking_confirmable', 'sp_confirm_booking']
};

function dump() {
  if (!/^[A-Za-z0-9_]+$/.test(database) || !/^[A-Za-z0-9_]+$/.test(adminUser)) throw new Error('DB_NAME or DB_ADMIN_USER contains unsupported characters');
  const password = process.env.DB_ADMIN_PASSWORD;
  const args = ['-h', process.env.DB_HOST || 'localhost', '-P', String(process.env.DB_PORT || 3306), '-u', adminUser, ...(password ? [] : ['-p']),
    '--no-data', '--routines', '--triggers', '--skip-comments', '--no-tablespaces', '--set-gtid-purged=OFF', database];
  const env = password ? { ...process.env, MYSQL_PWD: password } : process.env;
  const result = spawnSync(path.join(MYSQL_BIN, 'mysqldump'), args, { stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`mysqldump exited with ${result.status}`);
  return result.stdout;
}

function sanitize(sql) {
  return sql
    .replace(/\r\n/g, '\n')
    .replace(/\s*DEFINER=`[^`]*`@`[^`]*`/g, '')
    .replace(/SQL SECURITY DEFINER/g, 'SQL SECURITY INVOKER')
    .replace(/(CREATE (?:PROCEDURE|FUNCTION) `[^`]+`\([^]*?\)\s*)((?:DETERMINISTIC|NOT DETERMINISTIC|READS SQL DATA|MODIFIES SQL DATA|CONTAINS SQL|NO SQL|COMMENT '[^']*'|\s)*)BEGIN/g,
      (match, head, characteristics) => /SQL SECURITY/.test(characteristics) ? match : `${head}${characteristics}SQL SECURITY INVOKER\nBEGIN`)
    .replace(/ AUTO_INCREMENT=\d+/g, '');
}

function verify(sql) {
  const problems = [];
  if (/^\s*INSERT\s/im.test(sql)) problems.push('dump contains INSERT statements');
  if (sql.includes(database)) problems.push(`dump references the local database name ${database}`);
  if (/DEFINER=/.test(sql)) problems.push('DEFINER clause survived sanitizing');
  for (const name of required.tables) if (!new RegExp(`CREATE TABLE \`${name}\``).test(sql)) problems.push(`missing table ${name}`);
  for (const name of required.views) if (!new RegExp(`VIEW \`${name}\``).test(sql)) problems.push(`missing view ${name}`);
  for (const name of required.procedures) if (!new RegExp(`CREATE PROCEDURE \`${name}\``).test(sql)) problems.push(`missing procedure ${name}`);
  if (problems.length) throw new Error(problems.join('; '));
}

try {
  const sql = sanitize(dump());
  verify(sql);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, sql);
  console.log(JSON.stringify({ output: path.relative(process.cwd(), output), bytes: sql.length, ...required }));
} catch (error) {
  console.error(`SCHEMA_EXPORT_FAILED: ${error.message}`);
  process.exitCode = 1;
}
