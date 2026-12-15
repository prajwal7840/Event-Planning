// Builds dist/gather-release-<UTC timestamp>.tar.gz from an explicit allow-list (no .env, tests, reports or node_modules).
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const include = ['server.js', 'package.json', 'package-lock.json', 'openapi.yaml', 'src', 'public', 'scripts', 'migrations', 'db', 'config', 'deploy'];
const forbidden = [/(^|\/)\.env(\.|$)/, /\.local\.env$/, /(^|\/)node_modules\//, /\.pem$/, /\.key$/];

function walk(entry) {
  const full = path.join(root, entry);
  if (!fs.statSync(full).isDirectory()) return [entry];
  return fs.readdirSync(full).flatMap(name => walk(path.posix.join(entry, name)));
}

const files = include.filter(entry => fs.existsSync(path.join(root, entry))).flatMap(walk);
const problems = [];
for (const file of files) {
  if (forbidden.some(pattern => pattern.test(file))) problems.push(`forbidden file: ${file}`);
  if (/\.(sh|service|timer|conf|template)$|^deploy\/bin\//.test(file) && fs.readFileSync(path.join(root, file), 'utf8').includes('\r')) problems.push(`CRLF line endings: ${file}`);
}
for (const required of ['db/schema.sql', 'deploy/provision.sh', 'deploy/launch.sh', 'deploy/bin/gather-start']) {
  if (!files.includes(required)) problems.push(`missing ${required}`);
}
if (problems.length) { console.error(`PACKAGE_FAILED: ${problems.join('; ')}`); process.exit(1); }

const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13) + 'Z';
const output = `dist/gather-release-${stamp}.tar.gz`;
const list = 'dist/.release-files.txt';
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, list), files.join('\n') + '\n');
// Relative paths only: GNU tar (Git Bash) treats "C:\..." as a remote host.
try { execFileSync('tar', ['-czf', output, '-T', list], { cwd: root, stdio: 'inherit' }); } finally { fs.rmSync(path.join(root, list), { force: true }); }
console.log(JSON.stringify({ output, files: files.length, bytes: fs.statSync(path.join(root, output)).size }));
