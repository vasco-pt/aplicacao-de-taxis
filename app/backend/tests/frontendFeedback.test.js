const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.join(__dirname, '..', '..', '..');
const consolaSource = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend', 'js', 'consola.js'),
  'utf8'
);
const consolaCss = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend', 'css', 'consola.css'),
  'utf8'
);
const indexSource = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend', 'js', 'index.js'),
  'utf8'
);
const indexCss = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend', 'css', 'index.css'),
  'utf8'
);
const consolaNginxSource = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend-nginx', 'frontend', 'js', 'consola.js'),
  'utf8'
);
const consolaNginxCss = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend-nginx', 'frontend', 'css', 'consola.css'),
  'utf8'
);
const indexNginxSource = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend-nginx', 'frontend', 'js', 'index.js'),
  'utf8'
);

test('[US-06 UX.06] consola usa sistema de toast para feedback visual', () => {
  assert.match(consolaSource, /getElementById\('toast-container'\)/);
  assert.match(consolaSource, /toast\.className = `toast \$\{type\}`/);
  assert.match(consolaSource, /toast-close/);
  assert.match(consolaCss, /#toast-container/);
  assert.match(consolaCss, /position: fixed/);
  assert.match(consolaCss, /\.toast\.success/);
  assert.match(consolaCss, /\.toast\.error/);
});

test('[US-06 UX.06] dashboard principal tambem usa toasts acessiveis', () => {
  assert.match(indexSource, /function showAppToast\(message, type = 'info'\)/);
  assert.match(indexSource, /getElementById\('toast-container'\)/);
  assert.match(indexSource, /toast\.setAttribute\('role', type === 'error' \? 'alert' : 'status'\)/);
  assert.match(indexSource, /toast-close/);
  assert.match(indexCss, /#toast-container/);
  assert.match(indexCss, /\.toast\.success/);
  assert.match(indexCss, /\.toast\.error/);
});

test('[US-06 UX.06] erros persistem mais tempo que sucessos na consola', () => {
  assert.match(consolaSource, /type === 'error' \? 6000 : 3000/);
});

test('[US-06 UX.06] mensagens de sucesso incluem identificador da entidade', () => {
  assert.match(consolaSource, /Motorista "\$\{data\.nome\}" criado com sucesso/);
  assert.match(consolaSource, /Passageiro "\$\{data\.nome\}" adicionado com sucesso/);
  assert.match(consolaSource, /Táxi \$\{data\.matricula\} adicionado com sucesso/);
  assert.match(consolaSource, /Motorista "\$\{driver\?\.nome \|\| ''\}" removido com sucesso/);
  assert.match(consolaSource, /Passageiro "\$\{passenger\?\.nome \|\| ''\}" removido com sucesso/);
  assert.match(consolaSource, /Táxi \$\{taxi\?\.matricula \|\| ''\} removido com sucesso/);
  assert.match(consolaSource, /Táxi atualizado com sucesso/);
});

test('[US-06 UX.06] dashboard de motorista/passageiro descarta mensagem de sucesso automaticamente', () => {
  assert.match(indexSource, /setTimeout\(\(\) => setMessage\(elements\.dashboardMessage, ''\), 4000\)/);
});

test('[US-06 UX.06] pedido de viagem mostra mensagem de sucesso', () => {
  assert.match(indexSource, /Pedido de viagem criado com sucesso/);
  assert.match(indexSource, /Fica a aguardar a resposta de um motorista/);
});

test('[US-03 RIDE.14] consola permite preco manual opcional em viagens', () => {
  assert.match(consolaSource, /id="addPreco"/);
  assert.match(consolaSource, /Vazio = calculado automaticamente/);
  assert.match(consolaSource, /data\.preco = Math\.round\(manualPrice \* 100\) \/ 100/);
});

test('[US-09 RIDE.16] motorista ve viagens pendentes ordenadas por proximidade', () => {
  assert.match(indexSource, /function sortAvailableRidesByDriverDistance\(rides\)/);
  assert.match(indexSource, /getRideDistanceFromDriver/);
  assert.match(indexSource, /sortAvailableRidesByDriverDistance\(allRides\.filter\(isAvailableRideRequest\)\)/);
});

test('[US-02 DRV.03] consola preenche localidade do motorista por codigo postal', () => {
  assert.match(consolaSource, /function bindPostalCodeAutofill\(prefix\)/);
  assert.match(consolaSource, /postalcode: postalCode/);
  assert.match(consolaSource, /cityInput\.value = lookup\.cidade/);
  assert.match(consolaSource, /bindPostalCodeAutofill\('add'\)/);
  assert.match(consolaSource, /bindPostalCodeAutofill\('edit'\)/);
});

test('[US-06 UX.06] copia frontend-nginx mantem feedback sincronizado', () => {
  assert.equal(consolaNginxSource, consolaSource);
  assert.equal(consolaNginxCss, consolaCss);
  assert.equal(indexNginxSource, indexSource);
});
