const authLoginEndpoint = '/api/auth/login';
const sessionStorageKey = 'ptir-taxi-session';
const notificationsStorageKey = 'ptir-taxi-notifications';
const notificationsChangedEvent = 'ptir-taxi-notifications-changed';
const POLL_INTERVAL_MS = 15000;
const DEFAULT_MAP_CENTER = [38.7223, -9.1393]; // Lisboa
let pollingInterval = null;
let availableRidesRefreshPromise = null;
let shiftCountdownInterval = null;
let rideMapState = {
  map: null,
  originMarker: null,
  destinationMarker: null,
  activePoint: 'origin',
  reverseLookupSequence: { origin: 0, destination: 0 }
};
const consoleRoute = '/consola';
const sessionExpiredMessage = 'Sessao expirada. Faz login novamente.';
const TOAST_LABELS = {
  success: 'Sucesso',
  error: 'Erro',
  info: 'Info'
};
const spaRoutes = {
  home: '/',
  login: '/login',
  signup: '/signup',
  dashboard: '/dashboard',
  admin: '/dashboard/admin',
  gestor: '/dashboard/gestor',
  driver: '/dashboard/driver',
  passenger: '/dashboard/passenger'
};
const panelRoutes = {
  admin: spaRoutes.admin,
  gestor: spaRoutes.gestor,
  driver: spaRoutes.driver,
  passenger: spaRoutes.passenger
};

function createInitialState() {
  return {
    token: '',
    user: null,
    rides: [],
    invoices: [],
    driverTurns: [],
    driverRefuels: [],
    activeTurn: null,
    gestorTurns: [],
    gestorDrivers: [],
    gestorTaxis: [],
    gestorCarsData: [],
    gestorCarFilter: 'todos',
    gestorCarSearch: '',
    pendingInvoiceRideId: null,
    focusedRideId: null,
    loginTime: null,
    currentPanel: 'driver', // 'admin' | 'gestor' | 'driver' | 'passenger'
    currentSection: '',
    editingProfile: false
  };
}

function createStateStore(initialStateFactory) {
  const stateRef = initialStateFactory();
  const subscribers = new Set();

  function notify(action) {
    subscribers.forEach((listener) => listener(stateRef, action));
  }

  return {
    getState() {
      return stateRef;
    },
    setState(patch, action = 'state:update') {
      const nextPatch = typeof patch === 'function' ? patch(stateRef) : patch;
      Object.assign(stateRef, nextPatch);
      notify(action);
      return stateRef;
    },
    resetState(action = 'state:reset') {
      Object.keys(stateRef).forEach((key) => {
        delete stateRef[key];
      });
      Object.assign(stateRef, initialStateFactory());
      notify(action);
      return stateRef;
    },
    subscribe(listener) {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    }
  };
}

const appStore = createStateStore(createInitialState);
const state = appStore.getState();
const setAppState = (patch, action) => appStore.setState(patch, action);
const resetAppState = (action) => appStore.resetState(action);
const subscribeAppState = (listener) => appStore.subscribe(listener);

const elements = {
  loginView: document.getElementById('login-view'),
  dashboardView: document.getElementById('dashboard-view'),
  loginForm: document.getElementById('login-form'),
  loginButton: document.getElementById('login-button'),
  siteUserCard: document.getElementById('site-user-card'),
  siteUserLabel: document.getElementById('site-user-label'),
  siteUserName: document.getElementById('site-user-name'),
  siteUserRole: document.getElementById('site-user-role'),
  siteSectionNav: document.getElementById('site-section-nav'),
  consoleLink: document.getElementById('console-link'),
  loginError: document.getElementById('login-error'),
  dashboardError: document.getElementById('dashboard-error'),
  dashboardMessage: document.getElementById('dashboard-message'),
  sessionStatus: document.getElementById('session-status'),
  signupView: document.getElementById('signup-view'),
  signupForm: document.getElementById('signup-form'),
  signupButton: document.getElementById('signup-button'),
  signupError: document.getElementById('signup-error'),
  signupRoleDriver: document.getElementById('signup-role-driver'),
  signupDriverFields: document.getElementById('signup-driver-fields'),
  accountSummary: document.getElementById('driver-summary'),
  adminSummary: document.getElementById('admin-summary'),
  adminConsoleLink: document.getElementById('admin-console-link'),
  dashboardStats: document.getElementById('dashboard-stats'),
  dashboardCards: document.getElementById('dashboard-cards'),
  dashboardTitle: document.getElementById('dashboard-title'),
  dashboardSubtitle: document.getElementById('dashboard-subtitle'),
  notificationsCard: document.getElementById('notifications-card'),
  notificationsCount: document.getElementById('notifications-count'),
  notificationsList: document.getElementById('notifications-list'),
  clearNotificationsButton: document.getElementById('clear-notifications-button'),
  passengerOverview: document.getElementById('passenger-overview'),
  passengerActiveRideCard: document.getElementById('passenger-active-ride-card'),
  passengerActiveRideContent: document.getElementById('passenger-active-ride-content'),
  passengerActiveStatus: document.getElementById('passenger-active-status'),
  passengerPendingStat: document.getElementById('passenger-pending-stat'),
  passengerActiveStat: document.getElementById('passenger-active-stat'),
  passengerCompletedStat: document.getElementById('passenger-completed-stat'),
  passengerBillingStat: document.getElementById('passenger-billing-stat'),
  rideRequestCard: document.getElementById('ride-request-card'),
  rideRequestForm: document.getElementById('ride-request-form'),
  rideRequestButton: document.getElementById('ride-request-button'),
  requestKm: document.getElementById('request-km'),
  rideMap: document.getElementById('ride-map'),
  mapPickerStatus: document.getElementById('map-picker-status'),
  useCurrentLocationButton: document.getElementById('use-current-location-button'),
  pickOriginButton: document.getElementById('pick-origin-button'),
  pickDestinationButton: document.getElementById('pick-destination-button'),
  originRua: document.getElementById('origin-rua'),
  originLote: document.getElementById('origin-lote'),
  originCidade: document.getElementById('origin-cidade'),
  originLat: document.getElementById('origin-lat'),
  originLng: document.getElementById('origin-lng'),
  destRua: document.getElementById('dest-rua'),
  destLote: document.getElementById('dest-lote'),
  destCidade: document.getElementById('dest-cidade'),
  destLat: document.getElementById('dest-lat'),
  destLng: document.getElementById('dest-lng'),
  ridesCard: document.getElementById('rides-card'),
  userNameLabel: document.getElementById('user-name-label'),
  rideTotalLabel: document.getElementById('ride-total-label'),
  ridesCount: document.getElementById('rides-count'),
  ridesColParty: document.getElementById('rides-col-party'),
  ridesColExtra: document.getElementById('rides-col-extra'),
  invoicesCount: document.getElementById('invoices-count'),
  driverNameStat: document.getElementById('driver-name-stat'),
  rideTotalStat: document.getElementById('ride-total-stat'),
  lastUpdatedStat: document.getElementById('last-updated-stat'),
  ridesTable: document.getElementById('rides-table'),
  refreshDashboardButton: document.getElementById('refresh-dashboard-button'),
  invoicesCard: document.getElementById('invoices-card'),
  invoicesTable: document.getElementById('invoices-table'),
  switchToGestorButton: document.getElementById('switch-to-gestor-button'),
  switchToPassengerButton: document.getElementById('switch-to-passenger-button'),
  switchToDriverButton: document.getElementById('switch-to-driver-button'),
  logoutButton: document.getElementById('logout-button'),
  gestorSummary: document.getElementById('gestor-summary'),
  gestorPanel: document.getElementById('gestor-panel'),
  gestorTurnsCount: document.getElementById('gestor-turns-count'),
  gestorTurnsTable: document.getElementById('gestor-turns-table'),
  refreshGestorButton: document.getElementById('refresh-gestor-button'),
  createTurnForm: document.getElementById('create-turn-form'),
  createTurnButton: document.getElementById('create-turn-button'),
  turnDriverSelect: document.getElementById('turn-driver'),
  turnTaxiSelect: document.getElementById('turn-taxi'),
  gestorError: document.getElementById('gestor-error'),
  turnDate: document.getElementById('turn-date'),
  turnTime: document.getElementById('turn-time'),
  turnDuration: document.getElementById('turn-duration'),
  turnEndDisplay: document.getElementById('turn-end-display'),
  driverActiveTurnCard: document.getElementById('driver-active-turn-card'),
  driverPendingRidesCard: document.getElementById('driver-pending-rides-card'),
  pendingRidesCount: document.getElementById('pending-rides-count'),
  pendingRidesTable: document.getElementById('pending-rides-table'),
  refreshPendingRidesButton: document.getElementById('refresh-pending-rides-button'),
  invoiceModal: document.getElementById('invoice-modal'),
  invoiceSimplificadaBtn: document.getElementById('invoice-simplificada-button'),
  invoiceCompletaBtn: document.getElementById('invoice-completa-button'),
  driverActiveTurnContent: document.getElementById('driver-active-turn-content'),
  driverRefuelCard: document.getElementById('driver-refuel-card'),
  driverRefuelState: document.getElementById('driver-refuel-state'),
  driverRefuelForm: document.getElementById('driver-refuel-form'),
  driverRefuelButton: document.getElementById('driver-refuel-button'),
  driverRefuelsCount: document.getElementById('driver-refuels-count'),
  driverRefuelsTable: document.getElementById('driver-refuels-table'),
  refuelFuel: document.getElementById('refuel-fuel'),
  refuelQty: document.getElementById('refuel-qty'),
  refuelQtyLabel: document.getElementById('refuel-qty-label'),
  driverTurnsCard: document.getElementById('driver-turns-card'),
  driverTurnsCount: document.getElementById('driver-turns-count'),
  driverTurnsTable: document.getElementById('driver-turns-table'),
  refreshDriverTurnsButton: document.getElementById('refresh-driver-turns-button'),
  profileOverlay: document.getElementById('profile-overlay'),
  profileDrawer: document.getElementById('profile-drawer'),
  profileDrawerClose: document.getElementById('profile-drawer-close'),
  profileDataList: document.getElementById('profile-data-list'),
  editProfileBtn: document.getElementById('edit-profile-btn'),
  profileLogoutBtn: document.getElementById('profile-logout-btn'),
  editProfileView: document.getElementById('edit-profile-view'),
  editProfileForm: document.getElementById('edit-profile-form'),
  editProfileError: document.getElementById('edit-profile-error'),
  editProfileMessage: document.getElementById('edit-profile-message'),
  editProfileSubmit: document.getElementById('edit-profile-submit'),
  editProfileCancel: document.getElementById('edit-profile-cancel'),
  epDriverFields: document.getElementById('ep-driver-fields'),
  gestorTurnsSection: document.getElementById('gestor-turns-section'),
  gestorCarsSection: document.getElementById('gestor-cars-section'),
  createCarForm: document.getElementById('create-car-form'),
  createCarButton: document.getElementById('create-car-button'),
  gestorCarError: document.getElementById('gestor-car-error'),
  refreshCarsButton: document.getElementById('refresh-cars-button'),
  carSearchInput: document.getElementById('car-search'),
  gestorCarsCount: document.getElementById('gestor-cars-count'),
  gestorCarsList: document.getElementById('gestor-cars-list'),
  carDetailModal: document.getElementById('car-detail-modal'),
  carDetailContent: document.getElementById('car-detail-content'),
  carDetailTitle: document.getElementById('car-detail-title'),
  carDetailClose: document.getElementById('car-detail-close'),
  carDetailBack: document.getElementById('car-detail-back'),
  carRefuelsModal: document.getElementById('car-refuels-modal'),
  carRefuelsContent: document.getElementById('car-refuels-content'),
  carRefuelsTitle: document.getElementById('car-refuels-title'),
  carRefuelsClose: document.getElementById('car-refuels-close'),
  carRefuelsBack: document.getElementById('car-refuels-back'),
  carTurnsModal: document.getElementById('car-turns-modal'),
  carTurnsContent: document.getElementById('car-turns-content'),
  carTurnsTitle: document.getElementById('car-turns-title'),
  carTurnsClose: document.getElementById('car-turns-close'),
  carTurnsBack: document.getElementById('car-turns-back'),
  carRidesModal: document.getElementById('car-rides-modal'),
  carRidesContent: document.getElementById('car-rides-content'),
  carRidesTitle: document.getElementById('car-rides-title'),
  carRidesClose: document.getElementById('car-rides-close'),
  carRidesBack: document.getElementById('car-rides-back'),
  carDetailDelete: document.getElementById('car-detail-delete')
};

function saveSession() {
  if (!state.token || !state.user) {
    localStorage.removeItem(sessionStorageKey);
    return;
  }

  localStorage.setItem(sessionStorageKey, JSON.stringify({
    token: state.token,
    user: state.user,
    currentPanel: state.currentPanel,
    currentSection: state.currentSection
  }));
}

subscribeAppState((_nextState, action) => {
  if (String(action).startsWith('session:') || action === 'route:panel' || action === 'route:section') {
    saveSession();
  }
});

function restoreSession() {
  const rawSession = localStorage.getItem(sessionStorageKey);

  if (!rawSession) {
    return false;
  }

  try {
    const parsedSession = JSON.parse(rawSession);

    if (!parsedSession.token || !parsedSession.user) {
      localStorage.removeItem(sessionStorageKey);
      return false;
    }

    const restoredRole = parsedSession.user?.role;
    setAppState({
      token: parsedSession.token,
      user: parsedSession.user,
      loginTime: new Date(),
      currentPanel: parsedSession.currentPanel ||
        (restoredRole === 'admin' ? 'admin' : restoredRole === 'gestor' ? 'gestor' : (parsedSession.user?.type === 'passenger' ? 'passenger' : 'driver')),
      currentSection: parsedSession.currentSection || ''
    }, 'session:restore');
    return true;
  } catch (error) {
    localStorage.removeItem(sessionStorageKey);
    return false;
  }
}

function clearSession() {
  stopPolling();
  stopShiftCountdown();
  resetAppState('session:clear');
}

function isDualRole() {
  const roles = state.user?.roles || [];
  const hasPassenger = roles.includes('passenger') || state.user?.type === 'passenger';
  const hasOthers = roles.some(r => r !== 'passenger');
  return hasPassenger && hasOthers;
}

function getEffectiveDriverId() {
  if (state.user?.driverId) return normalizeId(state.user.driverId);
  return normalizeId(state.user?._id || state.user?.id);
}

function getCurrentPassengerId() {
  const id = state.user?.passengerId || state.user?._id || state.user?.id;
  return normalizeId(id);
}

function switchToPanel(panel) {
  navigateToPanel(panel);
}

function getCurrentUserId() {
  return normalizeId(state.user?._id || state.user?.id);
}

function loadNotifications() {
  const rawNotifications = localStorage.getItem(notificationsStorageKey);

  if (!rawNotifications) {
    return [];
  }

  try {
    const notifications = JSON.parse(rawNotifications);
    return Array.isArray(notifications) ? notifications : [];
  } catch (error) {
    localStorage.removeItem(notificationsStorageKey);
    return [];
  }
}

function notifyNotificationsChanged(notifications) {
  window.dispatchEvent(new CustomEvent(notificationsChangedEvent, {
    detail: { notifications }
  }));
}

function saveNotifications(notifications) {
  const savedNotifications = notifications.slice(0, 80);
  localStorage.setItem(notificationsStorageKey, JSON.stringify(savedNotifications));
  notifyNotificationsChanged(savedNotifications);
}

function hasDriverRole() {
  return Boolean(
    state.user?.roles?.includes('driver') ||
    state.user?.type === 'driver' ||
    state.user?.role === 'driver'
  );
}

function hasPassengerRole() {
  return Boolean(
    state.user?.roles?.includes('passenger') ||
    state.user?.type === 'passenger' ||
    state.user?.role === 'passenger'
  );
}

function getNotificationTargetForCurrentUser() {
  if (isPassengerSession()) {
    const passId = getCurrentPassengerId();
    return passId ? { type: 'passenger', id: passId } : null;
  }

  if (state.user && !isAdminSession() && !isGestorSession()) {
    const driverId = getEffectiveDriverId();
    return driverId ? { type: 'driver', id: driverId } : null;
  }

  return null;
}

async function pollForUpdates() {
  if (!state.token) return;
  try {
    // Atualiza dados do utilizador (roles, etc) para refletir mudanças sem re-logar
    const meResponse = await apiFetch('/api/auth/me');
    if (meResponse && meResponse.user) {
      setAppState({ user: { ...state.user, ...meResponse.user } }, 'session:refresh-user');
      if (!state.editingProfile) renderApp();
    }

    if (hasDriverRole()) {
      await loadDriverTurns();
    }
    if (isGestorSession()) {
      await loadGestorData();
    } else if (isPassengerSession()) {
      await Promise.all([loadRides(), loadInvoices()]);
      checkPendingInvoices();
    } else if (!isAdminSession()) {
      await loadRides();
    }
    setLastUpdated();
    renderNotifications();
  } catch (_e) {
    // silencioso — nao interrompe o utilizador
  }
}

function startPolling() {
  stopPolling();
  if (!state.token) return;
  pollingInterval = setInterval(pollForUpdates, POLL_INTERVAL_MS);
  if (window.WsClient) WsClient.connect();
}

function stopPolling() {
  if (pollingInterval !== null) {
    clearInterval(pollingInterval);
    pollingInterval = null;
  }
  if (window.WsClient) WsClient.disconnect();
}

if (window.WsClient) {
  WsClient.on('ride:created', () => { if (state.token) refreshDashboard(); });
  WsClient.on('ride:updated', () => { if (state.token) refreshDashboard(); });
}

function notificationMatchesCurrentUser(notification) {
  const target = getNotificationTargetForCurrentUser();

  if (!target) {
    return false;
  }

  if (notification.recipientType !== target.type) {
    return false;
  }

  return !notification.recipientId || normalizeId(notification.recipientId) === target.id;
}

function addNotification(notification) {
  const notifications = loadNotifications();

  saveNotifications([
    {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      createdAt: new Date().toISOString(),
      ...notification
    },
    ...notifications
  ]);
}

function isRideAvailabilityNotification(notification) {
  return notification?.recipientType === 'driver' && Boolean(notification.rideId);
}

function hasRideAvailabilityNotificationForCurrentDriver(notifications) {
  if (!state.token || state.currentPanel !== 'driver' || !hasDriverRole()) {
    return false;
  }

  return notifications.some((notification) =>
    isRideAvailabilityNotification(notification) && notificationMatchesCurrentUser(notification)
  );
}

async function refreshAvailableRidesFromNotification() {
  if (availableRidesRefreshPromise) {
    return availableRidesRefreshPromise;
  }

  availableRidesRefreshPromise = loadRides()
    .then(setLastUpdated)
    .catch(() => {
      // Mantem o polling como fallback sem interromper a sessao do motorista.
    })
    .finally(() => {
      availableRidesRefreshPromise = null;
    });

  return availableRidesRefreshPromise;
}

function handleNotificationsChanged(event) {
  if (event?.key && event.key !== notificationsStorageKey) {
    return;
  }

  const notifications = Array.isArray(event?.detail?.notifications)
    ? event.detail.notifications
    : loadNotifications();

  renderNotifications();

  if (hasRideAvailabilityNotificationForCurrentDriver(notifications)) {
    refreshAvailableRidesFromNotification();
  }
}

function addPassengerRideNotifications(ride, title, message) {
  const passengers = Array.isArray(ride?.passenger) ? ride.passenger : [ride?.passenger].filter(Boolean);

  passengers.forEach((passenger) => {
    const passengerId = normalizeId(passenger?._id || passenger);

    if (!passengerId) {
      return;
    }

    addNotification({
      recipientType: 'passenger',
      recipientId: passengerId,
      rideId: ride._id,
      title,
      message
    });
  });
}

function detectPassengerRideStatusChanges(previousRides, newRides) {
  if (!isPassengerSession() || !previousRides.length) return;

  newRides.forEach((newRide) => {
    const prev = previousRides.find((r) => normalizeId(r._id) === normalizeId(newRide._id));
    if (!prev || prev.status === newRide.status) return;

    if (prev.status === 'pending' && newRide.status === 'accepted') {
      const driverName = formatPersonName(newRide.acceptedBy || newRide.driver);
      addPassengerRideNotifications(
        newRide,
        'Viagem aceite',
        `O motorista ${driverName} aceitou a tua viagem. Clica em "Motorista chegou" quando ele chegar.`
      );
    }

    if (prev.status === 'accepted' && newRide.status === 'ongoing') {
      addPassengerRideNotifications(
        newRide,
        'Viagem em curso',
        'Voce entrou no carro, a viagem esta em curso agora.'
      );
    }

    if (prev.status === 'ongoing' && newRide.status === 'completed') {
      addPassengerRideNotifications(
        newRide,
        'Viagem concluida',
        'A tua viagem foi concluida. Seleciona o tipo de fatura.'
      );
    }
  });
}

