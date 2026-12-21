const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.join(__dirname, '..', '..', '..');
const frontendSource = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend', 'js', 'index.js'),
  'utf8'
);
const frontendNginxSource = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend-nginx', 'frontend', 'js', 'index.js'),
  'utf8'
);
const appSource = fs.readFileSync(
  path.join(__dirname, '..', 'api', 'app.js'),
  'utf8'
);
const nginxDockerSource = fs.readFileSync(
  path.join(repoRoot, 'lb', 'nginx', 'nginx.docker.conf'),
  'utf8'
);
const frontendNginxDockerSource = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend-nginx', 'nginx', 'nginx.docker.conf'),
  'utf8'
);

test('[US-05 FE.24] frontend principal usa router SPA com History API', () => {
  assert.match(frontendSource, /const spaRoutes = \{/);
  assert.match(frontendSource, /driver: '\/dashboard\/driver'/);
  assert.match(frontendSource, /passenger: '\/dashboard\/passenger'/);
  assert.match(frontendSource, /function handleRouteChange\(\{ refresh = true \} = \{\}\)/);
  assert.match(frontendSource, /function navigateToPanel\(panel, \{ replace = false, refresh = true \} = \{\}\)/);
  assert.match(frontendSource, /window\.history\[method\]\(\{ route: path \}, '', path\);/);
  assert.match(frontendSource, /window\.addEventListener\('popstate', \(\) => handleRouteChange\(\{ refresh: true \}\)\);/);
});

test('[US-05 FE.24] copia frontend-nginx mantem o mesmo router SPA', () => {
  assert.equal(frontendNginxSource, frontendSource);
});

test('[US-05 FE.24] backend e nginx devolvem index para rotas SPA', () => {
  assert.match(appSource, /app\.get\(\['\/login', '\/dashboard', '\/dashboard\/:panel'\], sendIndex\);/);
  assert.match(nginxDockerSource, /location = \/login \{[\s\S]*try_files \/html\/index\.html =404;/);
  assert.match(nginxDockerSource, /location \^~ \/dashboard\/ \{[\s\S]*try_files \/html\/index\.html =404;/);
  assert.match(frontendNginxDockerSource, /location = \/login \{[\s\S]*try_files \/html\/index\.html =404;/);
  assert.match(frontendNginxDockerSource, /location \^~ \/dashboard\/ \{[\s\S]*try_files \/html\/index\.html =404;/);
});
