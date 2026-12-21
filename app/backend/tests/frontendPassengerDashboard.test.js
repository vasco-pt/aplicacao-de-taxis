const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.join(__dirname, '..', '..', '..');

const frontendHtml = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend', 'html', 'index.html'),
  'utf8'
);
const frontendCss = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend', 'css', 'index.css'),
  'utf8'
);
const frontendSource = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend', 'js', 'index.js'),
  'utf8'
);

const frontendNginxHtml = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend-nginx', 'frontend', 'html', 'index.html'),
  'utf8'
);
const frontendNginxCss = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend-nginx', 'frontend', 'css', 'index.css'),
  'utf8'
);
const frontendNginxSource = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend-nginx', 'frontend', 'js', 'index.js'),
  'utf8'
);

test('[US-05 FE.27] dashboard de passageiro tem blocos dedicados', () => {
  assert.match(frontendHtml, /id="passenger-overview"/);
  assert.match(frontendHtml, /id="passenger-active-ride-content"/);
  assert.match(frontendHtml, /id="passenger-pending-stat"/);
  assert.match(frontendHtml, /id="passenger-active-stat"/);
  assert.match(frontendHtml, /id="passenger-completed-stat"/);
  assert.match(frontendHtml, /id="passenger-billing-stat"/);
});

test('[US-05 FE.27] dashboard de passageiro usa o estado central', () => {
  assert.match(frontendSource, /function getPassengerRideCounts\(\)/);
  assert.match(frontendSource, /function getPassengerActiveRide\(\)/);
  assert.match(frontendSource, /function renderPassengerOverview\(\)/);
  assert.match(frontendSource, /elements\.passengerOverview/);
  assert.match(frontendSource, /state\.rides\.forEach/);
  assert.match(frontendSource, /state\.invoices\.forEach/);
  assert.match(frontendSource, /renderPassengerOverview\(\);/);
});

test('[US-05 FE.27] dashboard de passageiro tem layout responsivo', () => {
  assert.match(frontendCss, /\.passenger-overview/);
  assert.match(frontendCss, /\.passenger-active-route/);
  assert.match(frontendCss, /\.passenger-active-meta/);
  assert.match(frontendCss, /\.passenger-metrics-grid/);
  assert.match(frontendCss, /@media \(max-width: 760px\)[\s\S]*\.passenger-overview/);
});

test('[US-05 FE.27] copia frontend-nginx mantem dashboard de passageiro sincronizado', () => {
  assert.equal(frontendNginxHtml, frontendHtml);
  assert.equal(frontendNginxCss, frontendCss);
  assert.equal(frontendNginxSource, frontendSource);
});