function clearCurrentUserNotifications() {
  const remainingNotifications = loadNotifications().filter((notification) => !notificationMatchesCurrentUser(notification));
  saveNotifications(remainingNotifications);
  renderNotifications();
}

function getNotificationById(notificationId) {
  const normalizedNotificationId = normalizeId(notificationId);
  return loadNotifications().find((notification) => normalizeId(notification.id) === normalizedNotificationId) || null;
}

function getNotificationTargetPanel(notification) {
  if (notification?.recipientType === 'passenger') return 'passenger';
  if (notification?.recipientType === 'driver') return 'driver';
  return state.currentPanel || getDefaultPanelForUser();
}

function clearRideFocusHighlights() {
  document
    .querySelectorAll('.ride-row-highlight')
    .forEach((element) => element.classList.remove('ride-row-highlight'));
}

function findRideElement(rideId) {
  const normalizedRideId = normalizeId(rideId);
  if (!normalizedRideId) return null;

  return Array.from(document.querySelectorAll('[data-ride-id]'))
    .find((element) => normalizeId(element.dataset.rideId) === normalizedRideId) || null;
}

function focusRideFromNotification(rideId) {
  const normalizedRideId = normalizeId(rideId);
  setAppState({ focusedRideId: normalizedRideId }, 'ui:notification-ride-focus');
  clearRideFocusHighlights();

  const target = findRideElement(normalizedRideId);
  if (!target) {
    setMessage(elements.dashboardMessage, '');
    setMessage(elements.dashboardError, 'A viagem da notificacao nao esta visivel neste painel.');
    return false;
  }

  target.classList.add('ride-row-highlight');
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setMessage(elements.dashboardError, '');
  setMessage(elements.dashboardMessage, 'Viagem aberta a partir da notificacao.');
  return true;
}

async function openRideFromNotification(notificationId) {
  const notification = getNotificationById(notificationId);

  if (!notification?.rideId) {
    setMessage(elements.dashboardError, 'Esta notificacao nao tem viagem associada.');
    return;
  }

  const targetPanel = getNotificationTargetPanel(notification);
  navigateToPanel(targetPanel, { refresh: false });

  try {
    await refreshDashboard();
    focusRideFromNotification(notification.rideId);
    renderNotifications();
  } catch (error) {
    setMessage(elements.dashboardError, normalizeErrorMessage(error));
  }
}

function parseValidationError(message) {
  // Mongoose validation errors: "Model validation failed: field: msg, field: msg"
  const match = message.match(/validation failed:\s*(.+)$/i);
  if (!match) return null;
  return match[1]
    .split(/,(?=\s*\w[\w.]*:)/)
    .map((part) => part.replace(/^[\w.]+:\s*/, '').trim())
    .filter(Boolean)
    .join(' | ');
}

function normalizeErrorMessage(error, fallback = 'Erro ao processar pedido') {
  const rawMessage = typeof error === 'string' ? error : (error?.message || fallback);
  const message = String(rawMessage || fallback).trim();
  const lower = message.toLowerCase();

  if (lower.includes('invalid credentials') || lower.includes('invalid credential') || lower.includes('credenciais invalidas')) {
    return 'Credenciais invalidas';
  }

  if (
    lower.includes('invalid or expired token') ||
    lower.includes('authentication required') ||
    lower.includes('sessao invalida ou expirada') ||
    lower.includes('autenticacao obrigatoria') ||
    lower === 'token expired'
  ) {
    return sessionExpiredMessage;
  }

  if (lower.includes('access denied') || lower.includes('nao tem permissoes')) {
    return 'Sem permissao para aceder a estes dados';
  }

  if (lower.includes('failed to fetch') || lower.includes('networkerror')) {
    return 'Erro de ligacao ao servidor';
  }

  // Mongoose validation errors — show the individual messages, not a generic label
  const parsed = parseValidationError(message);
  if (parsed) return parsed;

  return message.length > 240 ? fallback : message;
}

function setFieldError(target, message) {
  const field = typeof target === 'string' ? document.getElementById(target) : target;
  if (!field) return;
  const parent = field.parentElement;
  const existing = parent?.querySelector('.field-error');
  if (existing) existing.remove();
  field.classList.remove('field-invalid');
  if (!message) return;
  const span = document.createElement('span');
  span.className = 'field-error';
  span.setAttribute('role', 'alert');
  span.textContent = message;
  field.insertAdjacentElement('afterend', span);
  field.classList.add('field-invalid');
}

function clearFieldErrors(formEl) {
  if (!formEl) return;
  formEl.querySelectorAll('.field-error').forEach((el) => el.remove());
  formEl.querySelectorAll('.field-invalid').forEach((el) => el.classList.remove('field-invalid'));
}

// Validação de campos do signup — fonte única usada no submit e nos listeners blur/input.
// Devolve string de erro ou null se válido.
function validateSignupField(name, value, roles) {
  switch (name) {
    case 'nome':
      return value.trim() ? null : 'Nome e obrigatorio';
    case 'nif': {
      const v = value.trim();
      if (!v) return 'NIF e obrigatorio';
      if (!/^\d{9}$/.test(v)) return 'NIF deve ter exactamente 9 digitos numericos';
      return null;
    }
    case 'email': {
      const v = value.trim();
      if (!v) return 'Email e obrigatorio';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return 'Email invalido (ex: nome@dominio.com)';
      return null;
    }
    case 'password':
      if (!value) return 'Password e obrigatoria';
      if (!/^(?=.*[A-Za-z])(?=.*\d).{6,}$/.test(value)) return 'Minimo 6 caracteres com letras e numeros (ex: abc123)';
      return null;
    case 'driver_birth': {
      if (!roles || !roles.includes('driver')) return null;
      const year = Number(value);
      const maxYear = new Date().getFullYear() - 18;
      if (!year || !Number.isInteger(year) || year < 1900 || year > new Date().getFullYear()) return 'Ano de nascimento invalido (ex: 1995)';
      if (year > maxYear) return 'Tens de ter pelo menos 18 anos para ser motorista';
      return null;
    }
    case 'driver_zip': {
      if (!roles || !roles.includes('driver')) return null;
      const v = value.trim();
      if (!v) return 'Codigo postal e obrigatorio';
      if (!/^\d{4}-\d{3}$/.test(v)) return 'Codigo postal invalido (ex: 1000-001)';
      return null;
    }
    default:
      return null;
  }
}

function getRecordTimestamp(record, fields) {
  for (const field of fields) {
    const value = record?.[field];
    if (!value) continue;

    const timestamp = new Date(value).getTime();
    if (!Number.isNaN(timestamp)) {
      return timestamp;
    }
  }

  return null;
}

function sortByNewest(records, fields) {
  if (!Array.isArray(records)) {
    return [];
  }

  return [...records].sort((a, b) => {
    const timestampA = getRecordTimestamp(a, fields);
    const timestampB = getRecordTimestamp(b, fields);

    if (timestampA === null || timestampB === null) {
      return 0;
    }

    return timestampB - timestampA;
  });
}

function isFileProtocol() {
  return window.location.protocol === 'file:';
}

function userHasRole(role) {
  return state.user?.role === role ||
    state.user?.type === role ||
    (Array.isArray(state.user?.roles) && state.user.roles.includes(role));
}

function userCanOpenPanel(panel) {
  if (!state.user) return false;
  if (panel === 'admin') return userHasRole('admin');
  if (panel === 'gestor') return userHasRole('gestor');
  if (panel === 'driver') return userHasRole('driver');
  if (panel === 'passenger') return userHasRole('passenger');
  return false;
}

function getDefaultPanelForUser() {
  if (userHasRole('admin')) return 'admin';
  if (userHasRole('gestor')) return 'gestor';
  if (userHasRole('passenger') && !userHasRole('driver')) return 'passenger';
  return 'driver';
}

function getPanelFromRoute(pathname = window.location.pathname) {
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';

  if (normalizedPath === spaRoutes.admin) return 'admin';
  if (normalizedPath === spaRoutes.gestor) return 'gestor';
  if (normalizedPath === spaRoutes.driver) return 'driver';
  if (normalizedPath === spaRoutes.passenger) return 'passenger';
  if (normalizedPath === spaRoutes.dashboard) return getDefaultPanelForUser();

  return null;
}

function updateBrowserRoute(path, { replace = false } = {}) {
  if (isFileProtocol() || !window.history?.pushState) return;
  if (window.location.pathname === path) return;

  const method = replace ? 'replaceState' : 'pushState';
  window.history[method]({ route: path }, '', path);
}

function navigateToPanel(panel, { replace = false, refresh = true } = {}) {
  // Se for signup, permitimos sem validação de role (é rota pública)
  if (panel === 'signup') {
    setAppState({ currentPanel: 'signup', currentSection: '' }, 'route:panel');
    updateBrowserRoute(spaRoutes.signup, { replace });
    renderApp();
    return;
  }

  const nextPanel = userCanOpenPanel(panel) ? panel : getDefaultPanelForUser();
  const nextSection = state.currentPanel === nextPanel ? state.currentSection : '';
  setAppState({ currentPanel: nextPanel, currentSection: nextSection }, 'route:panel');
  updateBrowserRoute(panelRoutes[nextPanel] || spaRoutes.dashboard, { replace });
  renderApp();
  if (refresh) refreshDashboard();
}

function handleRouteChange({ refresh = true } = {}) {
  const pathname = window.location.pathname;
  const isSignupRoute = pathname === spaRoutes.signup;
  const isPublicRoute = pathname === spaRoutes.home || pathname === spaRoutes.login || isSignupRoute;
  const requestedPanel = isSignupRoute ? 'signup' : getPanelFromRoute(pathname);

  if (!state.token || !state.user) {
    if (isSignupRoute) {
      setAppState({ currentPanel: 'signup' }, 'route:panel');
    } else if (!isPublicRoute && requestedPanel) {
      updateBrowserRoute(spaRoutes.login, { replace: true });
    }
    renderApp();
    return;
  }

  if (requestedPanel) {
    navigateToPanel(requestedPanel, { replace: !userCanOpenPanel(requestedPanel), refresh });
    return;
  }

  if (isPublicRoute) {
    navigateToPanel(state.currentPanel || getDefaultPanelForUser(), { replace: true, refresh });
    return;
  }

  renderApp();
}

function redirectToConsole() {
  window.location.replace(consoleRoute);
}

function isAdminSession() {
  return state.user?.role === 'admin' && state.currentPanel === 'admin';
}

function isGestorSession() {
  const hasGestorRole = state.user?.role === 'gestor' ||
    (Array.isArray(state.user?.roles) && state.user.roles.includes('gestor'));
  return hasGestorRole && state.currentPanel === 'gestor';
}

function isPassengerSession() {
  if (state.user?.type === 'passenger') return true;
  return state.currentPanel === 'passenger' && Boolean(state.user?.roles?.includes('passenger'));
}

function showAppToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.setAttribute('aria-live', 'polite');
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

  const text = document.createElement('span');
  text.className = 'toast-message';
  const label = document.createElement('strong');
  label.className = 'toast-label';
  label.textContent = `${TOAST_LABELS[type] || TOAST_LABELS.info}: `;
  text.appendChild(label);
  text.appendChild(document.createTextNode(String(message)));

  const closeButton = document.createElement('button');
  closeButton.className = 'toast-close';
  closeButton.setAttribute('aria-label', 'Fechar');
  closeButton.textContent = 'x';

  toast.appendChild(text);
  toast.appendChild(closeButton);
  container.appendChild(toast);

  const dismiss = () => toast.remove();
  const timer = setTimeout(dismiss, type === 'error' ? 7000 : 4000);
  closeButton.addEventListener('click', () => {
    clearTimeout(timer);
    dismiss();
  });
}

