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
const indexHtml = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend', 'html', 'index.html'),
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
const indexNginxHtml = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend-nginx', 'frontend', 'html', 'index.html'),
  'utf8'
);
const indexNginxCss = fs.readFileSync(
  path.join(repoRoot, 'lb', 'frontend-nginx', 'frontend', 'css', 'index.css'),
  'utf8'
);

test('[US-06 UX.07] toasts usam role semântico para leitores de ecrã', () => {
  assert.match(consolaSource, /toast\.setAttribute\('role', type === 'error' \? 'alert' : 'status'\)/);
  assert.match(indexSource, /toast\.setAttribute\('role', type === 'error' \? 'alert' : 'status'\)/);
});

test('[US-06 UX.07] toasts têm label textual para não depender só de cor', () => {
  assert.match(consolaSource, /TOAST_LABELS/);
  assert.match(consolaSource, /toast-label/);
  assert.match(consolaSource, /Sucesso/);
  assert.match(consolaSource, /Erro/);
});

test('[US-06 UX.07] mensagens de modal têm role e label textual', () => {
  assert.match(consolaSource, /messageDiv\.setAttribute\('role'/);
  assert.match(consolaSource, /msg-label/);
});

test('[US-06 UX.07] mensagens inline têm atributos ARIA', () => {
  assert.match(indexHtml, /id="login-error"[^>]*role="alert"/);
  assert.match(indexHtml, /id="dashboard-error"[^>]*role="alert"/);
  assert.match(indexHtml, /id="dashboard-message"[^>]*role="status"/);
  assert.match(indexHtml, /id="gestor-error"[^>]*role="alert"/);
  assert.match(indexHtml, /aria-live="assertive"/);
  assert.match(indexHtml, /aria-live="polite"/);
  assert.match(indexHtml, /aria-atomic="true"/);
});

test('[US-06 UX.07] botão de fechar toast é acessível por teclado', () => {
  assert.match(consolaCss, /toast-close:focus-visible/);
  assert.match(indexCss, /toast-close:focus-visible/);
  assert.match(consolaCss, /outline/);
});

test('[US-06 UX.07] mensagens inline têm indicador visual independente de cor', () => {
  assert.match(indexCss, /\.message\.error::before/);
  assert.match(indexCss, /\.message\.success::before/);
});

test('[US-06 UX.07] cópia frontend-nginx mantém acessibilidade sincronizada', () => {
  assert.equal(consolaNginxSource, consolaSource);
  assert.equal(consolaNginxCss, consolaCss);
  assert.equal(indexNginxHtml, indexHtml);
  assert.equal(indexNginxCss, indexCss);
});
