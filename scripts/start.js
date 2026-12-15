// Starts the API with a named, checked-in environment profile. Profile values
// are defaults only; shell variables and the untracked .env file take priority.
const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const option = process.argv.find(value => value.startsWith('--env='));
const environment = option ? option.slice('--env='.length) : 'development';
if (!['development', 'production'].includes(environment)) {
  throw new Error('Use --env=development or --env=production');
}

const root = path.join(__dirname, '..');
const localEnv = path.join(root, '.env');
const environmentEnv = path.join(root, `.env.${environment}`);
const profile = path.join(root, 'config', 'env', `${environment}.env`);
if (fs.existsSync(localEnv)) dotenv.config({ path: localEnv });
if (fs.existsSync(environmentEnv)) dotenv.config({ path: environmentEnv, override: true });
dotenv.config({ path: profile });
// The selected command determines the runtime mode even if .env was copied
// from another environment. Security checks in server.js enforce production
// values that a local file must not weaken.
process.env.NODE_ENV = environment;

require(path.join(root, 'server.js'));
