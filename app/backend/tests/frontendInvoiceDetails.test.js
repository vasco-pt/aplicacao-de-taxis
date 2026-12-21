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
const consolaHtml = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'lb', 'frontend', 'html', 'consola.html'),
  'utf8'
);

test('[US-12 INVOICE.04] frontend PDF usa snapshots completos da fatura', () => {
  assert.match(indexSource, /const rideSnapshot = invoice\.viagem \|\| null/);
  assert.match(indexSource, /const driverSnapshot = invoice\.motorista \|\| null/);
  assert.match(indexSource, /const taxiSnapshot = invoice\.taxi \|\| null/);
  assert.match(indexSource, /Pagamento:/);
  assert.match(indexSource, /Duracao:/);
  assert.match(indexSource, /Subtotal:/);
});

test('[US-12 INVOICE.04] consola mostra cliente e taxi nas faturas', () => {
  assert.match(consolaHtml, /<th>Cliente<\/th><th>Taxi<\/th>/);
  assert.match(consolaSource, /const customerLabel = \(invoice\) =>/);
  assert.match(consolaSource, /const taxiLabel = \(invoice\) =>/);
});
