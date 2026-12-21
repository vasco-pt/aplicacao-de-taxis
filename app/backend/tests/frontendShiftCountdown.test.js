const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const countdownUtils = require('../../../lb/frontend/js/shiftCountdown');
const frontendSource = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'lb', 'frontend', 'js', 'index.js'),
  'utf8'
);
const indexHtml = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'lb', 'frontend', 'html', 'index.html'),
  'utf8'
);

test('[US-06 TURN.10] calcula tempo restante ate ao fim do turno', () => {
  const remainingMs = countdownUtils.getShiftRemainingMs(
    '2026-05-16T12:14:31.000Z',
    '2026-05-16T10:00:00.000Z'
  );

  assert.equal(remainingMs, 8071000);
});

test('[US-06 TURN.10] formata countdown com horas minutos e segundos', () => {
  assert.equal(countdownUtils.formatShiftCountdown(8071000), '02:14:31');
  assert.equal(countdownUtils.formatShiftCountdown(0), '00:00:00');
});

test('[US-06 TURN.10] turno expirado nao devolve tempo negativo', () => {
  const remainingMs = countdownUtils.getShiftRemainingMs(
    '2026-05-16T10:00:00.000Z',
    '2026-05-16T10:00:01.000Z'
  );

  assert.equal(remainingMs, 0);
});

test('[US-06 TURN.10] frontend atualiza countdown local sem polling extra', () => {
  assert.match(indexHtml, /<script src="\/js\/shiftCountdown\.js"><\/script>[\s\S]*<script src="\/js\/index\.js"><\/script>/);
  assert.match(frontendSource, /let shiftCountdownInterval = null;/);
  assert.match(frontendSource, /function startShiftCountdown\(turn\)[\s\S]*setInterval\(\(\) => updateShiftCountdown\(turn\), 1000\);/);
  assert.match(frontendSource, /function stopShiftCountdown\(\)[\s\S]*clearInterval\(shiftCountdownInterval\);/);
  assert.match(frontendSource, /id="driver-shift-countdown"[\s\S]*Turno termina em: --:--:--/);
  assert.match(frontendSource, /countdownEl\.textContent = 'Turno terminado';/);
  assert.match(frontendSource, /renderDriverTurns\(state\.driverTurns\);/);
});
