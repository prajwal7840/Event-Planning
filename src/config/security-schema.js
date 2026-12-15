const expectedMigrations = ['005_account_security_lifecycle.sql', '006_login_protection.sql', '007_invitation_quota.sql'];

async function verifySecuritySchema(pool) {
  const [rows] = await pool.execute(`SELECT migration_name FROM schema_migration
    WHERE migration_name IN ('005_account_security_lifecycle.sql', '006_login_protection.sql', '007_invitation_quota.sql')`);
  const found = new Set(rows.map(row => row.migration_name));
  const missing = expectedMigrations.filter(name => !found.has(name));
  if (missing.length) throw new Error(`Database security migrations are missing: ${missing.join(', ')}`);
}

module.exports = { verifySecuritySchema };