function setMessage(element, message) {
  if (!message) {
    element.hidden = true;
    element.textContent = '';
    return;
  }

  element.hidden = false;
  element.textContent = message;
  
  // Trigger floating toast for all successful/error messages to ensure visibility
  showAppToast(message, element.classList.contains('error') ? 'error' : 'success');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatDate(value) {
  if (!value) {
    return '-';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '-';
  }

  return date.toLocaleDateString('pt-PT');
}

function formatDateTime(value) {
  if (!value) {
    return '-';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '-';
  }

  return date.toLocaleString('pt-PT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function getShiftRemainingMs(endDateValue, nowValue = new Date()) {
  if (window.shiftCountdownUtils?.getShiftRemainingMs) {
    return window.shiftCountdownUtils.getShiftRemainingMs(endDateValue, nowValue);
  }

  const endDate = new Date(endDateValue);
  const now = new Date(nowValue);

  if (Number.isNaN(endDate.getTime()) || Number.isNaN(now.getTime())) {
    return null;
  }

  return Math.max(0, endDate.getTime() - now.getTime());
}

function formatShiftCountdown(remainingMs) {
  if (window.shiftCountdownUtils?.formatShiftCountdown) {
    return window.shiftCountdownUtils.formatShiftCountdown(remainingMs);
  }

  if (remainingMs === null || Number.isNaN(Number(remainingMs))) {
    return '--:--:--';
  }

  const totalSeconds = Math.max(0, Math.floor(Number(remainingMs) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value) => String(value).padStart(2, '0');

  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

function stopShiftCountdown() {
  if (!shiftCountdownInterval) {
    return;
  }

  clearInterval(shiftCountdownInterval);
  shiftCountdownInterval = null;
}

function updateShiftCountdown(turn) {
  const countdownEl = document.getElementById('driver-shift-countdown');

  if (!turn || !countdownEl) {
    return;
  }

  const remainingMs = getShiftRemainingMs(turn.dataFim);

  if (remainingMs === null) {
    countdownEl.textContent = 'Turno termina em: --:--:--';
    return;
  }

  if (remainingMs <= 0) {
    countdownEl.textContent = 'Turno terminado';
    stopShiftCountdown();
    renderDriverTurns(state.driverTurns);
    return;
  }

  countdownEl.textContent = `Turno termina em: ${formatShiftCountdown(remainingMs)}`;
}

function startShiftCountdown(turn) {
  stopShiftCountdown();

  if (!turn) {
    return;
  }

  updateShiftCountdown(turn);
  shiftCountdownInterval = setInterval(() => updateShiftCountdown(turn), 1000);
}

function formatCurrency(value) {
  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    return '-';
  }

  return `${amount.toFixed(2)} EUR`;
}

function formatPassengerNames(passengers) {
  const passengerList = Array.isArray(passengers) ? passengers : [passengers].filter(Boolean);

  if (!passengerList.length) {
    return '-';
  }

  return passengerList
    .map((passenger) => {
      if (typeof passenger === 'string') {
        return passenger.slice(-6);
      }

      return passenger?.nome || passenger?.nif || '-';
    })
    .join(', ');
}

function formatPersonName(person) {
  if (!person) {
    return '-';
  }

  if (typeof person === 'string') {
    return person.slice(-6);
  }

  return person.nome || person.nif || '-';
}

function formatTaxiLabel(taxi) {
  if (!taxi) {
    return '-';
  }

  if (typeof taxi === 'string') {
    return taxi.slice(-6);
  }

  return [taxi.matricula, taxi.marca, taxi.modelo]
    .filter(Boolean)
    .join(' | ') || '-';
}

function formatRideLocation(loc) {
  if (!loc) return '-';
  if (typeof loc === 'string') return loc;
  if (typeof loc !== 'object') return String(loc);
  return [loc.rua, loc.lote, loc.cidade].filter(Boolean).join(', ') || '-';
}

function formatRideStatus(status) {
  const labels = {
    pending: 'Pendente',
    accepted: 'Aceite',
    ongoing: 'Em curso',
    completed: 'Concluida',
    cancelled: 'Cancelada'
  };

  return labels[status] || status || '-';
}

function formatPaymentStatus(status) {
  return status === 'paid' ? 'Pago' : 'Por pagar';
}

function formatPaymentMethod(method) {
  const labels = {
    dinheiro: 'Dinheiro',
    cartao: 'Cartao',
    MBWay: 'MBWay',
    outro: 'Outro',
    'Nao especificado': 'Nao especificado'
  };

  return labels[method] || method || 'Nao especificado';
}

function getRideActionConfig(action, rideId) {
  const actions = {
    accept: {
      path: `/api/rides/${rideId}/status`,
      options: {
        method: 'PATCH',
        body: JSON.stringify({ status: 'accepted' })
      },
      success: 'Viagem aceite. Abri a seccao Viagens para poderes iniciar nessa linha.'
    },
    arrive: {
      path: `/api/rides/${rideId}/start`,
      options: { method: 'POST' },
      success: 'Viagem iniciada. Boa viagem!'
    },
    finish: {
      path: `/api/rides/${rideId}/finish`,
      options: { method: 'POST' },
      success: 'Viagem concluida com sucesso.'
    },
    cancel: {
      path: `/api/rides/${rideId}/status`,
      options: {
        method: 'PATCH',
        body: JSON.stringify({ status: 'cancelled' })
      },
      success: 'Viagem cancelada com sucesso.'
    }
  };

  return actions[action] || null;
}

function renderRideActions(ride) {
  const isDriver = hasDriverRole() && state.currentPanel === 'driver';
  const actionsByStatus = {
    pending: isDriver ? [{ action: 'accept', label: 'Aceitar' }] : [],
    accepted: [
      { action: 'arrive', label: 'Iniciar' },
      { action: 'driver-cancel', label: 'Cancelar' }
    ],
    ongoing: [{ action: 'finish', label: 'Concluir' }]
  };
  const actions = actionsByStatus[ride.status] || [];

  if (!actions.length) {
    return '<span class="card-meta">—</span>';
  }

  return `
    <div class="table-actions">
      ${actions.map(({ action, label }) => {
        let handler;
        if (action === 'driver-cancel') {
          handler = `window.handleDriverCancelRide('${escapeHtml(ride._id)}')`;
        } else {
          handler = `window.handleRideAction('${escapeHtml(ride._id)}', '${action}')`;
        }
        return `
          <button type="button" class="inline-button ${action === 'arrive' ? 'primary-inline-button' : ''}" onclick="${handler}">
            ${label}
          </button>
        `;
      }).join('')}
    </div>
  `;
}

function renderPassengerRideCell(ride) {
  const taxiLabel = escapeHtml(formatTaxiLabel(ride.taxi));
  const passengerActions = {
    pending: 'Cancelar pedido',
    accepted: 'Cancelar viagem'
  };
  const actionLabel = passengerActions[ride.status];

  if (actionLabel) {
    return `<div>${taxiLabel}</div><div class="table-actions" style="margin-top:6px"><button type="button" class="inline-button" onclick="window.handlePassengerCancelRide('${escapeHtml(ride._id)}','${escapeHtml(ride.status)}')">${actionLabel}</button></div>`;
  }

  return taxiLabel;
}

function renderInvoicePaymentAction(invoice) {
  if (invoice.estado_pagamento === 'paid') {
    return '<span class="card-meta">Pago</span>';
  }

  const invoiceId = escapeHtml(String(invoice._id));
  return `
    <div class="table-actions">
      <select id="payment-method-${invoiceId}" class="inline-select" aria-label="Metodo de pagamento">
        <option value="MBWay">MBWay</option>
        <option value="cartao">Cartao</option>
        <option value="dinheiro">Dinheiro</option>
        <option value="outro">Outro</option>
      </select>
      <button type="button" class="inline-button" onclick="window.handleInvoicePayment('${invoiceId}')">Pagar</button>
    </div>
  `;
}

function getRideTimestamp(ride) {
  const rawDate = ride?.createdAt || ride?.horarioInicio || ride?.horarioFim;
  const timestamp = new Date(rawDate).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function getPassengerRideCounts() {
  const counts = {
    pending: 0,
    active: 0,
    completed: 0,
    billingTotal: 0
  };

  state.rides.forEach((ride) => {
    if (ride.status === 'pending') counts.pending += 1;
    if (ride.status === 'accepted' || ride.status === 'ongoing') counts.active += 1;
    if (ride.status === 'completed') counts.completed += 1;
  });

  state.invoices.forEach((invoice) => {
    const amount = Number(invoice.total ?? invoice.valor);
    if (Number.isFinite(amount)) {
      counts.billingTotal += amount;
    }
  });

  return counts;
}

function getPassengerActiveRide() {
  const orderedRides = [...state.rides].sort((a, b) => getRideTimestamp(b) - getRideTimestamp(a));
  return orderedRides.find((ride) => ride.status === 'accepted' || ride.status === 'ongoing')
    || orderedRides.find((ride) => ride.status === 'pending')
    || orderedRides[0]
    || null;
}

function renderPassengerOverview() {
  if (!elements.passengerOverview) return;

  const passengerSession = isPassengerSession();
  elements.passengerOverview.hidden = !passengerSession;

  if (!passengerSession) {
    return;
  }

  const counts = getPassengerRideCounts();
  if (elements.passengerPendingStat) elements.passengerPendingStat.textContent = String(counts.pending);
  if (elements.passengerActiveStat) elements.passengerActiveStat.textContent = String(counts.active);
  if (elements.passengerCompletedStat) elements.passengerCompletedStat.textContent = String(counts.completed);
  if (elements.passengerBillingStat) elements.passengerBillingStat.textContent = formatCurrency(counts.billingTotal);

  const ride = getPassengerActiveRide();
  if (!ride) {
    if (elements.passengerActiveStatus) {
      elements.passengerActiveStatus.className = 'status-pill status-pending';
      elements.passengerActiveStatus.textContent = 'Sem viagem';
    }
    if (elements.passengerActiveRideCard) {
      delete elements.passengerActiveRideCard.dataset.rideId;
      elements.passengerActiveRideCard.classList.remove('ride-row-highlight');
    }
    elements.passengerActiveRideContent.innerHTML = '<p class="empty-state">Ainda nao existem viagens ativas.</p>';
    return;
  }

  const status = ride.status || 'pending';
  if (elements.passengerActiveStatus) {
    elements.passengerActiveStatus.className = `status-pill status-${getRideStatusClass(status)}`;
    elements.passengerActiveStatus.textContent = formatRideStatus(status);
  }

  if (elements.passengerActiveRideCard) {
    elements.passengerActiveRideCard.dataset.rideId = normalizeId(ride._id);
    elements.passengerActiveRideCard.classList.toggle(
      'ride-row-highlight',
      normalizeId(state.focusedRideId) === normalizeId(ride._id)
    );
  }

  const driverLabel = formatPersonName(ride.driver || ride.acceptedBy);
  const taxiLabel = formatTaxiLabel(ride.taxi);
  const startedAt = ride.horarioInicio || ride.createdAt;
  const canCancel = status === 'pending' || status === 'accepted';
  const arriveBtn = status === 'accepted'
    ? `<button type="button" class="inline-button" onclick="window.handleRideAction('${escapeHtml(ride._id)}','arrive')">Motorista chegou</button>`
    : '';
  const cancelBtn = canCancel
    ? `<button type="button" class="inline-button" onclick="window.handlePassengerCancelRide('${escapeHtml(normalizeId(ride._id))}','${escapeHtml(status)}')">Cancelar viagem</button>`
    : '';

  elements.passengerActiveRideContent.innerHTML = `
    <div class="passenger-active-route">
      <div>
        <span class="stat-label">Origem</span>
        <strong>${escapeHtml(formatRideLocation(ride.origin))}</strong>
      </div>
      <div>
        <span class="stat-label">Destino</span>
        <strong>${escapeHtml(formatRideLocation(ride.destination))}</strong>
      </div>
    </div>
    <div class="passenger-active-meta">
      <span>Motorista: <strong>${escapeHtml(driverLabel)}</strong></span>
      <span>Taxi: <strong>${escapeHtml(taxiLabel)}</strong></span>
      <span>Inicio: <strong>${escapeHtml(formatDateTime(startedAt))}</strong></span>
      <span>Preco: <strong>${escapeHtml(formatCurrency(ride.preco))}</strong></span>
    </div>
    ${(arriveBtn || cancelBtn) ? `<div class="passenger-quick-actions">${arriveBtn}${cancelBtn}</div>` : ''}
  `;
}

function getSessionRoleLabel() {
  if (!state.user) return 'Sem autenticação';
  if (isPassengerSession()) return 'Passageiro';
  if (isAdminSession()) return 'Administrador';
  if (isGestorSession()) return 'Gestor';
  return 'Motorista';
}

function getSectionOptionsForCurrentPanel() {
  if (!state.user) return [];

  if (isPassengerSession()) {
    return [
      { id: 'pedir-viagem', label: 'Pedir viagem' },
      { id: 'viagens', label: 'Viagens' },
      { id: 'faturas', label: 'Faturas' }
    ];
  }

  if (isGestorSession()) {
    return [
      { id: 'turnos', label: 'Turnos' },
      { id: 'carros', label: 'Carros' }
    ];
  }

  if (state.currentPanel === 'driver') {
    const sections = [
      { id: 'viagens-disponiveis', label: 'Viagens disponíveis' },
      { id: 'turnos', label: 'Turnos' },
      { id: 'viagens', label: 'Viagens' }
    ];
    if (state.activeTurn) {
      sections.splice(2, 0, { id: 'abastecimento', label: 'Realizar Abastecimento' });
    }
    return sections;
  }

  return [];
}

function getDefaultSectionForCurrentPanel() {
  const options = getSectionOptionsForCurrentPanel();
  return options[0]?.id || '';
}

function ensureValidCurrentSection() {
  const options = getSectionOptionsForCurrentPanel();
  if (!options.length) {
    if (state.currentSection) setAppState({ currentSection: '' }, 'route:section');
    return '';
  }

  const validIds = options.map((option) => option.id);
  if (!validIds.includes(state.currentSection)) {
    const fallback = getDefaultSectionForCurrentPanel();
    setAppState({ currentSection: fallback }, 'route:section');
    return fallback;
  }

  return state.currentSection;
}

function setDashboardSection(sectionId) {
  const options = getSectionOptionsForCurrentPanel();
  const validIds = options.map((option) => option.id);
  const nextSection = validIds.includes(sectionId) ? sectionId : getDefaultSectionForCurrentPanel();
  setAppState({ currentSection: nextSection }, 'route:section');
  renderApp();
  if (nextSection === 'carros' && isGestorSession()) loadGestorCars();
}

function renderSectionNav() {
  if (!elements.siteSectionNav) return;

  const options = getSectionOptionsForCurrentPanel();
  const activeSection = ensureValidCurrentSection();

  elements.siteSectionNav.hidden = !options.length;
  elements.siteSectionNav.innerHTML = options.map((option) => `
    <button
      type="button"
      class="section-nav-button ${option.id === activeSection ? 'active' : ''}"
      data-section="${escapeHtml(option.id)}"
      aria-pressed="${option.id === activeSection ? 'true' : 'false'}"
    >${escapeHtml(option.label)}</button>
  `).join('');
}

function setCardSectionVisibility(card, visible) {
  if (!card) return;
  card.classList.toggle('section-view-hidden', !visible);
}

function applyDashboardSectionVisibility() {
  const section = ensureValidCurrentSection();
  const passengerSession = isPassengerSession();
  const gestorModeActive = isGestorSession();
  const driverModeActive = Boolean(state.token && state.user && state.currentPanel === 'driver');

  if (passengerSession) {
    setCardSectionVisibility(elements.passengerOverview, section === 'viagens');
    setCardSectionVisibility(elements.notificationsCard, section === 'viagens');
    setCardSectionVisibility(elements.rideRequestCard, section === 'pedir-viagem');
    setCardSectionVisibility(elements.ridesCard, section === 'viagens');
    setCardSectionVisibility(elements.invoicesCard, section === 'faturas');
    return;
  }

  if (gestorModeActive) {
    if (elements.gestorTurnsSection) elements.gestorTurnsSection.hidden = section !== 'turnos';
    if (elements.gestorCarsSection) elements.gestorCarsSection.hidden = section !== 'carros';
    return;
  }

  if (driverModeActive) {
    setCardSectionVisibility(elements.notificationsCard, section === 'viagens-disponiveis');
    setCardSectionVisibility(elements.driverActiveTurnCard, section === 'turnos' || section === 'viagens-disponiveis');
    setCardSectionVisibility(elements.driverPendingRidesCard, section === 'viagens-disponiveis');
    setCardSectionVisibility(elements.driverTurnsCard, section === 'turnos');
    setCardSectionVisibility(elements.driverRefuelCard, section === 'abastecimento');
    setCardSectionVisibility(elements.ridesCard, section === 'viagens');
    setCardSectionVisibility(elements.invoicesCard, false);
    return;
  }

  [
    elements.passengerOverview,
    elements.notificationsCard,
    elements.rideRequestCard,
    elements.ridesCard,
    elements.invoicesCard,
    elements.driverActiveTurnCard,
    elements.driverPendingRidesCard,
    elements.driverTurnsCard,
    elements.driverRefuelCard
  ].forEach((card) => setCardSectionVisibility(card, true));
}

function renderSiteHeader() {
  if (!elements.siteUserName || !elements.siteUserRole || !elements.siteUserLabel) return;

  if (!state.user) {
    if (elements.siteSectionNav) {
      elements.siteSectionNav.hidden = true;
      elements.siteSectionNav.innerHTML = '';
    }
    elements.siteUserLabel.textContent = 'Sessão';
    elements.siteUserName.textContent = 'Por autenticar';
    elements.siteUserRole.textContent = 'Inicia sessão para aceder ao painel correspondente';
    return;
  }

  renderSectionNav();

  const roleLabel = getSessionRoleLabel();
  const panelLabel = state.currentPanel === 'passenger' ? 'Painel passageiro'
    : state.currentPanel === 'gestor' ? 'Painel gestor'
    : state.currentPanel === 'admin' ? 'Painel administrador'
    : 'Painel motorista';

  elements.siteUserLabel.textContent = 'Sessão ativa';
  elements.siteUserName.textContent = state.user.nome || 'Utilizador autenticado';
  elements.siteUserRole.textContent = `${roleLabel} · ${panelLabel}`;
}

function renderSummary() {
  if (!state.user) {
    elements.accountSummary.innerHTML = '';
    elements.sessionStatus.textContent = 'Por autenticar';
    elements.driverNameStat.textContent = 'Sem sessao';
    return;
  }

  const roleLabel = isPassengerSession()
    ? 'Cliente'
    : isAdminSession() ? 'Administrador'
    : isGestorSession() ? 'Gestor'
    : 'Motorista';
  elements.sessionStatus.textContent = `Autenticado como ${state.user.nome}`;
  elements.driverNameStat.textContent = state.user.nome;

  const details = isPassengerSession() || isGestorSession()
    ? `${escapeHtml(state.user.nome)} | NIF ${escapeHtml(state.user.nif)} | Email ${escapeHtml(state.user.email || '-')}`
    : `${escapeHtml(state.user.nome)} | NIF ${escapeHtml(state.user.nif)} | Carta ${escapeHtml(state.user.numeroCartaConducao || '-')}`;

  elements.accountSummary.innerHTML = `
    <strong>${roleLabel} autenticado com sucesso</strong>
    <p>${details}</p>
  `;
};

function renderStats() {
  elements.rideTotalStat.textContent = String(state.rides.length);
  renderPassengerOverview();
}

function setLastUpdated() {
  elements.lastUpdatedStat.textContent = new Date().toLocaleTimeString('pt-PT', {
    hour: '2-digit',
    minute: '2-digit'
  });
}

function renderTableRows(target, rows, emptyMessage, renderer, columnCount) {
  if (!rows.length) {
    target.innerHTML = `<tr><td colspan="${columnCount}" class="empty-state">${escapeHtml(emptyMessage)}</td></tr>`;
    return;
  }

  target.innerHTML = rows.map(renderer).join('');
}

function renderNotifications() {
  if (!state.user || isAdminSession() || isGestorSession()) {
    elements.notificationsCard.hidden = true;
    elements.notificationsList.innerHTML = '';
    elements.notificationsCount.textContent = 'Sem notificações';
    return;
  }

  const notifications = loadNotifications()
    .filter(notificationMatchesCurrentUser)
    .slice(0, 5);

  elements.notificationsCard.hidden = false;
  elements.notificationsCount.textContent = notifications.length
    ? `${notifications.length} notificação(ões)`
    : 'Sem notificações';

  if (!notifications.length) {
    elements.notificationsList.innerHTML = '<p class="empty-state">Sem novidades para mostrar.</p>';
    return;
  }

  elements.notificationsList.innerHTML = notifications.map((notification) => `
    <article class="notification-item" data-notification-id="${escapeHtml(notification.id || '')}">
      <span class="notification-title">${escapeHtml(notification.title)}</span>
      <span>${escapeHtml(notification.message)}</span>
      ${notification.rideId ? `
        <button type="button" class="inline-button notification-action" onclick="window.openRideFromNotification('${escapeHtml(notification.id)}')">
          Abrir viagem
        </button>
      ` : ''}
      <span class="notification-time">${escapeHtml(formatDateTime(notification.createdAt))}</span>
    </article>
  `).join('');
}

async function handleSignup(event) {
  event.preventDefault();
  setMessage(elements.signupError, '');
  clearFieldErrors(elements.signupForm);

  // Limpar validação da secção de roles
  const rolesContainer = elements.signupForm.querySelector('.roles-selection');
  if (rolesContainer) {
    rolesContainer.classList.remove('field-invalid');
    rolesContainer.querySelector('.field-error')?.remove();
  }

  if (elements.signupButton) elements.signupButton.disabled = true;

  const formData = new FormData(elements.signupForm);
  const roles = Array.from(formData.getAll('roles'));
  
  const payload = {
    nome: String(formData.get('nome') || '').trim(),
    nif: String(formData.get('nif') || '').trim(),
    email: String(formData.get('email') || '').trim(),
    genero: formData.get('genero'),
    password: formData.get('password'),
    roles
  };

  // Validação simples de frontend para evitar pedidos desnecessários
  let hasClientError = false;
  ['nome', 'nif', 'email', 'password'].forEach(name => {
    const input = elements.signupForm.querySelector(`[name="${name}"]`);
    const error = validateSignupField(name, input?.value ?? '', roles);
    if (error) { setFieldError(input, error); hasClientError = true; }
  });

  if (roles.includes('driver')) {
    ['driver_birth', 'driver_zip'].forEach(name => {
      const input = elements.signupForm.querySelector(`[name="${name}"]`);
      const error = validateSignupField(name, input?.value ?? '', roles);
      if (error) { setFieldError(input, error); hasClientError = true; }
    });
  }

  if (!roles.length) {
    if (rolesContainer) {
      rolesContainer.classList.add('field-invalid');
      const span = document.createElement('span');
      span.className = 'field-error';
      span.setAttribute('role', 'alert');
      span.textContent = 'Seleciona pelo menos um papel (Ex: Passageiro)';
      rolesContainer.appendChild(span);
    }
    hasClientError = true;
  }

  if (hasClientError) {
    setMessage(elements.signupError, 'Corrige os campos assinalados a vermelho.');
    if (elements.signupButton) elements.signupButton.disabled = false;
    elements.signupForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  if (roles.includes('driver')) {
    payload.driverData = {
      numeroCartaConducao: String(formData.get('driver_license') || '').trim(),
      anoNascimento: Number(formData.get('driver_birth')),
      morada: {
        rua: String(formData.get('driver_street') || '').trim(),
        lote: String(formData.get('driver_lot') || '').trim(),
        codigoPostal: String(formData.get('driver_zip') || '').trim(),
        cidade: String(formData.get('driver_city') || '').trim(),
        latitude: 38.7223,
        longitude: -9.1393
      }
    };
  }

  try {
    const response = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await response.json();

    if (!response.ok) {
      const rawMsg = data.message || 'Erro ao criar conta';
      const allErrors = rawMsg.includes('|')
        ? rawMsg.split('|').map(e => e.trim()).filter(Boolean)
        : [rawMsg];
      let hasFieldError = false;
      allErrors.forEach(msg => {
        const lower = msg.toLowerCase();
        if (lower.includes('email'))      { setFieldError(elements.signupForm.querySelector('[name="email"]'), msg);          hasFieldError = true; }
        if (lower.includes('nif'))        { setFieldError(elements.signupForm.querySelector('[name="nif"]'), msg);            hasFieldError = true; }
        if (lower.includes('carta'))      { setFieldError(elements.signupForm.querySelector('[name="driver_license"]'), msg); hasFieldError = true; }
        if (lower.includes('idade') || lower.includes('nascimento')) { setFieldError(elements.signupForm.querySelector('[name="driver_birth"]'), msg); hasFieldError = true; }
        if (lower.includes('codigo postal')) { setFieldError(elements.signupForm.querySelector('[name="driver_zip"]'), msg);  hasFieldError = true; }
      });
      throw new Error(hasFieldError ? 'Corrige os campos assinalados a vermelho.' : rawMsg);
    }

    // Login automático após signup
    setAppState({
      token: data.token,
      user: data.user,
      loginTime: new Date()
    }, 'session:login');
    setAppState({ currentPanel: getDefaultPanelForUser() }, 'route:panel');

    setMessage(elements.dashboardMessage, `Conta criada com sucesso! Bem-vindo, ${data.user?.nome || ''}!`);
    navigateToPanel(state.currentPanel, { replace: true, refresh: true });
    startPolling();
    elements.signupForm.reset();
  } catch (error) {
    setMessage(elements.signupError, normalizeErrorMessage(error));
    elements.signupForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } finally {
    if (elements.signupButton) elements.signupButton.disabled = false;
  }
}

function renderApp() {
  renderSiteHeader();

  const isLoggedIn = Boolean(state.token && state.user);
  document.body.classList.toggle('is-authenticated', isLoggedIn);

  // Navegação entre Login e Signup
  const isSignupView = !isLoggedIn && state.currentPanel === 'signup';
  const isLoginView = !isLoggedIn && state.currentPanel !== 'signup';

  elements.loginView.hidden = isLoggedIn || isSignupView;
  if (elements.signupView) elements.signupView.hidden = isLoggedIn || isLoginView;
  elements.dashboardView.hidden = !isLoggedIn || state.editingProfile;
  if (elements.editProfileView) elements.editProfileView.hidden = !isLoggedIn || !state.editingProfile;

  if (isLoggedIn) {
    const passengerSession = isPassengerSession();
    const adminSession = isAdminSession();
    const gestorSession = isGestorSession();
    const hasDriverRole = Boolean(state.user?.roles?.includes('driver') || state.user?.type === 'driver');
    const hasPassengerRole = Boolean(state.user?.roles?.includes('passenger') || state.user?.type === 'passenger');
    const hasAdminRole = state.user?.role === 'admin' ||
      (Array.isArray(state.user?.roles) && state.user.roles.includes('admin'));
    const hasGestorRole = state.user?.role === 'gestor' ||
      (Array.isArray(state.user?.roles) && state.user.roles.includes('gestor'));

    const hideDriverPassengerContent = isLoggedIn && (adminSession || gestorSession);
    elements.adminSummary.hidden = !isLoggedIn || !hasAdminRole;
    elements.gestorSummary.hidden = !isLoggedIn || !gestorSession;
    elements.gestorPanel.hidden = !isLoggedIn || !gestorSession;
    if (isLoggedIn && gestorSession && elements.gestorTurnsSection && elements.gestorCarsSection) {
      const gs = ensureValidCurrentSection();
      elements.gestorTurnsSection.hidden = gs === 'carros';
      elements.gestorCarsSection.hidden = gs !== 'carros';
    }
    elements.accountSummary.hidden = true;
    elements.dashboardStats.hidden = isLoggedIn && !adminSession;
    elements.dashboardCards.hidden = hideDriverPassengerContent;
    const driverModeActive = isLoggedIn && state.currentPanel === 'driver';
    if (elements.passengerOverview) elements.passengerOverview.hidden = !isLoggedIn || !passengerSession;
    elements.rideRequestCard.hidden = !isLoggedIn || !passengerSession;
    if (isLoggedIn && passengerSession) ensureRideMap();
    elements.invoicesCard.hidden = !isLoggedIn || !passengerSession;
    elements.ridesCard.hidden = !isLoggedIn || gestorSession;
    if (elements.driverActiveTurnCard) elements.driverActiveTurnCard.hidden = !driverModeActive;
    if (elements.driverPendingRidesCard) elements.driverPendingRidesCard.hidden = !driverModeActive;
    if (elements.driverTurnsCard) elements.driverTurnsCard.hidden = !driverModeActive;
    if (elements.driverRefuelCard) elements.driverRefuelCard.hidden = !driverModeActive;

    if (elements.switchToGestorButton) {
      elements.switchToGestorButton.hidden = !isLoggedIn || !hasGestorRole;
    }
    if (elements.switchToPassengerButton) {
      elements.switchToPassengerButton.hidden = !isLoggedIn || !hasPassengerRole;
    }
    if (elements.switchToDriverButton) {
      elements.switchToDriverButton.hidden = !isLoggedIn || !hasDriverRole;
    }

    if (elements.dashboardTitle) {
      elements.dashboardTitle.textContent = passengerSession ? 'Painel Passageiro'
        : adminSession ? 'Dashboard'
        : gestorSession ? 'Painel Gestor'
        : 'Painel Motorista';
    }

    if (elements.dashboardSubtitle) {
      elements.dashboardSubtitle.textContent = passengerSession || driverModeActive
        ? 'Usa os botões do cabeçalho para alternar entre as áreas do painel.'
        : 'Dados carregados com o token recebido no login.';
    }

    elements.userNameLabel.textContent = passengerSession ? 'Cliente autenticado' : 'Utilizador autenticado';
    elements.rideTotalLabel.textContent = passengerSession ? 'Viagens do cliente' : 'Viagens do motorista';
    elements.ridesColParty.textContent = passengerSession ? 'Motorista' : 'Passageiros';
    elements.ridesColExtra.textContent = passengerSession ? 'Taxi' : 'Acoes';

    renderSummary();
    renderPassengerOverview();
    renderNotifications();
    applyDashboardSectionVisibility();
  }
}

function userHasConsoleAccess() {
  const roles = state.user?.roles;
  return state.user?.role === 'admin' ||
    (Array.isArray(roles) && roles.includes('admin'));
}

function handleConsoleNavigation(event) {
  event.preventDefault();

  if (state.token && state.user && userHasConsoleAccess()) {
    redirectToConsole();
    return;
  }

  if (state.token && state.user) {
    setMessage(elements.dashboardError, 'A consola de administracao esta disponivel apenas para administradores.');
    return;
  }

  setMessage(elements.loginError, 'Faz login com uma conta de administrador para abrir a consola.');
  elements.loginView.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function apiFetch(path, options = {}) {
  const headers = {
    Authorization: `Bearer ${state.token}`,
    ...(options.headers || {})
  };

  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(path, {
    ...options,
    headers
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const detail = Array.isArray(data.errors) && data.errors.length
      ? data.errors.join(' | ')
      : (data.message || data.error);
    const message = normalizeErrorMessage(detail, 'Pedido falhou');
    throw new Error(message);
  }

  return data;
}

async function handleLogin(event) {
  event.preventDefault();
  setMessage(elements.loginError, '');
  setMessage(elements.dashboardError, '');
  elements.loginButton.disabled = true;

  if (isFileProtocol()) {
    setMessage(
      elements.loginError,
      'Abre a aplicacao via servidor HTTP, por exemplo em http://localhost ou http://localhost:5000, e nao diretamente pelo ficheiro index.html.'
    );
    elements.loginButton.disabled = false;
    return;
  }

  const formData = new FormData(elements.loginForm);
  const payload = {
    nif: String(formData.get('nif') || '').trim(),
    password: String(formData.get('password') || '')
  };

  try {
    const response = await fetch(authLoginEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(normalizeErrorMessage(data.message || data.error, 'Nao foi possivel iniciar sessao'));
    }

    const authenticatedUser = data.user || data.driver || data.passenger || null;
    if (authenticatedUser) {
      if (!authenticatedUser.type && data.type) authenticatedUser.type = data.type;
      if (data.roles) authenticatedUser.roles = data.roles;
      if (data.passenger?._id) authenticatedUser.passengerId = data.passenger._id;
      if (data.driver?._id) authenticatedUser.driverId = data.driver._id;
    }
    setAppState({
      token: data.token,
      user: authenticatedUser,
      loginTime: new Date()
    }, 'session:login');
    setAppState({ currentPanel: getDefaultPanelForUser() }, 'route:panel');

    navigateToPanel(state.currentPanel, { replace: true, refresh: false });
    await refreshDashboard();
    startPolling();
    setMessage(elements.dashboardMessage, `Bem-vindo, ${authenticatedUser?.nome || 'Utilizador'}!`);
  } catch (error) {
    clearSession();
    renderApp();
    setMessage(elements.loginError, normalizeErrorMessage(error));
  } finally {
    elements.loginButton.disabled = false;
  }
}

function handleLogout() {
  setAppState({ editingProfile: false }, 'ui:edit-profile-close');
  clearSession();
  updateBrowserRoute(spaRoutes.login, { replace: true });
  renderApp();
  elements.ridesTable.innerHTML = '';
  elements.invoicesTable.innerHTML = '';
  elements.ridesCount.textContent = 'Sem sessao ativa';
  elements.invoicesCount.textContent = 'Sem sessao ativa';
  elements.rideTotalStat.textContent = '-';
  elements.lastUpdatedStat.textContent = 'Sem sessao';
  setMessage(elements.dashboardError, '');
  setMessage(elements.dashboardMessage, 'Sessao terminada com sucesso.');
}

/* ── Perfil: drawer lateral ───────────────────────────────────────── */

const ROLE_LABELS = { admin: 'Administrador', gestor: 'Gestor', driver: 'Motorista', passenger: 'Passageiro' };
const GENERO_LABELS = { masculino: 'Masculino', feminino: 'Feminino' };

function renderProfileDrawer() {
  if (!state.user || !elements.profileDataList) return;

  const roles = (state.user.roles || (state.user.role ? [state.user.role] : [])).filter(Boolean);
  const rolesHtml = roles.length
    ? roles.map(r => `<span class="profile-role-badge">${escapeHtml(ROLE_LABELS[r] || r)}</span>`).join('')
    : '—';

  const rows = [
    ['Nome', escapeHtml(state.user.nome || '—')],
    ['NIF', escapeHtml(state.user.nif || '—')],
    ['Email', escapeHtml(state.user.email || '—')],
    ['Género', escapeHtml(GENERO_LABELS[state.user.genero] || 'Não especificado')],
    ['Papéis', rolesHtml],
  ];

  if (state.user.anoNascimento) {
    rows.push(['Ano de Nascimento', escapeHtml(String(state.user.anoNascimento))]);
  }
  if (state.user.numeroCartaConducao) {
    rows.push(['Carta de Condução', escapeHtml(state.user.numeroCartaConducao)]);
  }
  if (state.user.morada) {
    const m = state.user.morada;
    const addr = [m.rua, m.lote, m.cidade].filter(Boolean).map(escapeHtml).join(', ');
    rows.push(['Morada', addr || '—']);
    if (m.codigoPostal) rows.push(['Código Postal', escapeHtml(m.codigoPostal)]);
  }

  elements.profileDataList.innerHTML = rows.map(([label, value]) =>
    `<div class="profile-data-row"><dt>${label}</dt><dd>${value}</dd></div>`
  ).join('');

  const canEdit = Boolean(getEffectiveDriverId() || getCurrentPassengerId());
  if (elements.editProfileBtn) elements.editProfileBtn.hidden = !canEdit;
}

function openProfileDrawer() {
  if (!state.user || !elements.profileDrawer) return;
  renderProfileDrawer();
  elements.profileDrawer.hidden = false;
  elements.profileOverlay.hidden = false;
  elements.profileDrawerClose?.focus();
}

function closeProfileDrawer() {
  if (!elements.profileDrawer) return;
  elements.profileDrawer.hidden = true;
  elements.profileOverlay.hidden = true;
}

/* ── Editar perfil ────────────────────────────────────────────────── */

function showEditProfilePanel() {
  setAppState({ editingProfile: true }, 'ui:edit-profile-open');
  renderApp();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function closeEditProfilePanel() {
  setAppState({ editingProfile: false }, 'ui:edit-profile-close');
  renderApp();
}

async function openEditProfile() {
  closeProfileDrawer();

  const hasDriver = hasDriverRole();
  const hasPassenger = hasPassengerRole();

  const driverId = hasDriver ? getEffectiveDriverId() : null;
  const passengerId = hasPassenger ? getCurrentPassengerId() : null;

  // Prefer loading driver profile if in driver panel or exclusively a driver
  const useDriverFirst = (state.currentPanel === 'driver' && driverId) || (driverId && !passengerId);

  let profileData = null;
  try {
    if (useDriverFirst && driverId) {
      profileData = await apiFetch(`/api/drivers/${driverId}`);
    } else if (passengerId) {
      profileData = await apiFetch(`/api/passengers/${passengerId}`);
    } else if (driverId) {
      profileData = await apiFetch(`/api/drivers/${driverId}`);
    }
  } catch (_) {
    profileData = state.user;
  }

  if (!profileData) return;

  const form = elements.editProfileForm;
  form.querySelector('[name="nome"]').value = profileData.nome || '';
  form.querySelector('[name="nif"]').value = profileData.nif || '';
  form.querySelector('[name="email"]').value = profileData.email || '';
  form.querySelector('[name="password"]').value = '';

  // Driver fields are ONLY shown if the user actually has a driver role
  const showDriverFields = hasDriver && Boolean(driverId);
  elements.epDriverFields.hidden = !showDriverFields;

  if (showDriverFields) {
    // Fill driver specific fields
    form.querySelector('[name="numeroCartaConducao"]').value = profileData.numeroCartaConducao || '';
    const m = profileData.morada || {};
    form.querySelector('[name="rua"]').value = m.rua || '';
    form.querySelector('[name="lote"]').value = m.lote || '';
    form.querySelector('[name="codigoPostal"]').value = m.codigoPostal || '';
    form.querySelector('[name="cidade"]').value = m.cidade || '';
  }

  clearFieldErrors(form);
  setMessage(elements.editProfileError, '');
  setMessage(elements.editProfileMessage, '');
  showEditProfilePanel();
}

async function handleEditProfileSubmit(e) {
  e.preventDefault();
  clearFieldErrors(elements.editProfileForm);
  setMessage(elements.editProfileError, '');
  setMessage(elements.editProfileMessage, '');

  const form = elements.editProfileForm;
  const fd = new FormData(form);
  const nome = fd.get('nome')?.trim() ?? '';
  const email = fd.get('email')?.trim() ?? '';
  const password = fd.get('password') ?? '';

  let hasError = false;
  if (!nome) { setFieldError(form.querySelector('[name="nome"]'), 'Nome e obrigatorio'); hasError = true; }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    setFieldError(form.querySelector('[name="email"]'), 'Email invalido (ex: nome@dominio.com)');
    hasError = true;
  }
  if (password && !/^(?=.*[A-Za-z])(?=.*\d).{6,}$/.test(password)) {
    setFieldError(form.querySelector('[name="password"]'), 'Minimo 6 caracteres com letras e numeros (ex: abc123)');
    hasError = true;
  }

  const hasDriver = hasDriverRole();
  const hasPassenger = hasPassengerRole();
  const driverId = hasDriver ? getEffectiveDriverId() : null;
  const passengerId = hasPassenger ? getCurrentPassengerId() : null;

  // We are updating the driver profile if the driver fields are visible
  const updatingDriver = driverId && !elements.epDriverFields.hidden;

  if (updatingDriver) {
    const zip = fd.get('codigoPostal')?.trim() ?? '';
    if (zip && !/^\d{4}-\d{3}$/.test(zip)) {
      setFieldError(form.querySelector('[name="codigoPostal"]'), 'Codigo postal invalido (ex: 1000-001)');
      hasError = true;
    }
  }

  if (hasError) {
    setMessage(elements.editProfileError, 'Corrige os campos assinalados a vermelho.');
    return;
  }

  const body = { nome, email };
  if (password) body.password = password;

  let url;
  if (updatingDriver) {
    url = `/api/drivers/${driverId}`;
    body.numeroCartaConducao = fd.get('numeroCartaConducao')?.trim();
    const existing = state.user.morada || {};
    body.morada = {
      rua: fd.get('rua')?.trim() || existing.rua || '',
      lote: fd.get('lote')?.trim() || existing.lote || '',
      codigoPostal: fd.get('codigoPostal')?.trim() || existing.codigoPostal || '',
      cidade: fd.get('cidade')?.trim() || existing.cidade || '',
      longitude: existing.longitude ?? 0,
      latitude: existing.latitude ?? 0,
    };
  } else if (passengerId) {
    url = `/api/passengers/${passengerId}`;
  } else {
    setMessage(elements.editProfileError, 'Nao e possivel editar este tipo de conta.');
    return;
  }

  try {
    if (elements.editProfileSubmit) elements.editProfileSubmit.disabled = true;
    const updated = await apiFetch(url, { method: 'PUT', body: JSON.stringify(body) });
    setAppState({ user: { ...state.user, ...updated } }, 'profile:update');
    renderSiteHeader();
    setMessage(elements.editProfileMessage, 'Perfil actualizado com sucesso!');
    elements.editProfileError.hidden = true;
  } catch (err) {
    setMessage(elements.editProfileError, err.message || 'Erro ao actualizar perfil');
  } finally {
    if (elements.editProfileSubmit) elements.editProfileSubmit.disabled = false;
  }
}

function getRideDriverId(ride) {
  const driver = ride?.driver;

  if (!driver) {
    return '';
  }

  if (typeof driver === 'string') {
    return driver;
  }

  return driver._id || '';
}

function getRideAcceptedById(ride) {
  const acceptedBy = ride?.acceptedBy;

  if (!acceptedBy) {
    return '';
  }

  if (typeof acceptedBy === 'string') {
    return acceptedBy;
  }

  return acceptedBy._id || '';
}

function isAvailableRideRequest(ride) {
  return ride?.status === 'pending'
    && !normalizeId(getRideDriverId(ride))
    && !normalizeId(getRideAcceptedById(ride));
}

function normalizeId(value) {
  if (!value) {
    return '';
  }

  if (typeof value === 'string') {
    return value;
  }

  return String(value);
}

function getRideStatusClass(status) {
  return String(status || 'pending').replace(/[^a-z0-9_-]/gi, '') || 'pending';
}

function renderRideRowAttrs(ride) {
  const rideId = normalizeId(ride?._id);
  const highlighted = state.focusedRideId && normalizeId(state.focusedRideId) === rideId;
  return `data-ride-id="${escapeHtml(rideId)}"${highlighted ? ' class="ride-row-highlight"' : ''}`;
}

function renderRidesTable(rides, emptyMsg, rowRenderer) {
  elements.ridesCount.textContent = `${rides.length} viagem(ns)`;
  renderStats();
  renderTableRows(elements.ridesTable, rides, emptyMsg, rowRenderer, 7);
}

function renderPendingRides(rides) {
  if (!elements.driverPendingRidesCard || state.currentPanel !== 'driver') return;
  elements.driverPendingRidesCard.hidden = false;
  const hasActiveTurn = Boolean(state.activeTurn);
  const proximityHint = getDriverReferenceCoordinate() ? ' ordenadas por proximidade' : '';
  if (elements.pendingRidesCount) {
    elements.pendingRidesCount.textContent = hasActiveTurn
      ? `${rides.length} viagem(ns) disponivel(is)${proximityHint}`
      : `${rides.length} viagem(ns) disponivel(is) — sem turno ativo`;
  }
  const acceptCell = hasActiveTurn
    ? (id) => `<button type="button" class="inline-button" onclick="window.handleRideAction('${escapeHtml(id)}','accept')">Aceitar</button>`
    : () => `<span class="card-meta" title="Precisas de ter um turno ativo para aceitar viagens">Sem turno</span>`;
  renderTableRows(
    elements.pendingRidesTable,
    rides,
    'Sem viagens pendentes no momento.',
    (ride) => `
      <tr ${renderRideRowAttrs(ride)}>
        <td data-label="Passageiro(s)">${escapeHtml(formatPassengerNames(ride.passenger))}</td>
        <td data-label="Origem">${escapeHtml(formatRideLocation(ride.origin))}</td>
        <td data-label="Destino">${escapeHtml(formatRideLocation(ride.destination))}</td>
        <td data-label="km">${escapeHtml(ride.km ? `${ride.km} km` : '-')}</td>
        <td data-label="Preço est.">${escapeHtml(formatCurrency(ride.preco))}</td>
        <td data-label="Ação">${acceptCell(ride._id)}</td>
      </tr>
    `,
    6
  );
}

async function loadRides() {
  const ridesResponse = await apiFetch('/api/rides');
  const allRides = sortByNewest(ridesResponse, ['createdAt', 'horarioInicio']);
  const passengerSession = isPassengerSession();

  if (passengerSession) {
    const passId = getCurrentPassengerId();
    // Se o user tiver outras roles (admin, driver, etc), o backend pode ter devolvido viagens a mais.
    // Filtramos para mostrar apenas as dele como passageiro no painel de passageiro.
    const displayRides = (isDualRole() || isAdminSession()) && passId
      ? allRides.filter((r) => {
          const passengers = Array.isArray(r.passenger) ? r.passenger : [r.passenger].filter(Boolean);
          return passengers.some((p) => normalizeId(p?._id || p) === passId);
        })
      : allRides;
    const previousRides = state.rides;
    setAppState({ rides: displayRides }, 'data:rides-loaded');
    detectPassengerRideStatusChanges(previousRides, displayRides);
    renderRidesTable(
      displayRides,
      'Ainda nao existem viagens associadas a este passageiro.',
      (ride) => `
        <tr ${renderRideRowAttrs(ride)}>
          <td data-label="Motorista">${escapeHtml(formatPersonName(ride.driver || ride.acceptedBy))}</td>
          <td data-label="Origem">${escapeHtml(formatRideLocation(ride.origin))}</td>
          <td data-label="Destino">${escapeHtml(formatRideLocation(ride.destination))}</td>
          <td data-label="Data">${escapeHtml(formatDateTime(ride.horarioInicio || ride.createdAt))}</td>
          <td data-label="Estado"><span class="status-pill status-${getRideStatusClass(ride.status)}">${escapeHtml(formatRideStatus(ride.status))}</span></td>
          <td data-label="Preço">${escapeHtml(formatCurrency(ride.preco))}</td>
          <td data-label="Táxi">${renderPassengerRideCell(ride)}</td>
        </tr>
      `
    );
    return;
  }

  if (isAdminSession()) {
    setAppState({ rides: allRides }, 'data:rides-loaded');
    renderRidesTable(
      allRides,
      'Sem viagens.',
      (ride) => `
        <tr ${renderRideRowAttrs(ride)}>
          <td data-label="Passageiros">${escapeHtml(formatPassengerNames(ride.passenger))}</td>
          <td data-label="Origem">${escapeHtml(formatRideLocation(ride.origin))}</td>
          <td data-label="Destino">${escapeHtml(formatRideLocation(ride.destination))}</td>
          <td data-label="Data">${escapeHtml(formatDateTime(ride.horarioInicio || ride.createdAt))}</td>
          <td data-label="Estado"><span class="status-pill status-${getRideStatusClass(ride.status)}">${escapeHtml(formatRideStatus(ride.status))}</span></td>
          <td data-label="Preço">${escapeHtml(formatCurrency(ride.preco))}</td>
          <td data-label="Ações">${renderRideActions(ride)}</td>
        </tr>
      `
    );
    return;
  }

  // Driver mode
  const driverId = getEffectiveDriverId();
  const pendingAvailable = sortAvailableRidesByDriverDistance(allRides.filter(isAvailableRideRequest));
  const myRides = allRides.filter(
    (r) => normalizeId(getRideDriverId(r)) === driverId || normalizeId(getRideAcceptedById(r)) === driverId
  );
  setAppState({ rides: myRides }, 'data:rides-loaded');
  renderRidesTable(
    myRides,
    'Este motorista ainda nao tem viagens no historico.',
    (ride) => `
      <tr ${renderRideRowAttrs(ride)}>
        <td data-label="Passageiros">${escapeHtml(formatPassengerNames(ride.passenger))}</td>
        <td data-label="Origem">${escapeHtml(formatRideLocation(ride.origin))}</td>
        <td data-label="Destino">${escapeHtml(formatRideLocation(ride.destination))}</td>
        <td data-label="Data">${escapeHtml(formatDateTime(ride.horarioInicio || ride.createdAt))}</td>
        <td data-label="Estado"><span class="status-pill status-${getRideStatusClass(ride.status)}">${escapeHtml(formatRideStatus(ride.status))}</span></td>
        <td data-label="Preço">${escapeHtml(formatCurrency(ride.preco))}</td>
        <td data-label="Ações">${renderRideActions(ride)}</td>
      </tr>
    `
  );
  renderPendingRides(pendingAvailable);
}

async function handleRideAction(rideId, action) {
  const config = getRideActionConfig(action, rideId);

  if (!config) {
    setMessage(elements.dashboardError, 'Acao indisponivel para esta viagem.');
    return;
  }

  if (action === 'cancel' && !confirm('Cancelar esta viagem?')) {
    return;
  }

  setMessage(elements.dashboardError, '');
  setMessage(elements.dashboardMessage, '');

  try {
    const updatedRide = await apiFetch(config.path, config.options);
    const actionNotifications = {
      accept: {
        title: 'Viagem aceite',
        message: `${state.user.nome} aceitou a tua viagem de ${formatRideLocation(updatedRide.origin)} para ${formatRideLocation(updatedRide.destination)}.`
      },
      arrive: {
        title: 'Viagem em curso',
        message: `O passageiro confirmou a chegada do motorista. A viagem esta em curso.`
      },
      finish: {
        title: 'Viagem concluida',
        message: `A tua viagem foi concluida. Seleciona o tipo de fatura.`
      },
      cancel: {
        title: 'Viagem cancelada',
        message: `A viagem de ${formatRideLocation(updatedRide.origin)} para ${formatRideLocation(updatedRide.destination)} foi cancelada.`
      }
    };

    if (action === 'arrive') {
      addNotification({
        recipientType: 'driver',
        recipientId: getRideDriverId(updatedRide),
        rideId: updatedRide._id,
        title: 'Passageiro a bordo',
        message: `O passageiro confirmou que já estás no local. A viagem de ${formatRideLocation(updatedRide.origin)} para ${formatRideLocation(updatedRide.destination)} iniciou.`
      });
    }

    if (action === 'accept') {
      setDashboardSection('viagens');
      setAppState({ focusedRideId: normalizeId(updatedRide._id) }, 'ui:accepted-ride-focus');
    }

    await refreshDashboard();

    if (action === 'accept') {
      setTimeout(() => {
        clearRideFocusHighlights();
        const target = findRideElement(updatedRide._id);
        if (!target) return;
        target.classList.add('ride-row-highlight');
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 0);
    }

    setMessage(elements.dashboardMessage, config.success);
    setTimeout(() => setMessage(elements.dashboardMessage, ''), 4000);
    renderNotifications();
  } catch (error) {
    setMessage(elements.dashboardError, normalizeErrorMessage(error));
  }
}

async function handleDriverCancelRide(rideId) {
  if (!confirm('Tens a certeza que queres cancelar esta viagem? Ela voltará para a lista de viagens pendentes.')) return;

  setMessage(elements.dashboardError, '');
  setMessage(elements.dashboardMessage, '');

  try {
    const result = await apiFetch(`/api/rides/${rideId}/driver-cancel`, { method: 'POST' });
    await refreshDashboard();
    setMessage(elements.dashboardMessage, result.message || 'Cancelamento efetuado.');
    setTimeout(() => setMessage(elements.dashboardMessage, ''), 5000);
  } catch (error) {
    setMessage(elements.dashboardError, normalizeErrorMessage(error));
  }
}
window.handleDriverCancelRide = handleDriverCancelRide;

async function handlePassengerCancelRide(rideId, currentStatus) {
  const msg = currentStatus === 'accepted'
    ? 'Tens a certeza que queres cancelar esta viagem?\n\nComo a viagem já foi aceite, será cobrada uma taxa de cancelamento de 5€.'
    : 'Tens a certeza que queres cancelar esta viagem?';

  if (!confirm(msg)) return;

  setMessage(elements.dashboardError, '');
  setMessage(elements.dashboardMessage, '');

  try {
    const result = await apiFetch(`/api/rides/${rideId}/passenger-cancel`, { method: 'POST' });
    await refreshDashboard();
    const notice = result.invoice
      ? 'Viagem cancelada. Foi gerada uma fatura de 5€ por cancelamento.'
      : 'Viagem cancelada.';
    setMessage(elements.dashboardMessage, notice);
    setTimeout(() => setMessage(elements.dashboardMessage, ''), 5000);
  } catch (error) {
    setMessage(elements.dashboardError, normalizeErrorMessage(error));
  }
}
window.handlePassengerCancelRide = handlePassengerCancelRide;

async function handleRideRequest(event) {
  event.preventDefault();

  if (!isPassengerSession()) {
    setMessage(elements.dashboardError, 'Apenas clientes podem pedir viagens nesta vista.');
    return;
  }

  setMessage(elements.dashboardError, '');
  setMessage(elements.dashboardMessage, '');
  elements.rideRequestButton.disabled = true;

  const formData = new FormData(elements.rideRequestForm);
  const origin = {
    rua: String(formData.get('origin_rua') || '').trim(),
    lote: String(formData.get('origin_lote') || '').trim(),
    cidade: String(formData.get('origin_cidade') || '').trim(),
    latitude: Number(formData.get('origin_lat')),
    longitude: Number(formData.get('origin_lng'))
  };
  const destination = {
    rua: String(formData.get('dest_rua') || '').trim(),
    lote: String(formData.get('dest_lote') || '').trim(),
    cidade: String(formData.get('dest_cidade') || '').trim(),
    latitude: Number(formData.get('dest_lat')),
    longitude: Number(formData.get('dest_lng'))
  };
  const km = Number(formData.get('km'));

  if (!origin.rua || !origin.cidade || !destination.rua || !destination.cidade
      || !Number.isFinite(origin.latitude) || !Number.isFinite(origin.longitude)
      || !Number.isFinite(destination.latitude) || !Number.isFinite(destination.longitude)
      || !Number.isFinite(km) || km <= 0) {
    setMessage(elements.dashboardError, 'Preenche todos os campos de origem, destino, coordenadas e distancia.');
    elements.rideRequestButton.disabled = false;
    return;
  }

  try {
    const passengerId = getCurrentPassengerId() || state.user._id;
    const createdRide = await apiFetch('/api/rides', {
      method: 'POST',
      body: JSON.stringify({
        passenger: passengerId,
        n_pessoas: 1,
        origin,
        destination,
        km
      })
    });
    const originLabel = `${origin.rua}, ${origin.cidade}`;
    const destLabel = `${destination.rua}, ${destination.cidade}`;
    addNotification({
      recipientType: 'driver',
      rideId: createdRide._id,
      title: 'Novo pedido de viagem',
      message: `${state.user.nome} pediu uma viagem de ${originLabel} para ${destLabel}.`
    });
    addNotification({
      recipientType: 'passenger',
      recipientId: getCurrentUserId(),
      rideId: createdRide._id,
      title: 'Pedido registado',
      message: `O teu pedido de ${originLabel} para ${destLabel} foi enviado aos motoristas.`
    });
    elements.rideRequestForm.reset();
    syncMapMarkersFromInputs();
    setActiveMapPoint('origin');
    await refreshDashboard();
    setMessage(elements.dashboardMessage, 'Pedido de viagem criado com sucesso. Fica a aguardar a resposta de um motorista.');
    elements.dashboardMessage?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => setMessage(elements.dashboardMessage, ''), 4000);
    renderNotifications();
  } catch (error) {
    setMessage(elements.dashboardError, normalizeErrorMessage(error));
  } finally {
    elements.rideRequestButton.disabled = false;
  }
}


function hasLeafletMapSupport() {
  return Boolean(window.L && elements.rideMap);
}

function formatCoordinate(value) {
  return Number(value).toFixed(6);
}

function readCoordinate(input) {
  const value = Number(input?.value);
  return Number.isFinite(value) ? value : null;
}


function calculateDistanceKm(origin, destination) {
  if (!origin || !destination) return null;

  const [originLat, originLng] = origin;
  const [destLat, destLng] = destination;
  const earthRadiusKm = 6371;
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const deltaLat = toRadians(destLat - originLat);
  const deltaLng = toRadians(destLng - originLng);
  const lat1 = toRadians(originLat);
  const lat2 = toRadians(destLat);

  const haversine = Math.sin(deltaLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  const centralAngle = 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));

  return earthRadiusKm * centralAngle;
}

function getCoordinateFromLocation(location) {
  const latitude = Number(location?.latitude);
  const longitude = Number(location?.longitude);

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;

  return [latitude, longitude];
}

function getDriverReferenceCoordinate() {
  return getCoordinateFromLocation(state.user?.morada)
    || getCoordinateFromLocation(state.activeTurn?.driver?.morada);
}

function getRideDistanceFromDriver(ride) {
  const driverCoordinate = getDriverReferenceCoordinate();
  const originCoordinate = getCoordinateFromLocation(ride?.origin);

  if (!driverCoordinate || !originCoordinate) return null;
  return calculateDistanceKm(driverCoordinate, originCoordinate);
}

function sortAvailableRidesByDriverDistance(rides) {
  if (!getDriverReferenceCoordinate()) {
    return sortByNewest(rides, ['createdAt', 'horarioInicio']);
  }

  return [...rides].sort((a, b) => {
    const distanceA = getRideDistanceFromDriver(a);
    const distanceB = getRideDistanceFromDriver(b);

    if (distanceA === null && distanceB === null) {
      return getRideTimestamp(b) - getRideTimestamp(a);
    }

    if (distanceA === null) return 1;
    if (distanceB === null) return -1;

    return distanceA - distanceB || getRideTimestamp(b) - getRideTimestamp(a);
  });
}

function updateEstimatedDistance() {
  if (!elements.requestKm) return;

  const origin = getLocationCoordinate('origin');
  const destination = getLocationCoordinate('destination');
  const distanceKm = calculateDistanceKm(origin, destination);

  if (distanceKm === null || !Number.isFinite(distanceKm) || distanceKm <= 0) {
    return;
  }

  // Aproximação em linha reta entre coordenadas. O utilizador pode ajustar manualmente.
  elements.requestKm.value = Math.max(distanceKm, 0.1).toFixed(1);
}

function getLocationCoordinateInputs(pointType) {
  return pointType === 'destination'
    ? {
      rua: elements.destRua,
      lote: elements.destLote,
      cidade: elements.destCidade,
      lat: elements.destLat,
      lng: elements.destLng,
      label: 'destino'
    }
    : {
      rua: elements.originRua,
      lote: elements.originLote,
      cidade: elements.originCidade,
      lat: elements.originLat,
      lng: elements.originLng,
      label: 'origem'
    };
}

function getLocationCoordinate(pointType) {
  const inputs = getLocationCoordinateInputs(pointType);
  const lat = readCoordinate(inputs.lat);
  const lng = readCoordinate(inputs.lng);

  if (lat === null || lng === null) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  return [lat, lng];
}

function setMapPickerStatus(message) {
  if (elements.mapPickerStatus) {
    elements.mapPickerStatus.textContent = message;
  }
}

function setActiveMapPoint(pointType) {
  rideMapState.activePoint = pointType === 'destination' ? 'destination' : 'origin';

  elements.pickOriginButton?.classList.toggle('active', rideMapState.activePoint === 'origin');
  elements.pickDestinationButton?.classList.toggle('active', rideMapState.activePoint === 'destination');

  const label = rideMapState.activePoint === 'destination' ? 'destino' : 'origem';
  setMapPickerStatus(`Modo ativo: ${label}. Clica no mapa para preencher as coordenadas.`);
}

function removeLocationMarker(pointType) {
  if (!rideMapState.map) return;

  const markerKey = pointType === 'destination' ? 'destinationMarker' : 'originMarker';
  if (rideMapState[markerKey]) {
    rideMapState.map.removeLayer(rideMapState[markerKey]);
    rideMapState[markerKey] = null;
  }
}

function updateLocationMarker(pointType, lat, lng, panToMarker = true) {
  if (!hasLeafletMapSupport() || !rideMapState.map) return;

  const markerKey = pointType === 'destination' ? 'destinationMarker' : 'originMarker';
  const label = pointType === 'destination' ? 'Destino' : 'Origem';
  const markerOptions = {
    title: label,
    draggable: true
  };

  if (!rideMapState[markerKey]) {
    rideMapState[markerKey] = window.L.marker([lat, lng], markerOptions)
      .addTo(rideMapState.map)
      .bindPopup(label);

    rideMapState[markerKey].on('dragend', (event) => {
      const position = event.target.getLatLng();
      setLocationCoordinates(pointType, position.lat, position.lng, false);
    });
  } else {
    rideMapState[markerKey].setLatLng([lat, lng]);
  }

  if (panToMarker) {
    rideMapState.map.panTo([lat, lng]);
  }
}

function parseNominatimAddress(result) {
  const address = result?.address || {};
  const displayParts = String(result?.display_name || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  const rua = address.road || address.pedestrian || address.footway || address.cycleway ||
    address.path || address.neighbourhood || address.suburb || displayParts[0] || 'Morada sem rua identificada';
  const lote = address.house_number || address.building || address.house_name || 's/n';
  const cidade = address.city || address.town || address.village || address.municipality ||
    address.county || address.state_district || address.state || displayParts.at(-4) || displayParts.at(-3) || 'Localidade desconhecida';

  return { rua, lote, cidade };
}

function fillLocationAddress(pointType, address) {
  const inputs = getLocationCoordinateInputs(pointType);

  if (inputs.rua) inputs.rua.value = address.rua || '';
  if (inputs.lote) inputs.lote.value = address.lote || 's/n';
  if (inputs.cidade) inputs.cidade.value = address.cidade || '';
}

async function reverseGeocodeLocation(pointType, lat, lng) {
  const inputs = getLocationCoordinateInputs(pointType);
  const label = inputs.label;
  const lookupId = (rideMapState.reverseLookupSequence[pointType] || 0) + 1;
  rideMapState.reverseLookupSequence[pointType] = lookupId;

  setMapPickerStatus(`Coordenadas de ${label} atualizadas. A obter morada automaticamente...`);

  try {
    const params = new URLSearchParams({
      format: 'jsonv2',
      lat: String(lat),
      lon: String(lng),
      addressdetails: '1',
      zoom: '18',
      'accept-language': 'pt-PT'
    });
    const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params.toString()}`);

    if (!response.ok) {
      throw new Error('reverse-geocode-failed');
    }

    const result = await response.json();

    if (rideMapState.reverseLookupSequence[pointType] !== lookupId) {
      return;
    }

    const address = parseNominatimAddress(result);
    fillLocationAddress(pointType, address);
    setMapPickerStatus(`Origem/destino atualizado: morada de ${label} preenchida a partir do mapa.`);
  } catch (_error) {
    if (rideMapState.reverseLookupSequence[pointType] === lookupId) {
      setMapPickerStatus(`Coordenadas de ${label} atualizadas, mas não foi possível obter a morada automaticamente. Podes preencher a morada manualmente.`);
    }
  }
}

function setLocationCoordinates(pointType, lat, lng, panToMarker = true, fillAddress = true) {
  const inputs = getLocationCoordinateInputs(pointType);
  const label = inputs.label;

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

  inputs.lat.value = formatCoordinate(lat);
  inputs.lng.value = formatCoordinate(lng);
  updateLocationMarker(pointType, lat, lng, panToMarker);
  updateEstimatedDistance();

  if (fillAddress) {
    reverseGeocodeLocation(pointType, lat, lng);
  } else {
    setMapPickerStatus(`Coordenadas de ${label} atualizadas: ${formatCoordinate(lat)}, ${formatCoordinate(lng)}.`);
  }
}

function getInitialMapCenter() {
  return getLocationCoordinate('origin') || getLocationCoordinate('destination') || DEFAULT_MAP_CENTER;
}

function syncMapMarkersFromInputs() {
  const origin = getLocationCoordinate('origin');
  const destination = getLocationCoordinate('destination');

  if (origin) {
    updateLocationMarker('origin', origin[0], origin[1], false);
  } else {
    removeLocationMarker('origin');
  }

  if (destination) {
    updateLocationMarker('destination', destination[0], destination[1], false);
  } else {
    removeLocationMarker('destination');
  }
}

function ensureRideMap() {
  if (!elements.rideMap) return;

  if (!window.L) {
    setMapPickerStatus('Mapa indisponível: a biblioteca Leaflet não foi carregada. Podes preencher as coordenadas manualmente.');
    return;
  }

  if (!rideMapState.map) {
    rideMapState.map = window.L.map(elements.rideMap).setView(getInitialMapCenter(), 12);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(rideMapState.map);

    rideMapState.map.on('click', (event) => {
      setLocationCoordinates(rideMapState.activePoint, event.latlng.lat, event.latlng.lng);
      if (rideMapState.activePoint === 'origin') {
        setActiveMapPoint('destination');
      }
    });

    setActiveMapPoint('origin');
  }

  syncMapMarkersFromInputs();
  setTimeout(() => rideMapState.map.invalidateSize(), 120);
}

function handleCoordinateInputChange(event) {
  const input = event.target;
  const pointType = input === elements.destLat || input === elements.destLng ? 'destination' : 'origin';
  const coordinate = getLocationCoordinate(pointType);

  if (coordinate) {
    updateLocationMarker(pointType, coordinate[0], coordinate[1], false);
  } else {
    removeLocationMarker(pointType);
  }

  updateEstimatedDistance();
}

function handleUseCurrentLocation() {
  if (!navigator.geolocation) {
    setMapPickerStatus('O navegador não suporta geolocalização. Usa o mapa ou escreve as coordenadas manualmente.');
    return;
  }

  elements.useCurrentLocationButton.disabled = true;
  setMapPickerStatus('A obter a tua localização...');

  navigator.geolocation.getCurrentPosition(
    (position) => {
      const { latitude, longitude } = position.coords;
      const pointType = rideMapState.activePoint === 'destination' ? 'destination' : 'origin';
      setLocationCoordinates(pointType, latitude, longitude);
      if (pointType === 'origin') {
        setActiveMapPoint('destination');
      }
      elements.useCurrentLocationButton.disabled = false;
    },
    () => {
      setMapPickerStatus('Não foi possível obter a localização. Confirma as permissões do navegador ou escolhe o ponto no mapa.');
      elements.useCurrentLocationButton.disabled = false;
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
  );
}

function pdfText(str) {
  return String(str || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function downloadInvoicePdf(invoiceId) {
  const invoice = state.invoices.find((inv) => normalizeId(inv._id) === normalizeId(invoiceId));
  if (!invoice) {
    setMessage(elements.dashboardError, 'Fatura nao encontrada.');
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const lh = 7;
  let y = 20;

  doc.setFontSize(18);
  doc.setFont('Helvetica', 'bold');
  doc.text('PTIR Taxi System', 105, y, { align: 'center' });
  y += 8;
  doc.setFontSize(12);
  doc.setFont('Helvetica', 'normal');
  doc.text('Fatura de Transporte', 105, y, { align: 'center' });
  y += 10;
  doc.line(15, y, 195, y);
  y += 8;

  doc.setFontSize(11);
  doc.setFont('Helvetica', 'bold');
  doc.text('Dados da Fatura', 15, y);
  y += lh;
  doc.setFont('Helvetica', 'normal');
  doc.text(`Numero: ${pdfText(invoice.numero_fatura)}`, 15, y); y += lh;
  doc.text(`Data: ${pdfText(formatDate(invoice.data))}`, 15, y); y += lh;
  doc.text(`Tipo: ${pdfText(invoice.tipo_fatura)}`, 15, y); y += lh * 1.5;
  doc.text(`Estado pagamento: ${pdfText(formatPaymentStatus(invoice.estado_pagamento))}`, 15, y); y += lh;
  if (invoice.metodo_pagamento) { doc.text(`Pagamento: ${pdfText(formatPaymentMethod(invoice.metodo_pagamento))}`, 15, y); y += lh; }
  if (invoice.data_pagamento) { doc.text(`Data pagamento: ${pdfText(formatDateTime(invoice.data_pagamento))}`, 15, y); y += lh; }
  if (invoice.valor_pago) { doc.text(`Valor pago: ${pdfText(formatCurrency(invoice.valor_pago))}`, 15, y); y += lh; }

  const clientes = Array.isArray(invoice.clientes) && invoice.clientes.length
    ? invoice.clientes
    : (invoice.cliente ? [invoice.cliente] : []);
  doc.setFont('Helvetica', 'bold');
  doc.text('Dados do Cliente', 15, y); y += lh;
  doc.setFont('Helvetica', 'normal');
  if (clientes.length) {
    clientes.forEach((c) => {
      if (c.nome) { doc.text(`Nome: ${pdfText(c.nome)}`, 15, y); y += lh; }
      if (c.nif) { doc.text(`NIF: ${pdfText(c.nif)}`, 15, y); y += lh; }
    });
  } else {
    doc.text('Sem dados do cliente', 15, y); y += lh;
  }
  y += lh * 0.5;

  const rideSnapshot = invoice.viagem || null;
  const driverSnapshot = invoice.motorista || null;
  const taxiSnapshot = invoice.taxi || null;

  if ((invoice.ride && typeof invoice.ride === 'object') || rideSnapshot) {
    const ride = invoice.ride && typeof invoice.ride === 'object' ? invoice.ride : {};
    doc.setFont('Helvetica', 'bold');
    doc.text('Dados da Viagem', 15, y); y += lh;
    doc.setFont('Helvetica', 'normal');
    const maxW = 170;
    const origin = rideSnapshot?.origem || ride.origin;
    const destination = rideSnapshot?.destino || ride.destination;
    const originLines = doc.splitTextToSize(`Origem: ${pdfText(formatRideLocation(origin))}`, maxW);
    doc.text(originLines, 15, y); y += originLines.length * lh;
    const destLines = doc.splitTextToSize(`Destino: ${pdfText(formatRideLocation(destination))}`, maxW);
    doc.text(destLines, 15, y); y += destLines.length * lh;
    const distance = rideSnapshot?.distancia_km || ride.km;
    const start = rideSnapshot?.horario_inicio || ride.horarioInicio;
    const end = rideSnapshot?.horario_fim || ride.horarioFim;
    if (distance) { doc.text(`Distancia: ${distance} km`, 15, y); y += lh; }
    if (rideSnapshot?.duracao_minutos) { doc.text(`Duracao: ${rideSnapshot.duracao_minutos} min`, 15, y); y += lh; }
    if (start) { doc.text(`Inicio: ${pdfText(formatDateTime(start))}`, 15, y); y += lh; }
    if (end) { doc.text(`Fim: ${pdfText(formatDateTime(end))}`, 15, y); y += lh; }
    if (rideSnapshot?.estado) { doc.text(`Estado: ${pdfText(rideSnapshot.estado)}`, 15, y); y += lh; }
    const driver = driverSnapshot || ride.acceptedBy || ride.driver;
    if (driver?.nome) { doc.text(`Motorista: ${pdfText(driver.nome)}`, 15, y); y += lh; }
    const taxi = taxiSnapshot || ride.taxi;
    if (taxi && typeof taxi === 'object') {
      const taxiLabel = [taxi.matricula, taxi.marca, taxi.modelo].filter(Boolean).join(' | ');
      if (taxiLabel) { doc.text(`Taxi: ${pdfText(taxiLabel)}`, 15, y); y += lh; }
    }
    y += lh * 0.5;
  }

  doc.line(15, y, 195, y); y += 8;
  doc.setFontSize(13);
  doc.setFont('Helvetica', 'bold');
  if (invoice.subtotal) {
    doc.text(`Subtotal: ${pdfText(formatCurrency(invoice.subtotal))}`, 195, y, { align: 'right' });
    y += lh;
  }
  doc.text(`Total: ${pdfText(formatCurrency(invoice.total || invoice.valor))}`, 195, y, { align: 'right' });

  doc.save(`fatura-${invoice.numero_fatura}.pdf`);
}

window.downloadInvoicePdf = downloadInvoicePdf;

async function loadInvoices() {
  if (!isPassengerSession()) {
    setAppState({ invoices: [] }, 'data:invoices-cleared');
    elements.invoicesCount.textContent = 'Disponivel apenas para clientes';
    renderTableRows(
      elements.invoicesTable,
      [],
      'Sem faturas para mostrar.',
      () => '',
      7
    );
    return;
  }

  const invoicesResponse = await apiFetch('/api/invoices/me');
  const invoices = sortByNewest(invoicesResponse.data || [], ['data', 'createdAt']);
  setAppState({ invoices }, 'data:invoices-loaded');
  elements.invoicesCount.textContent = `${invoices.length} fatura(s)`;
  renderStats();
  renderTableRows(
    elements.invoicesTable,
    invoices,
    'Este cliente ainda nao tem faturas no historico.',
    (invoice) => `
      <tr>
        <td data-label="Número">${escapeHtml(invoice.numero_fatura)}</td>
        <td data-label="Data">${escapeHtml(formatDate(invoice.data))}</td>
        <td data-label="Valor">${escapeHtml(formatCurrency(invoice.valor))}</td>
        <td data-label="Tipo">${escapeHtml(invoice.tipo_fatura)}</td>
        <td data-label="Pagamento">
          <span class="status-pill status-${invoice.estado_pagamento === 'paid' ? 'completed' : 'pending'}">
            ${escapeHtml(formatPaymentStatus(invoice.estado_pagamento))}
          </span>
          <div class="card-meta">${escapeHtml(formatPaymentMethod(invoice.metodo_pagamento))}</div>
        </td>
        <td data-label="Acao">${renderInvoicePaymentAction(invoice)}</td>
        <td data-label="PDF"><button type="button" class="inline-button" onclick="window.downloadInvoicePdf('${escapeHtml(String(invoice._id))}')">PDF</button></td>
      </tr>
    `,
    7
  );
}

async function handleInvoicePayment(invoiceId) {
  const methodSelect = document.getElementById(`payment-method-${invoiceId}`);
  const metodoPagamento = methodSelect?.value || 'MBWay';

  setMessage(elements.dashboardError, '');
  setMessage(elements.dashboardMessage, '');

  try {
    await apiFetch(`/api/invoices/${invoiceId}/payment`, {
      method: 'POST',
      body: JSON.stringify({ metodo_pagamento: metodoPagamento })
    });
    await refreshDashboard();
    setMessage(elements.dashboardMessage, 'Pagamento registado com sucesso.');
  } catch (error) {
    setMessage(elements.dashboardError, normalizeErrorMessage(error));
  }
}

window.handleInvoicePayment = handleInvoicePayment;

function showInvoiceModal(rideId) {
  setAppState({ pendingInvoiceRideId: rideId }, 'ui:invoice-modal-open');
  if (elements.invoiceModal) elements.invoiceModal.hidden = false;
}

async function handleInvoiceChoice(tipo) {
  const rideId = state.pendingInvoiceRideId;
  if (!rideId) return;
  if (elements.invoiceSimplificadaBtn) elements.invoiceSimplificadaBtn.disabled = true;
  if (elements.invoiceCompletaBtn) elements.invoiceCompletaBtn.disabled = true;

  try {
    await apiFetch('/api/invoices', {
      method: 'POST',
      body: JSON.stringify({ ride: rideId, tipo_fatura: tipo })
    });
    setAppState({ pendingInvoiceRideId: null }, 'ui:invoice-modal-close');
    if (elements.invoiceModal) elements.invoiceModal.hidden = true;
    await refreshDashboard();
    setMessage(elements.dashboardMessage, 'Fatura criada com sucesso.');
  } catch (error) {
    const msg = normalizeErrorMessage(error);
    if (msg.toLowerCase().includes('duplicate') || msg.toLowerCase().includes('ja existe') || msg.toLowerCase().includes('unique')) {
      setAppState({ pendingInvoiceRideId: null }, 'ui:invoice-modal-close');
      if (elements.invoiceModal) elements.invoiceModal.hidden = true;
      await refreshDashboard();
    } else {
      setMessage(elements.dashboardError, msg);
    }
  } finally {
    if (elements.invoiceSimplificadaBtn) elements.invoiceSimplificadaBtn.disabled = false;
    if (elements.invoiceCompletaBtn) elements.invoiceCompletaBtn.disabled = false;
  }
}

function checkPendingInvoices() {
  if (!isPassengerSession() || state.pendingInvoiceRideId) return;
  const invoicedRideIds = new Set(
    state.invoices.map((inv) => normalizeId(inv.ride?._id || inv.ride))
  );
  const needsInvoice = state.rides.find(
    (r) => r.status === 'completed' && !invoicedRideIds.has(normalizeId(r._id))
  );
  if (needsInvoice) {
    showInvoiceModal(needsInvoice._id);
  }
}

async function refreshDashboard() {
  if (!state.token) {
    return;
  }

  setMessage(elements.dashboardError, '');
  setMessage(elements.dashboardMessage, '');
  elements.ridesCount.textContent = 'A carregar...';
  elements.invoicesCount.textContent = 'A carregar...';

  const tasks = isGestorSession()
    ? [loadGestorData(), ...(state.currentSection === 'carros' ? [loadGestorCars()] : [])]
    : isPassengerSession()
    ? [loadRides(), loadInvoices()]
    : isAdminSession()
    ? [loadRides()]
    : [loadDriverTurns().then(() => Promise.all([loadRides(), loadDriverRefuels()]))];

  const results = await Promise.allSettled(tasks);
  const firstError = results
    .filter((result) => result.status === 'rejected')
    .map((result) => result.reason)
    .find(Boolean);

  if (!firstError) {
    setLastUpdated();
    renderNotifications();
    applyDashboardSectionVisibility();
    checkPendingInvoices();
    return;
  }

  if (
    firstError.message === 'Sessao invalida ou expirada.' ||
    firstError.message === 'Autenticacao obrigatoria.' ||
    firstError.message === 'Invalid or expired token' ||
    firstError.message === 'Authentication required'
  ) {
    handleLogout();
    setMessage(elements.loginError, sessionExpiredMessage);
    return;
  }

  setMessage(elements.dashboardError, normalizeErrorMessage(firstError));
  renderNotifications();
  applyDashboardSectionVisibility();
}

function getTaxiMotorType(taxi) {
  return typeof taxi === 'object' && taxi ? String(taxi.tipo_motor || '').toLowerCase() : '';
}

function isElectricTaxi(taxi) {
  const motorType = getTaxiMotorType(taxi);
  return motorType === 'elétrico' || motorType === 'eletrico';
}

function updateDriverRefuelEnergyUi(turn) {
  if (!elements.refuelFuel || !elements.refuelQty || !elements.refuelQtyLabel) return;

  const electric = isElectricTaxi(turn?.taxi);
  elements.refuelFuel.innerHTML = electric
    ? '<option value="Eletricidade">Eletricidade</option>'
    : `
      <option value="">Selecionar...</option>
      <option value="Gasolina">Gasolina</option>
      <option value="Gasóleo">Gasóleo</option>
      <option value="GPL">GPL</option>
    `;
  elements.refuelFuel.value = electric ? 'Eletricidade' : '';
  elements.refuelQtyLabel.textContent = electric ? 'Quantidade (kWh)' : 'Quantidade (litros)';
  elements.refuelQty.placeholder = electric ? '65 kWh' : '40 L';
}

function getRefuelUnit(refuel) {
  return refuel?.unidade_energia === 'kWh' || refuel?.tipo_combustivel === 'Eletricidade'
    ? 'kWh'
    : 'L';
}

function renderDriverRefuels(refuels) {
  if (!elements.driverRefuelsCount || !elements.driverRefuelsTable) return;

  elements.driverRefuelsCount.textContent = refuels.length
    ? `${refuels.length} abastecimento(s) registado(s)`
    : 'Sem abastecimentos registados';

  renderTableRows(
    elements.driverRefuelsTable,
    refuels,
    'Sem abastecimentos registados.',
    (refuel) => `
      <tr>
        <td data-label="Data">${escapeHtml(formatDateTime(refuel.dataInicio || refuel.data || refuel.createdAt))}</td>
        <td data-label="Taxi">${escapeHtml(formatTaxiLabel(refuel.taxi))}</td>
        <td data-label="Tipo">${escapeHtml(refuel.tipo_combustivel || '-')}</td>
        <td data-label="Quantidade">${escapeHtml(`${Number(refuel.quantidade || 0).toFixed(1)} ${getRefuelUnit(refuel)}`)}</td>
        <td data-label="Custo">${escapeHtml(formatCurrency(refuel.custo_total))}</td>
        <td data-label="Km">${escapeHtml(`${Number(refuel.quilometragem_atual || 0).toFixed(0)} km`)}</td>
      </tr>
    `,
    6
  );
}

async function loadDriverRefuels() {
  const driverId = getEffectiveDriverId();
  if (!driverId || !elements.driverRefuelsTable) return;

  if (elements.driverRefuelsCount) {
    elements.driverRefuelsCount.textContent = 'A carregar...';
  }

  const response = await apiFetch(`/api/refuels/driver/${driverId}`);
  const refuels = sortByNewest(response.data || response || [], ['dataInicio', 'data', 'createdAt']);
  setAppState({ driverRefuels: refuels }, 'data:driver-refuels-loaded');
  renderDriverRefuels(refuels);
}

function renderDriverTurns(turns) {
  const now = new Date();
  const activeTurn = turns.find(t => new Date(t.dataInicio) <= now && new Date(t.dataFim) >= now) || null;
  const pastTurns = turns.filter(t => t !== activeTurn);

  setAppState({ activeTurn }, 'data:active-turn-updated');
  renderSectionNav();
  stopShiftCountdown();

  if (activeTurn) {
    elements.driverActiveTurnContent.innerHTML = `
      <div class="turn-info">
        <span class="status-pill status-ongoing">Em Curso</span>
        <p id="driver-shift-countdown" class="turn-countdown">Turno termina em: --:--:--</p>
        <p><strong>Taxi:</strong> ${escapeHtml(formatTaxiLabel(activeTurn.taxi))}</p>
        <p><strong>Inicio:</strong> ${escapeHtml(formatDateTime(activeTurn.dataInicio))}</p>
        <p><strong>Fim:</strong> ${escapeHtml(formatDateTime(activeTurn.dataFim))}</p>
      </div>
    `;
    startShiftCountdown(activeTurn);
    updateDriverRefuelEnergyUi(activeTurn);
    elements.driverRefuelCard.hidden = false;
    if (elements.driverRefuelForm) elements.driverRefuelForm.hidden = false;
    if (elements.driverRefuelState) {
      elements.driverRefuelState.textContent = `Turno ativo no taxi ${formatTaxiLabel(activeTurn.taxi)}. Podes registar um novo abastecimento.`;
    }
  } else {
    elements.driverActiveTurnContent.innerHTML = '<p class="card-meta">Sem turno ativo de momento.</p>';
    elements.driverRefuelCard.hidden = false;
    if (elements.driverRefuelForm) elements.driverRefuelForm.hidden = true;
    if (elements.driverRefuelState) {
      elements.driverRefuelState.textContent = 'Sem turno ativo para novo abastecimento. O historico continua disponivel abaixo.';
    }
  }

  elements.driverTurnsCount.textContent = `${pastTurns.length} turno(s) anterior(es)`;
  renderTableRows(
    elements.driverTurnsTable,
    pastTurns,
    'Sem turnos anteriores.',
    (turn) => `
      <tr>
        <td data-label="Táxi">${escapeHtml(formatTaxiLabel(turn.taxi))}</td>
        <td data-label="Início">${escapeHtml(formatDateTime(turn.dataInicio))}</td>
        <td data-label="Fim">${escapeHtml(formatDateTime(turn.dataFim))}</td>
        <td data-label="Estado"><span class="status-pill status-completed">Concluido</span></td>
      </tr>
    `,
    4
  );
}

async function loadDriverTurns() {
  const driverId = getEffectiveDriverId();
  if (!driverId) return;
  const response = await apiFetch(`/api/turns/driver/${driverId}`);
  const turns = sortByNewest(response.data || response || [], ['dataInicio']);

  if (state.loginTime && Array.isArray(state.driverTurns)) {
    const knownIds = new Set(state.driverTurns.map((t) => normalizeId(t._id)));
    turns.forEach((turn) => {
      if (knownIds.has(normalizeId(turn._id))) return;
      const createdAt = turn.createdAt ? new Date(turn.createdAt) : null;
      if (!createdAt || createdAt <= state.loginTime) return;
      const durationMs = new Date(turn.dataFim) - new Date(turn.dataInicio);
      const durationH = Math.floor(durationMs / 3600000);
      const durationM = Math.floor((durationMs % 3600000) / 60000);
      const durationStr = durationH > 0 ? `${durationH}h ${durationM}m` : `${durationM}m`;
      const taxiLabel = formatTaxiLabel(turn.taxi);

      addNotification({
        recipientType: 'driver',
        recipientId: driverId,
        title: 'Novo turno atribuído',
        message: `Foste alocado ao turno de ${formatDateTime(turn.dataInicio)} no taxi ${taxiLabel} até ${formatDateTime(turn.dataFim)} com duração de ${durationStr}.`
      });
    });
  }

  setAppState({ driverTurns: turns }, 'data:driver-turns-loaded');
  renderDriverTurns(turns);
  applyDashboardSectionVisibility();
}

async function handleCreateRefuel(event) {
  event.preventDefault();
  clearFieldErrors(elements.driverRefuelForm);
  if (elements.driverRefuelButton) elements.driverRefuelButton.disabled = true;

  if (!state.activeTurn) {
    setMessage(elements.dashboardError, 'Sem turno ativo para registar abastecimento.');
    if (elements.driverRefuelButton) elements.driverRefuelButton.disabled = false;
    return;
  }

  const formData = new FormData(elements.driverRefuelForm);
  const tipo_combustivel = formData.get('tipo_combustivel');
  const quantidade = Number(formData.get('quantidade'));
  const custo_total = Number(formData.get('custo_total'));
  const quilometragem_atual = Number(formData.get('quilometragem_atual'));

  let hasError = false;
  if (!tipo_combustivel) {
    setFieldError(elements.refuelFuel, 'Seleciona um tipo de combustível');
    hasError = true;
  }
  if (!Number.isFinite(quantidade) || quantidade <= 0) {
    setFieldError(elements.refuelQty, 'Indica uma quantidade válida (> 0)');
    hasError = true;
  }
  const refuelCostInput = elements.driverRefuelForm?.querySelector('[name="custo_total"]');
  if (!Number.isFinite(custo_total) || custo_total <= 0) {
    setFieldError(refuelCostInput, 'Indica um custo válido (> 0)');
    hasError = true;
  }
  const refuelKmInput = elements.driverRefuelForm?.querySelector('[name="quilometragem_atual"]');
  if (!Number.isFinite(quilometragem_atual) || quilometragem_atual < 0) {
    setFieldError(refuelKmInput, 'Indica a quilometragem atual (>= 0)');
    hasError = true;
  }

  if (hasError) {
    if (elements.driverRefuelButton) elements.driverRefuelButton.disabled = false;
    return;
  }

  const taxiId = typeof state.activeTurn.taxi === 'object'
    ? state.activeTurn.taxi._id
    : state.activeTurn.taxi;

  try {
    await apiFetch('/api/refuels', {
      method: 'POST',
      body: JSON.stringify({ taxi: taxiId, turn: state.activeTurn._id, tipo_combustivel, quantidade, custo_total, quilometragem_atual })
    });
    elements.driverRefuelForm.reset();
    await loadDriverRefuels();
    clearFieldErrors(elements.driverRefuelForm);
    setMessage(elements.dashboardMessage, 'Abastecimento registado com sucesso.');
  } catch (error) {
    setMessage(elements.dashboardError, normalizeErrorMessage(error));
  } finally {
    if (elements.driverRefuelButton) elements.driverRefuelButton.disabled = false;
  }
}

function updateGestorTurnEnd() {
  const date = elements.turnDate?.value;
  const time = elements.turnTime?.value;
  const duration = Number(elements.turnDuration?.value);
  if (!date || !time || !duration || duration <= 0) {
    if (elements.turnEndDisplay) elements.turnEndDisplay.textContent = '—';
    return;
  }
  const startDate = new Date(`${date}T${time}`);
  if (Number.isNaN(startDate.getTime())) return;
  const endDate = new Date(startDate.getTime() + duration * 3600000);
  if (elements.turnEndDisplay) {
    elements.turnEndDisplay.textContent = `Fim: ${formatDateTime(endDate)}`;
  }
}

function renderGestorTurns(turns) {
  elements.gestorTurnsCount.textContent = `${turns.length} turno(s)`;
  renderTableRows(
    elements.gestorTurnsTable,
    turns,
    'Sem turnos registados.',
    (turn) => `
      <tr>
        <td data-label="Motorista">${escapeHtml(formatPersonName(turn.driver))}</td>
        <td data-label="Táxi">${escapeHtml(formatTaxiLabel(turn.taxi))}</td>
        <td data-label="Início">${escapeHtml(formatDateTime(turn.dataInicio))}</td>
        <td data-label="Fim">${escapeHtml(formatDateTime(turn.dataFim))}</td>
        <td data-label="Ações">
          <button type="button" class="inline-button" onclick="window.handleDeleteGestorTurn('${turn._id}')">
            Eliminar
          </button>
        </td>
      </tr>
    `,
    5
  );
}

async function loadGestorData() {
  const [turnsRes, driversRes, taxisRes] = await Promise.all([
    apiFetch('/api/turns'),
    apiFetch('/api/drivers'),
    apiFetch('/api/taxis')
  ]);

  setAppState({
    gestorTurns: sortByNewest(turnsRes.data || turnsRes || [], ['dataInicio', 'createdAt']),
    gestorDrivers: driversRes.data || driversRes || [],
    gestorTaxis: taxisRes.data || taxisRes || []
  }, 'data:gestor-loaded');

  renderGestorTurns(state.gestorTurns);

  if (elements.turnDriverSelect) {
    const current = elements.turnDriverSelect.value;
    elements.turnDriverSelect.innerHTML = '<option value="">Selecionar motorista...</option>' +
      state.gestorDrivers.map(d => `<option value="${escapeHtml(d._id)}" ${d._id === current ? 'selected' : ''}>${escapeHtml(d.nome)} (${escapeHtml(d.nif)})</option>`).join('');
  }

  if (elements.turnTaxiSelect) {
    const current = elements.turnTaxiSelect.value;
    elements.turnTaxiSelect.innerHTML = '<option value="">Selecionar taxi...</option>' +
      state.gestorTaxis.map(t => `<option value="${escapeHtml(t._id)}" ${t._id === current ? 'selected' : ''}>${escapeHtml(formatTaxiLabel(t))}</option>`).join('');
  }
}

async function handleCreateGestorTurn(event) {
  event.preventDefault();
  if (elements.gestorError) setMessage(elements.gestorError, '');
  clearFieldErrors(elements.createTurnForm);
  if (elements.createTurnButton) elements.createTurnButton.disabled = true;

  const formData = new FormData(elements.createTurnForm);
  const driver = formData.get('driver');
  const taxi = formData.get('taxi');
  const date = elements.turnDate?.value;
  const time = elements.turnTime?.value;
  const duration = Number(elements.turnDuration?.value);

  let hasError = false;
  if (!driver) { setFieldError('turn-driver', 'Seleciona um motorista'); hasError = true; }
  if (!taxi) { setFieldError('turn-taxi', 'Seleciona um taxi'); hasError = true; }
  if (!date) { setFieldError('turn-date', 'Seleciona uma data'); hasError = true; }
  if (!time) { setFieldError('turn-time', 'Indica a hora de inicio'); hasError = true; }
  if (!duration || duration <= 0) { setFieldError('turn-duration', 'Duracao invalida'); hasError = true; }

  if (hasError) {
    if (elements.createTurnButton) elements.createTurnButton.disabled = false;
    return;
  }

  const startDate = new Date(`${date}T${time}`);
  const dataInicio = startDate.toISOString();
  const dataFim = new Date(startDate.getTime() + duration * 3600000).toISOString();
  const driverLabel = elements.turnDriverSelect?.selectedOptions?.[0]?.textContent || 'motorista selecionado';
  const taxiLabel = elements.turnTaxiSelect?.selectedOptions?.[0]?.textContent || 'taxi selecionado';

  try {
    await apiFetch('/api/turns', {
      method: 'POST',
      body: JSON.stringify({ driver, taxi, dataInicio, dataFim })
    });
    elements.createTurnForm.reset();
    if (elements.turnEndDisplay) elements.turnEndDisplay.textContent = '—';
    await loadGestorData();
    if (hasDriverRole()) {
      await loadDriverTurns();
      renderNotifications();
    }
    setMessage(elements.dashboardMessage, `Turno criado para ${driverLabel} no ${taxiLabel}.`);
    setTimeout(() => setMessage(elements.dashboardMessage, ''), 4000);
  } catch (error) {
    const errorTarget = elements.gestorError || elements.dashboardError;
    setMessage(errorTarget, normalizeErrorMessage(error));
  } finally {
    if (elements.createTurnButton) elements.createTurnButton.disabled = false;
  }
}

async function handleDeleteGestorTurn(turnId) {
  if (!turnId) return;
  if (!confirm('Tens a certeza que queres eliminar este turno?')) return;

  try {
    await apiFetch(`/api/turns/${turnId}`, { method: 'DELETE' });
    await loadGestorData();
    setMessage(elements.dashboardMessage, 'Turno eliminado com sucesso!');
  } catch (error) {
    setMessage(elements.dashboardError, normalizeErrorMessage(error));
  }
}

/* ── Gestão de Carros ─────────────────────────────────────────────── */

async function loadGestorCars() {
  try {
    if (elements.gestorCarsCount) elements.gestorCarsCount.textContent = 'A carregar...';
    const data = await apiFetch('/api/taxis/summary');
    setAppState({ gestorCarsData: Array.isArray(data) ? data : [] }, 'data:gestor-cars-loaded');
    renderGestorCarList();
  } catch (error) {
    if (elements.gestorCarsCount) elements.gestorCarsCount.textContent = 'Erro ao carregar.';
    if (elements.gestorCarError) setMessage(elements.gestorCarError, normalizeErrorMessage(error));
  }
}

function applyCarFiltersAndSearch(cars) {
  const filter = state.gestorCarFilter || 'todos';
  const search = (state.gestorCarSearch || '').toLowerCase().trim();

  let result = [...cars];

  if (search) {
    result = result.filter((car) =>
      (car.matricula || '').toLowerCase().includes(search) ||
      (car.marca || '').toLowerCase().includes(search) ||
      (car.modelo || '').toLowerCase().includes(search)
    );
  }

  switch (filter) {
    case 'em-uso':
      result = result.filter((car) => car.isCurrentlyInUse);
      break;
    case 'sem-uso':
      result = result.filter((car) => !car.isCurrentlyInUse);
      break;
    case 'luxuosos':
      result = result.filter((car) => (car.nivel_conforto || '').toLowerCase() === 'luxuoso');
      break;
    case 'basicos':
      result = result.filter((car) => ['básico', 'basico'].includes((car.nivel_conforto || '').toLowerCase()));
      break;
    case 'ultimos-usados':
      result = result.sort((a, b) => {
        const da = a.lastUsedDate ? new Date(a.lastUsedDate).getTime() : 0;
        const db = b.lastUsedDate ? new Date(b.lastUsedDate).getTime() : 0;
        return db - da;
      });
      break;
    case 'mais-abastecimentos':
      result = result.sort((a, b) => (b.refuelCount || 0) - (a.refuelCount || 0));
      break;
    case 'abastecimento-recente':
      result = result.sort((a, b) => {
        const da = a.lastRefuelDate ? new Date(a.lastRefuelDate).getTime() : 0;
        const db = b.lastRefuelDate ? new Date(b.lastRefuelDate).getTime() : 0;
        return db - da;
      });
      break;
    case 'abastecimento-antigo':
      result = result.sort((a, b) => {
        const da = a.lastRefuelDate ? new Date(a.lastRefuelDate).getTime() : Infinity;
        const db = b.lastRefuelDate ? new Date(b.lastRefuelDate).getTime() : Infinity;
        return da - db;
      });
      break;
    default:
      break;
  }

  return result;
}

function renderGestorCarList() {
  if (!elements.gestorCarsList || !elements.gestorCarsCount) return;
  const cars = applyCarFiltersAndSearch(state.gestorCarsData || []);
  elements.gestorCarsCount.textContent = `${cars.length} carro(s)`;

  if (!cars.length) {
    elements.gestorCarsList.innerHTML = '<p class="empty-state">Nenhum carro encontrado.</p>';
    return;
  }

  elements.gestorCarsList.innerHTML = cars.map((car) => {
    const inUse = car.isCurrentlyInUse;
    const confortoLabel = (car.nivel_conforto || '').toLowerCase() === 'luxuoso' ? 'Luxuoso' : 'Básico';
    const lastRefuelLabel = car.lastRefuelDate ? formatDate(car.lastRefuelDate) : '—';
    const driverLabel = car.activeTurnDriver ? escapeHtml(formatPersonName(car.activeTurnDriver)) : '—';

    return `
      <article class="car-list-item" role="button" tabindex="0"
        data-car-id="${escapeHtml(normalizeId(car._id))}"
        onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window.openCarDetail('${escapeHtml(normalizeId(car._id))}');}">
        <div class="car-list-item-header">
          <span class="car-list-matricula">${escapeHtml(car.matricula)}</span>
          <span class="status-pill ${inUse ? 'status-ongoing' : 'status-completed'}">${inUse ? 'Em uso' : 'Disponível'}</span>
        </div>
        <div class="car-list-item-body">
          <span class="car-list-name">${escapeHtml(car.marca)} ${escapeHtml(car.modelo)}</span>
          <span class="car-list-meta">${escapeHtml(String(car.anoCompra))} · ${escapeHtml(confortoLabel)} · ${escapeHtml(car.tipo_motor)}</span>
        </div>
        <div class="car-list-item-footer">
          ${inUse ? `<span class="car-list-meta">Motorista: <strong>${driverLabel}</strong></span>` : ''}
          <span class="car-list-meta">Último abast.: <strong>${escapeHtml(lastRefuelLabel)}</strong></span>
          <span class="car-list-meta">Abast.: <strong>${car.refuelCount || 0}</strong></span>
          <span class="car-list-meta">Km: <strong>${escapeHtml(String(car.quilometragem_atual || 0))}</strong></span>
        </div>
      </article>
    `;
  }).join('');

  elements.gestorCarsList.querySelectorAll('.car-list-item').forEach((item) => {
    item.addEventListener('click', () => openCarDetail(item.dataset.carId));
  });
}

async function openCarDetail(taxiId) {
  if (!elements.carDetailModal || !elements.carDetailContent) return;
  elements.carDetailContent.innerHTML = '<p class="card-meta">A carregar...</p>';
  elements.carDetailModal.hidden = false;
  try {
    const detail = await apiFetch(`/api/taxis/${taxiId}/detail`);
    window._currentCarDetail = detail;
    renderCarDetailModal(detail);
  } catch (error) {
    elements.carDetailContent.innerHTML = `<p class="message error" style="display:block">${escapeHtml(normalizeErrorMessage(error))}</p>`;
  }
}
window.openCarDetail = openCarDetail;

function renderCarDetailModal(detail) {
  const { taxi, rides, turns, refuels, stats, lastRide, lastTurn, lastDriver, lastRefuel } = detail;
  if (elements.carDetailTitle) {
    elements.carDetailTitle.textContent = `${taxi.matricula} — ${taxi.marca} ${taxi.modelo}`;
  }

  const currentMileage = lastRefuel ? lastRefuel.quilometragem_atual : 0;

  const lastRefuelHtml = lastRefuel ? `
    <div class="refuel-item">
      <div class="refuel-item-row"><span class="stat-label">Data</span><strong>${escapeHtml(formatDateTime(lastRefuel.dataInicio || lastRefuel.data || lastRefuel.createdAt))}</strong></div>
      <div class="refuel-item-row"><span class="stat-label">Combustível</span><strong>${escapeHtml(lastRefuel.tipo_combustivel)}</strong></div>
      <div class="refuel-item-row"><span class="stat-label">Quantidade</span><strong>${lastRefuel.quantidade} ${escapeHtml(lastRefuel.unidade_energia || 'litros')}</strong></div>
      <div class="refuel-item-row"><span class="stat-label">Custo</span><strong>${escapeHtml(formatCurrency(lastRefuel.custo_total))}</strong></div>
      <div class="refuel-item-row"><span class="stat-label">Quilometragem</span><strong>${lastRefuel.quilometragem_atual} km</strong></div>
      ${lastRefuel.driver ? `<div class="refuel-item-row"><span class="stat-label">Motorista</span><strong>${escapeHtml(formatPersonName(lastRefuel.driver))}</strong></div>` : ''}
    </div>
  ` : '<p class="card-meta">Sem abastecimentos registados.</p>';

  const lastTurnHtml = lastTurn ? `
    <div class="refuel-item">
      <div class="refuel-item-row"><span class="stat-label">ID do turno</span><strong>#${escapeHtml(String(lastTurn._id).slice(-6))}</strong></div>
      <div class="refuel-item-row"><span class="stat-label">Início</span><strong>${escapeHtml(formatDateTime(lastTurn.dataInicio))}</strong></div>
      <div class="refuel-item-row"><span class="stat-label">Fim</span><strong>${escapeHtml(formatDateTime(lastTurn.dataFim))}</strong></div>
      ${lastTurn.driver ? `<div class="refuel-item-row"><span class="stat-label">Motorista</span><strong>${escapeHtml(formatPersonName(lastTurn.driver))}</strong></div>` : ''}
    </div>
  ` : '<p class="card-meta">Sem turnos registados.</p>';

  elements.carDetailContent.innerHTML = `
    <section class="car-detail-section">
      <h3 class="car-detail-section-title">Informações Gerais</h3>
      <dl class="car-detail-dl">
        <div><dt>Matrícula</dt><dd>${escapeHtml(taxi.matricula)}</dd></div>
        <div><dt>Marca</dt><dd>${escapeHtml(taxi.marca)}</dd></div>
        <div><dt>Modelo</dt><dd>${escapeHtml(taxi.modelo)}</dd></div>
        <div><dt>Ano de Compra</dt><dd>${escapeHtml(String(taxi.anoCompra))}</dd></div>
        <div><dt>Tipo de Motor</dt><dd>${escapeHtml(taxi.tipo_motor)}</dd></div>
        <div><dt>Nível de Conforto</dt><dd>${escapeHtml(taxi.nivel_conforto)}</dd></div>
        <div><dt>Quilometragem Atual</dt><dd>${escapeHtml(String(currentMileage))} km</dd></div>
        <div><dt>Km percorridos</dt><dd>${stats.totalKm} km</dd></div>
      </dl>
    </section>

    <section class="car-detail-section">
      <h3 class="car-detail-section-title">Estatísticas</h3>
      <div class="car-stats-grid">
        <div class="car-stat-item"><span class="stat-label">Viagens concluídas</span><strong>${stats.completedRides}</strong></div>
        <div class="car-stat-item"><span class="stat-label">Total de turnos</span><strong>${stats.totalTurns}</strong></div>
        <div class="car-stat-item"><span class="stat-label">Total gasto (combustível)</span><strong>${escapeHtml(formatCurrency(stats.totalSpent))}</strong></div>
        <div class="car-stat-item"><span class="stat-label">Total de abastecimentos</span><strong>${stats.totalRefuels}</strong></div>
      </div>
    </section>

    <section class="car-detail-section">
      <dl class="car-detail-dl">
        <div><dt>Último motorista</dt><dd>${lastDriver ? escapeHtml(formatPersonName(lastDriver)) : '—'}</dd></div>
      </dl>
    </section>

    <section class="car-detail-section">
      <div class="card-heading">
        <h3 class="car-detail-section-title">Última Viagem</h3>
        <button type="button" class="secondary-button" onclick="window.openCarRides()">
          Ver todas (${stats.totalRides})
        </button>
      </div>
      ${lastRide ? `
        <div class="refuel-item">
          <div class="refuel-item-row"><span class="stat-label">Origem</span><strong>${escapeHtml(formatRideLocation(lastRide.origin))}</strong></div>
          <div class="refuel-item-row"><span class="stat-label">Destino</span><strong>${escapeHtml(formatRideLocation(lastRide.destination))}</strong></div>
          <div class="refuel-item-row"><span class="stat-label">Estado</span><strong>${escapeHtml(formatRideStatus(lastRide.status))}</strong></div>
          ${lastRide.km ? `<div class="refuel-item-row"><span class="stat-label">Distância</span><strong>${lastRide.km} km</strong></div>` : ''}
          ${lastRide.driver || lastRide.acceptedBy ? `<div class="refuel-item-row"><span class="stat-label">Motorista</span><strong>${escapeHtml(formatPersonName(lastRide.driver || lastRide.acceptedBy))}</strong></div>` : ''}
        </div>
      ` : '<p class="card-meta">Sem viagens registadas.</p>'}
    </section>

    <section class="car-detail-section">
      <div class="card-heading">
        <h3 class="car-detail-section-title">Último Turno</h3>
        <button type="button" class="secondary-button" onclick="window.openCarTurns()">
          Ver todos (${stats.totalTurns})
        </button>
      </div>
      ${lastTurnHtml}
    </section>

    <section class="car-detail-section">
      <div class="card-heading">
        <h3 class="car-detail-section-title">Último Abastecimento</h3>
        <button type="button" class="secondary-button" onclick="window.openCarRefuels()">
          Ver todos (${stats.totalRefuels})
        </button>
      </div>
      ${lastRefuelHtml}
    </section>
  `;

  if (elements.carDetailModal) elements.carDetailModal.hidden = false;
}

async function reloadCarDetailAndStay(reopenFn) {
  if (!window._currentCarDetail) return;
  const taxiId = normalizeId(window._currentCarDetail.taxi._id);
  try {
    const detail = await apiFetch(`/api/taxis/${taxiId}/detail`);
    window._currentCarDetail = detail;
    reopenFn();
  } catch (error) {
    alert(`Erro ao recarregar dados: ${normalizeErrorMessage(error)}`);
  }
}

async function deleteCarRefuel(refuelId) {
  if (!confirm('Tens a certeza que queres remover este abastecimento?')) return;
  try {
    await apiFetch(`/api/refuels/${refuelId}`, { method: 'DELETE' });
    await reloadCarDetailAndStay(openCarRefuels);
  } catch (error) {
    alert(`Erro ao remover abastecimento: ${normalizeErrorMessage(error)}`);
  }
}
window.deleteCarRefuel = deleteCarRefuel;

async function deleteCarTurn(turnId) {
  if (!confirm('Tens a certeza que queres remover este turno?')) return;
  try {
    await apiFetch(`/api/turns/${turnId}`, { method: 'DELETE' });
    await reloadCarDetailAndStay(openCarTurns);
  } catch (error) {
    alert(`Erro ao remover turno: ${normalizeErrorMessage(error)}`);
  }
}
window.deleteCarTurn = deleteCarTurn;

async function deleteCarRide(rideId) {
  if (!confirm('Tens a certeza que queres remover esta viagem? As faturas associadas também serão removidas.')) return;
  try {
    await apiFetch(`/api/rides/${rideId}`, { method: 'DELETE' });
    await reloadCarDetailAndStay(openCarRides);
  } catch (error) {
    alert(`Erro ao remover viagem: ${normalizeErrorMessage(error)}`);
  }
}
window.deleteCarRide = deleteCarRide;

function openCarRefuels() {
  if (!window._currentCarDetail || !elements.carRefuelsModal) return;
  const { taxi, refuels } = window._currentCarDetail;

  if (elements.carRefuelsTitle) {
    elements.carRefuelsTitle.textContent = `Abastecimentos — ${taxi.matricula}`;
  }

  elements.carRefuelsContent.innerHTML = refuels.length ? refuels.map((refuel) => `
    <article class="refuel-list-item">
      <div class="refuel-item-header">
        <span class="refuel-item-date">${escapeHtml(formatDateTime(refuel.dataInicio || refuel.data || refuel.createdAt))}</span>
        <span class="status-pill status-completed">${escapeHtml(refuel.tipo_combustivel)}</span>
      </div>
      <div class="refuel-item-body">
        <div class="refuel-item-row"><span class="stat-label">Quantidade</span><strong>${refuel.quantidade} ${escapeHtml(refuel.unidade_energia || 'litros')}</strong></div>
        <div class="refuel-item-row"><span class="stat-label">Custo total</span><strong>${escapeHtml(formatCurrency(refuel.custo_total))}</strong></div>
        ${refuel.preco_unitario ? `<div class="refuel-item-row"><span class="stat-label">Preço unitário</span><strong>${escapeHtml(formatCurrency(refuel.preco_unitario))}/${escapeHtml(refuel.unidade_energia || 'litro')}</strong></div>` : ''}
        <div class="refuel-item-row"><span class="stat-label">Quilometragem</span><strong>${refuel.quilometragem_atual} km</strong></div>
        ${refuel.driver ? `<div class="refuel-item-row"><span class="stat-label">Motorista</span><strong>${escapeHtml(formatPersonName(refuel.driver))}</strong></div>` : ''}
      </div>
      <div class="refuel-item-footer">
        <button type="button" class="secondary-button" onclick="window.downloadRefuelPdfById('${escapeHtml(normalizeId(refuel._id))}')">
          PDF Fatura
        </button>
        <button type="button" class="danger-button" onclick="window.deleteCarRefuel('${escapeHtml(normalizeId(refuel._id))}')">
          Remover
        </button>
      </div>
    </article>
  `).join('') : '<p class="empty-state">Sem abastecimentos registados.</p>';

  if (elements.carDetailModal) elements.carDetailModal.hidden = true;
  elements.carRefuelsModal.hidden = false;
}
window.openCarRefuels = openCarRefuels;

function openCarTurns() {
  if (!window._currentCarDetail || !elements.carTurnsModal) return;
  const { taxi, turns } = window._currentCarDetail;

  if (elements.carTurnsTitle) {
    elements.carTurnsTitle.textContent = `Turnos — ${taxi.matricula}`;
  }

  elements.carTurnsContent.innerHTML = turns.length ? turns.map((turn) => {
    const durationMs = turn.dataInicio && turn.dataFim
      ? new Date(turn.dataFim) - new Date(turn.dataInicio)
      : null;
    const durationHours = durationMs !== null
      ? (durationMs / 3600000).toFixed(1)
      : null;
    return `
    <article class="refuel-list-item">
      <div class="refuel-item-header">
        <span class="refuel-item-date">${escapeHtml(formatDateTime(turn.dataInicio))}</span>
        <span class="card-meta">#${escapeHtml(String(turn._id).slice(-6))}</span>
      </div>
      <div class="refuel-item-body">
        <div class="refuel-item-row"><span class="stat-label">Início</span><strong>${escapeHtml(formatDateTime(turn.dataInicio))}</strong></div>
        <div class="refuel-item-row"><span class="stat-label">Fim</span><strong>${escapeHtml(formatDateTime(turn.dataFim))}</strong></div>
        ${durationHours !== null ? `<div class="refuel-item-row"><span class="stat-label">Duração</span><strong>${durationHours}h</strong></div>` : ''}
        ${turn.driver ? `<div class="refuel-item-row"><span class="stat-label">Motorista</span><strong>${escapeHtml(formatPersonName(turn.driver))}</strong></div>` : ''}
      </div>
      <div class="refuel-item-footer">
        <button type="button" class="danger-button" onclick="window.deleteCarTurn('${escapeHtml(normalizeId(turn._id))}')">
          Remover
        </button>
      </div>
    </article>`;
  }).join('') : '<p class="empty-state">Sem turnos registados.</p>';

  if (elements.carDetailModal) elements.carDetailModal.hidden = true;
  elements.carTurnsModal.hidden = false;
}
window.openCarTurns = openCarTurns;

function downloadRefuelPdf(refuel) {
  if (!window.jspdf) return;
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const lh = 7;
  let y = 20;

  doc.setFontSize(18);
  doc.setFont('Helvetica', 'bold');
  doc.text('PTIR Taxi System', 105, y, { align: 'center' });
  y += 8;
  doc.setFontSize(12);
  doc.setFont('Helvetica', 'normal');
  doc.text('Fatura de Abastecimento', 105, y, { align: 'center' });
  y += 10;
  doc.line(15, y, 195, y);
  y += 8;

  doc.setFontSize(11);
  doc.setFont('Helvetica', 'bold');
  doc.text('Dados do Abastecimento', 15, y);
  y += lh;
  doc.setFont('Helvetica', 'normal');
  doc.text(`Data: ${pdfText(formatDateTime(refuel.dataInicio || refuel.data || refuel.createdAt))}`, 15, y); y += lh;
  doc.text(`Combustivel: ${pdfText(refuel.tipo_combustivel)}`, 15, y); y += lh;
  doc.text(`Quantidade: ${refuel.quantidade} ${pdfText(refuel.unidade_energia || 'litros')}`, 15, y); y += lh;
  doc.text(`Custo Total: ${pdfText(formatCurrency(refuel.custo_total))}`, 15, y); y += lh;
  if (refuel.preco_unitario) {
    doc.text(`Preco Unitario: ${pdfText(formatCurrency(refuel.preco_unitario))}/${pdfText(refuel.unidade_energia || 'litro')}`, 15, y); y += lh;
  }
  doc.text(`Quilometragem: ${refuel.quilometragem_atual} km`, 15, y); y += lh * 1.5;

  const taxiObj = refuel.taxi && typeof refuel.taxi === 'object' ? refuel.taxi : null;
  if (taxiObj) {
    doc.setFont('Helvetica', 'bold');
    doc.text('Dados do Taxi', 15, y); y += lh;
    doc.setFont('Helvetica', 'normal');
    const taxiLabel = [taxiObj.matricula, taxiObj.marca, taxiObj.modelo].filter(Boolean).join(' | ');
    if (taxiLabel) { doc.text(pdfText(taxiLabel), 15, y); y += lh; }
    y += lh * 0.5;
  }

  const driverObj = refuel.driver && typeof refuel.driver === 'object' ? refuel.driver : null;
  if (driverObj) {
    doc.setFont('Helvetica', 'bold');
    doc.text('Motorista', 15, y); y += lh;
    doc.setFont('Helvetica', 'normal');
    if (driverObj.nome) { doc.text(`Nome: ${pdfText(driverObj.nome)}`, 15, y); y += lh; }
    if (driverObj.nif) { doc.text(`NIF: ${pdfText(driverObj.nif)}`, 15, y); y += lh; }
    y += lh * 0.5;
  }

  doc.line(15, y, 195, y); y += 8;
  doc.setFontSize(13);
  doc.setFont('Helvetica', 'bold');
  doc.text(`Total: ${pdfText(formatCurrency(refuel.custo_total))}`, 195, y, { align: 'right' });

  const refuelId = refuel._id ? String(refuel._id).slice(-6) : 'abastecimento';
  doc.save(`abastecimento-${refuelId}.pdf`);
}
window.downloadRefuelPdf = downloadRefuelPdf;

function downloadRefuelPdfById(refuelId) {
  if (!window._currentCarDetail) return;
  const { taxi, refuels } = window._currentCarDetail;
  const refuel = refuels.find((r) => normalizeId(r._id) === normalizeId(refuelId));
  if (!refuel) return;
  downloadRefuelPdf({ ...refuel, taxi: (refuel.taxi && typeof refuel.taxi === 'object') ? refuel.taxi : taxi });
}
window.downloadRefuelPdfById = downloadRefuelPdfById;

function closeCarDetailModal() {
  if (elements.carDetailModal) elements.carDetailModal.hidden = true;
  window._currentCarDetail = null;
}

function closeCarRefuelsModal() {
  if (elements.carRefuelsModal) elements.carRefuelsModal.hidden = true;
  if (elements.carDetailModal && window._currentCarDetail) elements.carDetailModal.hidden = false;
}

function closeCarTurnsModal() {
  if (elements.carTurnsModal) elements.carTurnsModal.hidden = true;
  if (elements.carDetailModal && window._currentCarDetail) elements.carDetailModal.hidden = false;
}

function openCarRides() {
  if (!window._currentCarDetail || !elements.carRidesModal) return;
  const { taxi, rides } = window._currentCarDetail;

  if (elements.carRidesTitle) {
    elements.carRidesTitle.textContent = `Viagens — ${taxi.matricula}`;
  }

  elements.carRidesContent.innerHTML = rides.length ? rides.map((ride) => `
    <article class="refuel-list-item">
      <div class="refuel-item-header">
        <span class="refuel-item-date">${escapeHtml(formatRideLocation(ride.origin))} → ${escapeHtml(formatRideLocation(ride.destination))}</span>
        <span class="status-pill status-${escapeHtml(ride.status)}">${escapeHtml(formatRideStatus(ride.status))}</span>
      </div>
      <div class="refuel-item-body">
        ${ride.km ? `<div class="refuel-item-row"><span class="stat-label">Distância</span><strong>${ride.km} km</strong></div>` : ''}
        ${ride.driver || ride.acceptedBy ? `<div class="refuel-item-row"><span class="stat-label">Motorista</span><strong>${escapeHtml(formatPersonName(ride.driver || ride.acceptedBy))}</strong></div>` : ''}
        ${ride.passenger ? `<div class="refuel-item-row"><span class="stat-label">Passageiro</span><strong>${escapeHtml(formatPersonName(ride.passenger))}</strong></div>` : ''}
        ${ride.createdAt ? `<div class="refuel-item-row"><span class="stat-label">Data</span><strong>${escapeHtml(formatDateTime(ride.createdAt))}</strong></div>` : ''}
      </div>
      <div class="refuel-item-footer">
        <button type="button" class="danger-button" onclick="window.deleteCarRide('${escapeHtml(normalizeId(ride._id))}')">
          Remover
        </button>
      </div>
    </article>
  `).join('') : '<p class="empty-state">Sem viagens registadas.</p>';

  if (elements.carDetailModal) elements.carDetailModal.hidden = true;
  elements.carRidesModal.hidden = false;
}
window.openCarRides = openCarRides;

function closeCarRidesModal() {
  if (elements.carRidesModal) elements.carRidesModal.hidden = true;
  if (elements.carDetailModal && window._currentCarDetail) elements.carDetailModal.hidden = false;
}

async function handleDeleteCar() {
  if (!window._currentCarDetail) return;
  const { taxi } = window._currentCarDetail;
  const label = `${taxi.matricula} — ${taxi.marca} ${taxi.modelo}`;

  if (!confirm(`Tens a certeza que queres remover o carro ${label}? Esta ação não pode ser desfeita.`)) return;

  try {
    await apiFetch(`/api/taxis/${normalizeId(taxi._id)}`, { method: 'DELETE' });
    closeCarDetailModal();
    await loadGestorCars();
  } catch (error) {
    alert(`Erro ao remover carro: ${normalizeErrorMessage(error)}`);
  }
}

async function handleCreateCar(event) {
  event.preventDefault();
  clearFieldErrors(elements.createCarForm);
  if (elements.gestorCarError) setMessage(elements.gestorCarError, '');
  if (elements.createCarButton) elements.createCarButton.disabled = true;

  const formData = new FormData(elements.createCarForm);
  const matricula = String(formData.get('matricula') || '').trim();
  const marca = String(formData.get('marca') || '').trim();
  const modelo = String(formData.get('modelo') || '').trim();
  const anoCompra = Number(formData.get('anoCompra'));
  const tipo_motor = String(formData.get('tipo_motor') || '').trim();
  const nivel_conforto = String(formData.get('nivel_conforto') || 'básico').trim();
  const quilometragem_atual = Number(formData.get('quilometragem_atual') || 0);

  let hasError = false;
  if (!matricula) { setFieldError('car-matricula', 'Matrícula é obrigatória'); hasError = true; }
  if (!marca) { setFieldError('car-marca', 'Marca é obrigatória'); hasError = true; }
  if (!modelo) { setFieldError('car-modelo', 'Modelo é obrigatório'); hasError = true; }
  if (!anoCompra || anoCompra < 1900 || anoCompra > new Date().getFullYear()) {
    setFieldError('car-ano', 'Ano de compra inválido'); hasError = true;
  }
  if (!tipo_motor) { setFieldError('car-motor', 'Tipo de motor é obrigatório'); hasError = true; }

  if (hasError) {
    if (elements.createCarButton) elements.createCarButton.disabled = false;
    return;
  }

  try {
    await apiFetch('/api/taxis', {
      method: 'POST',
      body: JSON.stringify({ matricula, marca, modelo, anoCompra, tipo_motor, nivel_conforto, quilometragem_atual })
    });
    elements.createCarForm.reset();
    clearFieldErrors(elements.createCarForm);
    await loadGestorCars();
    setMessage(elements.dashboardMessage, 'Carro criado com sucesso!');
  } catch (error) {
    if (elements.gestorCarError) setMessage(elements.gestorCarError, normalizeErrorMessage(error));
  } finally {
    if (elements.createCarButton) elements.createCarButton.disabled = false;
  }
}

elements.loginForm.addEventListener('submit', handleLogin);
if (elements.signupForm) {
  elements.signupForm.addEventListener('submit', handleSignup);
  ['nome', 'nif', 'email', 'password', 'driver_birth', 'driver_zip'].forEach(fieldName => {
    const input = elements.signupForm.querySelector(`[name="${fieldName}"]`);
    if (!input) return;
    input.addEventListener('blur', () => {
      const roles = Array.from(elements.signupForm.querySelectorAll('[name="roles"]:checked')).map(el => el.value);
      setFieldError(input, validateSignupField(fieldName, input.value, roles));
    });
    input.addEventListener('input', () => {
      if (!input.classList.contains('field-invalid')) return;
      const roles = Array.from(elements.signupForm.querySelectorAll('[name="roles"]:checked')).map(el => el.value);
      setFieldError(input, validateSignupField(fieldName, input.value, roles));
    });
  });
}
if (elements.signupRoleDriver) {
  elements.signupRoleDriver.addEventListener('change', (e) => {
    if (elements.signupDriverFields) {
      elements.signupDriverFields.hidden = !e.target.checked;
      const inputs = elements.signupDriverFields.querySelectorAll('input');
      inputs.forEach(input => {
        input.required = e.target.checked;
      });
    }
  });
}
if (elements.consoleLink) {
  elements.consoleLink.addEventListener('click', handleConsoleNavigation);
}
elements.adminConsoleLink.addEventListener('click', handleConsoleNavigation);
elements.logoutButton.addEventListener('click', handleLogout);
elements.siteSectionNav?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-section]');
  if (!button) return;
  setDashboardSection(button.dataset.section);
});
elements.refreshDashboardButton.addEventListener('click', refreshDashboard);
elements.rideRequestForm.addEventListener('submit', handleRideRequest);
elements.clearNotificationsButton.addEventListener('click', clearCurrentUserNotifications);
elements.switchToGestorButton?.addEventListener('click', () => switchToPanel('gestor'));
elements.switchToPassengerButton?.addEventListener('click', () => switchToPanel('passenger'));
elements.switchToDriverButton?.addEventListener('click', () => switchToPanel('driver'));
elements.refreshGestorButton?.addEventListener('click', loadGestorData);
elements.createTurnForm?.addEventListener('submit', handleCreateGestorTurn);
elements.refreshDriverTurnsButton?.addEventListener('click', loadDriverTurns);
elements.refreshPendingRidesButton?.addEventListener('click', refreshDashboard);
elements.driverRefuelForm?.addEventListener('submit', handleCreateRefuel);
elements.turnDate?.addEventListener('change', updateGestorTurnEnd);
elements.turnTime?.addEventListener('change', updateGestorTurnEnd);
elements.turnDuration?.addEventListener('input', updateGestorTurnEnd);
elements.invoiceSimplificadaBtn?.addEventListener('click', () => handleInvoiceChoice('Simplificada'));
elements.invoiceCompletaBtn?.addEventListener('click', () => handleInvoiceChoice('Completa'));
elements.pickOriginButton?.addEventListener('click', () => setActiveMapPoint('origin'));
elements.pickDestinationButton?.addEventListener('click', () => setActiveMapPoint('destination'));
elements.useCurrentLocationButton?.addEventListener('click', handleUseCurrentLocation);
[elements.originLat, elements.originLng, elements.destLat, elements.destLng]
  .filter(Boolean)
  .forEach((input) => input.addEventListener('change', handleCoordinateInputChange));
window.addEventListener('storage', handleNotificationsChanged);
window.addEventListener(notificationsChangedEvent, handleNotificationsChanged);
window.addEventListener('popstate', () => handleRouteChange({ refresh: true }));
window.handleRideAction = handleRideAction;
window.openRideFromNotification = openRideFromNotification;
window.handleDeleteGestorTurn = handleDeleteGestorTurn;

elements.siteUserCard?.addEventListener('click', () => {
  if (state.user) openProfileDrawer();
});
elements.siteUserCard?.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && state.user) { e.preventDefault(); openProfileDrawer(); }
});
elements.profileDrawerClose?.addEventListener('click', closeProfileDrawer);
elements.profileOverlay?.addEventListener('click', closeProfileDrawer);
elements.profileLogoutBtn?.addEventListener('click', () => { closeProfileDrawer(); handleLogout(); });
elements.editProfileBtn?.addEventListener('click', openEditProfile);
elements.editProfileForm?.addEventListener('submit', handleEditProfileSubmit);
elements.editProfileCancel?.addEventListener('click', closeEditProfilePanel);

// ── Carros (gestor) ──────────────────────────────────────────────────
elements.createCarForm?.addEventListener('submit', handleCreateCar);
elements.refreshCarsButton?.addEventListener('click', loadGestorCars);
elements.carSearchInput?.addEventListener('input', () => {
  setAppState({ gestorCarSearch: elements.carSearchInput.value }, 'ui:car-search');
  renderGestorCarList();
});
elements.gestorCarsSection?.addEventListener('click', (event) => {
  const btn = event.target.closest('.filter-btn');
  if (!btn) return;
  elements.gestorCarsSection.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  setAppState({ gestorCarFilter: btn.dataset.filter }, 'ui:car-filter');
  renderGestorCarList();
});

// Car detail modal
elements.carDetailClose?.addEventListener('click', closeCarDetailModal);
elements.carDetailBack?.addEventListener('click', closeCarDetailModal);
elements.carDetailModal?.addEventListener('click', (e) => {
  if (e.target === elements.carDetailModal) closeCarDetailModal();
});

// Car refuels modal
elements.carRefuelsClose?.addEventListener('click', closeCarRefuelsModal);
elements.carRefuelsBack?.addEventListener('click', closeCarRefuelsModal);
elements.carRefuelsModal?.addEventListener('click', (e) => {
  if (e.target === elements.carRefuelsModal) closeCarRefuelsModal();
});

// Car turns modal
elements.carTurnsClose?.addEventListener('click', closeCarTurnsModal);
elements.carTurnsBack?.addEventListener('click', closeCarTurnsModal);
elements.carTurnsModal?.addEventListener('click', (e) => {
  if (e.target === elements.carTurnsModal) closeCarTurnsModal();
});

// Car rides modal
elements.carRidesClose?.addEventListener('click', closeCarRidesModal);
elements.carRidesBack?.addEventListener('click', closeCarRidesModal);
elements.carRidesModal?.addEventListener('click', (e) => {
  if (e.target === elements.carRidesModal) closeCarRidesModal();
});

// Delete car
elements.carDetailDelete?.addEventListener('click', handleDeleteCar);

// ── Abastecimento (motorista) — blur validation ──────────────────────
if (elements.driverRefuelForm) {
  const refuelValidators = {
    tipo_combustivel: (v) => (v ? null : 'Seleciona um tipo de combustível'),
    quantidade: (v) => { const n = Number(v); return (Number.isFinite(n) && n > 0) ? null : 'Indica uma quantidade válida (> 0)'; },
    custo_total: (v) => { const n = Number(v); return (Number.isFinite(n) && n > 0) ? null : 'Indica um custo válido (> 0)'; },
    quilometragem_atual: (v) => { const n = Number(v); return (Number.isFinite(n) && n >= 0) ? null : 'Indica a quilometragem atual (>= 0)'; }
  };
  Object.entries(refuelValidators).forEach(([fieldName, validator]) => {
    const input = elements.driverRefuelForm.querySelector(`[name="${fieldName}"]`);
    if (!input) return;
    input.addEventListener('blur', () => setFieldError(input, validator(input.value)));
    input.addEventListener('input', () => {
      if (input.classList.contains('field-invalid')) setFieldError(input, validator(input.value));
    });
  });
}

if (elements.editProfileForm) {
  const epValidators = {
    nome:                  (v) => v.trim() ? null : 'Nome e obrigatorio',
    email:                 (v) => { const t = v.trim(); if (!t) return 'Email e obrigatorio'; if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t)) return 'Email invalido (ex: nome@dominio.com)'; return null; },
    password:              (v) => { if (!v) return null; if (!/^(?=.*[A-Za-z])(?=.*\d).{6,}$/.test(v)) return 'Minimo 6 caracteres com letras e numeros (ex: abc123)'; return null; },
    numeroCartaConducao:   (v) => null,
    rua:                   (v) => null,
    lote:                  (v) => null,
    cidade:                (v) => null,
    codigoPostal:          (v) => { if (!v.trim()) return null; if (!/^\d{4}-\d{3}$/.test(v.trim())) return 'Codigo postal invalido (ex: 1000-001)'; return null; }
  };
  Object.keys(epValidators).forEach(fieldName => {
    const input = elements.editProfileForm.querySelector(`[name="${fieldName}"]`);
    if (!input) return;
    input.addEventListener('blur', () => {
      setFieldError(input, epValidators[fieldName](input.value));
    });
    input.addEventListener('input', () => {
      if (!input.classList.contains('field-invalid')) return;
      setFieldError(input, epValidators[fieldName](input.value));
    });
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && elements.profileDrawer && !elements.profileDrawer.hidden) closeProfileDrawer();
});

if (isFileProtocol()) {
  renderApp();
  setMessage(
    elements.loginError,
    'Abre a aplicacao via servidor HTTP, por exemplo em http://localhost ou http://localhost:5000, e nao diretamente pelo ficheiro index.html.'
  );
} else if (restoreSession()) {
  handleRouteChange({ refresh: true });
  startPolling();
} else {
  handleRouteChange({ refresh: false });
}
