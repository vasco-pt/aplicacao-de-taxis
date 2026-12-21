const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const indexSource = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'lb', 'frontend', 'js', 'index.js'),
  'utf8'
);
const consolaSource = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'lb', 'frontend', 'js', 'consola.js'),
  'utf8'
);
const indexHtml = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'lb', 'frontend', 'html', 'index.html'),
  'utf8'
);

test('[US-13 REFUEL.08] frontend motorista adapta formulario a litros ou kWh', () => {
  assert.match(indexHtml, /id="refuel-qty-label">Quantidade \(litros\)<\/span>/);
  assert.match(indexHtml, /id="refuel-qty"[\s\S]*placeholder="40 L"/);
  assert.match(indexSource, /function isElectricTaxi\(taxi\)/);
  assert.match(indexSource, /elements\.refuelFuel\.innerHTML = electric[\s\S]*Eletricidade/);
  assert.match(indexSource, /elements\.refuelQtyLabel\.textContent = electric \? 'Quantidade \(kWh\)' : 'Quantidade \(litros\)'/);
  assert.match(indexSource, /elements\.refuelQty\.placeholder = electric \? '65 kWh' : '40 L'/);
});

test('[US-13 REFUEL.08] consola mostra unidade persistida e ajusta modal de abastecimento', () => {
  assert.match(consolaSource, /r\.unidade_energia === 'kWh'/);
  assert.match(consolaSource, /id="addQuantidadeLabel">Quantidade \*<\/label>/);
  assert.match(consolaSource, /quantityLabel\.textContent = isElectric \? 'Quantidade \(kWh\) \*' : 'Quantidade \(litros\) \*'/);
  assert.match(consolaSource, /quantityInput\.placeholder = isElectric \? '65 kWh' : '40 L'/);
});

test('[US-13 REFUEL.09] consola permite abrir historico de abastecimentos por taxi', () => {
  assert.match(consolaSource, /viewTaxiRefuelHistory/);
  assert.match(consolaSource, /\/refuels\/taxi\/\$\{taxiId\}/);
  assert.match(consolaSource, /Histórico de abastecimentos do táxi/);
});

test('[US-13 REFUEL.07] consola cria abastecimento a partir de turno e envia datas opcionais', () => {
  assert.match(consolaSource, /id="addRefuelTurn"/);
  assert.match(consolaSource, /turn: document\.getElementById\('addRefuelTurn'\)\.value/);
  assert.match(consolaSource, /addRefuelDataInicio/);
  assert.match(consolaSource, /addRefuelDataFim/);
});
