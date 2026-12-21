const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const frontendSource = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'lb', 'frontend', 'js', 'index.js'),
  'utf8'
);
const consoleSource = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'lb', 'frontend', 'js', 'consola.js'),
  'utf8'
);

test('[RIDE.12] frontend emite evento quando cria notificacoes de viagem', () => {
  assert.match(frontendSource, /const notificationsChangedEvent = 'ptir-taxi-notifications-changed';/);
  assert.match(frontendSource, /function notifyNotificationsChanged\(notifications\)/);
  assert.match(frontendSource, /window\.dispatchEvent\(new CustomEvent\(notificationsChangedEvent/);
  assert.match(frontendSource, /function saveNotifications\(notifications\)[\s\S]*notifyNotificationsChanged\(savedNotifications\);/);
});

test('[RIDE.12] frontend reage a notificacoes de nova viagem e atualiza lista disponivel', () => {
  assert.match(frontendSource, /function isRideAvailabilityNotification\(notification\)[\s\S]*recipientType === 'driver'[\s\S]*rideId/);
  assert.match(frontendSource, /function hasRideAvailabilityNotificationForCurrentDriver\(notifications\)/);
  assert.match(frontendSource, /state\.currentPanel !== 'driver'/);
  assert.match(frontendSource, /notificationMatchesCurrentUser\(notification\)/);
  assert.match(frontendSource, /refreshAvailableRidesFromNotification\(\);/);
  assert.match(frontendSource, /window\.addEventListener\('storage', handleNotificationsChanged\);/);
  assert.match(frontendSource, /window\.addEventListener\(notificationsChangedEvent, handleNotificationsChanged\);/);
});

test('[RIDE.12] refresh imediato reutiliza loadRides sem duplicar pedidos concorrentes', () => {
  assert.match(frontendSource, /let availableRidesRefreshPromise = null;/);
  assert.match(frontendSource, /if \(availableRidesRefreshPromise\)[\s\S]*return availableRidesRefreshPromise;/);
  assert.match(frontendSource, /availableRidesRefreshPromise = loadRides\(\)/);
  assert.match(frontendSource, /renderTableRows\(\s*elements\.pendingRidesTable/);
});

test('[RIDE.05] frontend permite motorista iniciar viagem aceite', () => {
  assert.match(frontendSource, /accepted:\s*\[[\s\S]*action:\s*'arrive',\s*label:\s*'Iniciar'[\s\S]*action:\s*'cancel',\s*label:\s*'Cancelar aceitacao'[\s\S]*\]/);
  assert.match(frontendSource, /path:\s*`\/api\/rides\/\$\{rideId\}\/start`/);
});

test('[RIDE.12] consola publica notificacao quando admin cria viagem disponivel', () => {
  assert.match(consoleSource, /const NOTIFICATIONS_STORAGE_KEY = 'ptir-taxi-notifications';/);
  assert.match(consoleSource, /function addAvailableRideNotification\(ride\)/);
  assert.match(consoleSource, /recipientType: 'driver'/);
  assert.match(consoleSource, /rideId: ride\._id/);
  assert.match(consoleSource, /const createdRide = await response\.json\(\);[\s\S]*addAvailableRideNotification\(createdRide\);/);
});
