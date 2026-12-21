const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.join(__dirname, '..', '..', '..');

const startServicesPs1 = fs.readFileSync(
  path.join(repoRoot, 'scripts', 'start-services.ps1'),
  'utf8'
);
const startServicesSh = fs.readFileSync(
  path.join(repoRoot, 'scripts', 'start-services.sh'),
  'utf8'
);
const composeLocalSh = fs.readFileSync(
  path.join(repoRoot, 'scripts', 'compose-local.sh'),
  'utf8'
);
const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
const scriptsReadme = fs.readFileSync(path.join(repoRoot, 'scripts', 'README.md'), 'utf8');

test('[US-00 AUTO.02] script PowerShell automatiza instalacao e startup local', () => {
  assert.match(startServicesPs1, /function Assert-DockerReady/);
  assert.match(startServicesPs1, /docker info/);
  assert.match(startServicesPs1, /docker compose version/);
  assert.match(startServicesPs1, /generate-local-tls-cert\.ps1/);
  assert.match(startServicesPs1, /compose-local\.ps1'\) -ScriptArgs @\('config', '-Quiet'\)/);
  assert.match(startServicesPs1, /compose-local\.ps1'\) -ScriptArgs \$upArgs/);
  assert.match(startServicesPs1, /\/api\/health/);
  assert.match(startServicesPs1, /validate-demo\.ps1/);
});

test('[US-00 AUTO.02] script Bash automatiza instalacao e startup local', () => {
  assert.match(startServicesSh, /require_docker\(\)/);
  assert.match(startServicesSh, /docker info/);
  assert.match(startServicesSh, /docker compose version/);
  assert.match(startServicesSh, /generate-local-tls-cert\.sh/);
  assert.match(startServicesSh, /compose-local\.sh" config --quiet/);
  assert.match(startServicesSh, /compose-local\.sh" "\$\{up_args\[@\]\}"/);
  assert.match(startServicesSh, /\/api\/health/);
  assert.match(startServicesSh, /validate-demo\.ps1/);
});

test('[US-00 AUTO.02] wrappers locais incluem seed no arranque da stack', () => {
  assert.match(composeLocalSh, /docker-compose\.seed\.yml/);
});

test('[US-00 AUTO.02] documentacao referencia o arranque automatizado', () => {
  assert.match(readme, /scripts\\start-services\.ps1/);
  assert.match(readme, /US-00 AUTO\.02/);
  assert.match(scriptsReadme, /start-services\.sh` \/ `start-services\.ps1`/);
  assert.match(scriptsReadme, /validar Docker, gerar TLS, validar Compose, arrancar a stack/);
});
