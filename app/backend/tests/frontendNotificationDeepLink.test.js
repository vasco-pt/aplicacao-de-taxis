const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.join(__dirname, '..', '..', '..');
const frontendSource = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend', 'js', 'index.js'),
  'utf8'
);
const frontendCss = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend', 'css', 'index.css'),
  'utf8'
);
const frontendNginxSource = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend-nginx', 'frontend', 'js', 'index.js'),
  'utf8'
);
const frontendNginxCss = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend-nginx', 'frontend', 'css', 'index.css'),
  'utf8'
);

test('[US-06 NOTIF.04] notificacoes de viagem abrem o painel correto', () => {
  assert.match(frontendSource, /function openRideFromNotification\(notificationId\)/);
  assert.match(frontendSource, /function getNotificationTargetPanel\(notification\)/);
  assert.match(frontendSource, /notification\?\.recipientType === 'passenger'[\s\S]*return 'passenger'/);
  assert.match(frontendSource, /notification\?\.recipientType === 'driver'[\s\S]*return 'driver'/);
  assert.match(frontendSource, /navigateToPanel\(targetPanel, \{ refresh: false \}\);/);
  assert.match(frontendSource, /await refreshDashboard\(\);/);
});

test('[US-06 NOTIF.04] frontend destaca a viagem aberta pela notificacao', () => {
  assert.match(frontendSource, /focusedRideId: null/);
  assert.match(frontendSource, /function renderRideRowAttrs\(ride\)/);
  assert.match(frontendSource, /data-ride-id=/);
  assert.match(frontendSource, /function focusRideFromNotification\(rideId\)/);
  assert.match(frontendSource, /querySelectorAll\('\[data-ride-id\]'\)/);
  assert.match(frontendSource, /classList\.add\('ride-row-highlight'\)/);
  assert.match(frontendCss, /\.ride-row-highlight/);
});

test('[US-06 NOTIF.04] lista de notificacoes mostra acao abrir viagem', () => {
  assert.match(frontendSource, /notification\.rideId \? `/);
  assert.match(frontendSource, /Abrir viagem/);
  assert.match(frontendSource, /window\.openRideFromNotification/);
  assert.match(frontendSource, /window\.openRideFromNotification = openRideFromNotification;/);
  assert.match(frontendCss, /\.notification-action/);
});

test('[US-06 NOTIF.04] copia frontend-nginx mantem notificacoes sincronizadas', () => {
  assert.equal(frontendNginxSource, frontendSource);
  assert.equal(frontendNginxCss, frontendCss);
});
