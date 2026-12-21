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

test('[US-05 FE.25] frontend usa store central para estado da SPA', () => {
  assert.match(frontendSource, /function createInitialState\(\)/);
  assert.match(frontendSource, /function createStateStore\(initialStateFactory\)/);
  assert.match(frontendSource, /const appStore = createStateStore\(createInitialState\);/);
  assert.match(frontendSource, /const state = appStore\.getState\(\);/);
  assert.match(frontendSource, /const setAppState = \(patch, action\) => appStore\.setState\(patch, action\);/);
  assert.match(frontendSource, /const resetAppState = \(action\) => appStore\.resetState\(action\);/);
  assert.match(frontendSource, /const subscribeAppState = \(listener\) => appStore\.subscribe\(listener\);/);
});

test('[US-05 FE.25] sessao e painel sao persistidos por subscricao da store', () => {
  assert.match(frontendSource, /subscribeAppState\(\(_nextState, action\) => \{/);
  assert.match(frontendSource, /String\(action\)\.startsWith\('session:'\) \|\| action === 'route:panel'/);
  assert.match(frontendSource, /saveSession\(\);/);
  assert.match(frontendSource, /currentSection: state\.currentSection/);
  assert.match(frontendSource, /setAppState\(\{ currentPanel: nextPanel, currentSection: nextSection \}, 'route:panel'\);/);
  assert.match(frontendSource, /resetAppState\('session:clear'\);/);
});

test('[US-05 FE.25] dados principais sao atualizados por acoes de estado', () => {
  assert.match(frontendSource, /setAppState\(\{ rides: displayRides \}, 'data:rides-loaded'\);/);
  assert.match(frontendSource, /setAppState\(\{ rides: allRides \}, 'data:rides-loaded'\);/);
  assert.match(frontendSource, /setAppState\(\{ rides: myRides \}, 'data:rides-loaded'\);/);
  assert.match(frontendSource, /setAppState\(\{ invoices \}, 'data:invoices-loaded'\);/);
  assert.match(frontendSource, /setAppState\(\{ activeTurn \}, 'data:active-turn-updated'\);/);
  assert.match(frontendSource, /setAppState\(\{ driverTurns: turns \}, 'data:driver-turns-loaded'\);/);
  assert.match(frontendSource, /'data:gestor-loaded'/);
});

test('[US-05 FE.25] copia frontend-nginx mantem a mesma store', () => {
  assert.equal(frontendNginxSource, frontendSource);
});
