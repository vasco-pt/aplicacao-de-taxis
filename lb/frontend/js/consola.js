// admin.js
const API_BASE_URL = '/api';
const SESSION_STORAGE_KEY = 'ptir-taxi-session';
const NOTIFICATIONS_STORAGE_KEY = 'ptir-taxi-notifications';
const INDEX_ROUTE = '/';
const AUTH_ME_ENDPOINT = `${API_BASE_URL}/auth/me`;
const SESSION_EXPIRED_MESSAGE = 'Sessao expirada. Faz login novamente.';
const GENERIC_ERROR_MESSAGE = 'Erro ao processar pedido';
const TOAST_LABELS = { success: 'Sucesso', error: 'Erro', warning: 'Aviso', info: 'Informação' };
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TAXI_BRAND_MODELS = {
    Tesla: ['Model 3', 'Model Y'],
    Toyota: ['Corolla', 'Prius', 'Camry', 'RAV4'],
    Mercedes: ['EClass', 'CClass', 'Vito'],
    Nissan: ['Leaf', 'Qashqai'],
    Peugeot: ['208', '308', '508', 'e-208'],
    Renault: ['Megane', 'Clio', 'Zoe'],
    Skoda: ['Octavia', 'Superb'],
    Hyundai: ['Ioniq 5', 'Kona'],
    Kia: ['Niro', 'Ceed']
};
const ELECTRIC_ONLY_TAXI_MODELS = new Set([
    'tesla|model 3',
    'tesla|model y',
    'nissan|leaf',
    'renault|zoe'
]);
const MAX_TURN_DURATION_MS = 8 * 60 * 60 * 1000;
const POSTAL_CODE_LOOKUP_COUNTRY = 'Portugal';
const postalCodeLookupCache = new Map();
let postalCodeLookupSequence = 0;

// Global data stores
let driversData = [];
let passengersData = [];
let taxisData = [];
let ridesData = [];
let turnsData = [];
let refuelsData = [];
let invoicesData = [];
let managersData = [];

function getCurrentYear() {
    return new Date().getFullYear();
}

function getMinimumDriverBirthYear() {
    return getCurrentYear() - 18;
}

function isValidEmail(email) {
    return EMAIL_REGEX.test(String(email || '').trim());
}

function isValidNif(nif) {
    const value = String(nif || '').trim();
    return /^\d{9}$/.test(value) && Number(value) > 0;
}

function normalizeDriverLicense(value) {
    return String(value || '').trim().toUpperCase();
}

function isValidDriverLicense(value) {
    const license = normalizeDriverLicense(value);
    return license.length > 0;
}

function isValidAdultBirthYear(value) {
    const year = Number(value);
    return Number.isInteger(year) && year >= 1900 && year <= getMinimumDriverBirthYear();
}

const HTML_ESCAPE_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
};

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char]);
}

function escapeAttr(value) {
    return escapeHtml(value);
}

function escapeInlineJsString(value) {
    return escapeAttr(
        String(value ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'")
            .replace(/\r/g, '\\r')
            .replace(/\n/g, '\\n')
            .replace(/\u2028/g, '\\u2028')
            .replace(/\u2029/g, '\\u2029')
    );
}

function safeText(value, fallback = '-') {
    const display = value === undefined || value === null || value === '' ? fallback : value;
    return escapeHtml(display);
}

function safeStatusClass(value, fallback = 'pending') {
    return String(value || fallback).replace(/[^a-z0-9_-]/gi, '') || fallback;
}

function safeNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

function formatCurrencyAmount(value) {
    return safeNumber(value).toFixed(2);
}

function getTaxiBrands() {
    return Object.keys(TAXI_BRAND_MODELS);
}

function getTaxiModelsByBrand(brand) {
    return TAXI_BRAND_MODELS[brand] || [];
}

function renderTaxiBrandOptions(selectedBrand = '') {
    return getTaxiBrands()
        .map(brand => `<option value="${escapeAttr(brand)}" ${brand === selectedBrand ? 'selected' : ''}>${escapeHtml(brand)}</option>`)
        .join('');
}

function renderTaxiModelOptions(brand, selectedModel = '') {
    return getTaxiModelsByBrand(brand)
        .map(model => `<option value="${escapeAttr(model)}" ${model === selectedModel ? 'selected' : ''}>${escapeHtml(model)}</option>`)
        .join('');
}

function isValidTaxiBrandModel(brand, model) {
    return getTaxiModelsByBrand(brand).includes(model);
}

function getTaxiModelKey(brand, model) {
    return `${String(brand || '').trim().toLowerCase()}|${String(model || '').trim().toLowerCase()}`;
}

function isElectricOnlyTaxiModel(brand, model) {
    return ELECTRIC_ONLY_TAXI_MODELS.has(getTaxiModelKey(brand, model));
}

function isTaxiEngineCompatible(brand, model, engineType) {
    return !isElectricOnlyTaxiModel(brand, model) || String(engineType || '').toLowerCase() === 'elétrico';
}

function isValidPortuguesePlate(value) {
    const compact = String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z0-9]{6}$/.test(compact)) return false;
    return [
        /^[A-Z]{2}\d{4}$/,
        /^\d{4}[A-Z]{2}$/,
        /^\d{2}[A-Z]{2}\d{2}$/,
        /^[A-Z]{2}\d{2}[A-Z]{2}$/
    ].some(pattern => pattern.test(compact));
}

function normalizePortuguesePlate(value) {
    const compact = String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    return compact.length === 6
        ? `${compact.slice(0, 2)}-${compact.slice(2, 4)}-${compact.slice(4, 6)}`
        : String(value || '').trim().toUpperCase();
}

function updateTaxiEngineSelectForModel(brandSelectId, modelSelectId, engineSelectId) {
    const brandSelect = document.getElementById(brandSelectId);
    const modelSelect = document.getElementById(modelSelectId);
    const engineSelect = document.getElementById(engineSelectId);
    if (!brandSelect || !modelSelect || !engineSelect) return;

    const mustBeElectric = isElectricOnlyTaxiModel(brandSelect.value, modelSelect.value);
    engineSelect.disabled = mustBeElectric;
    if (mustBeElectric) {
        engineSelect.value = 'elétrico';
    }
}

function bindTaxiBrandModelSelects(brandSelectId, modelSelectId, selectedModel = '', engineSelectId = '') {
    const brandSelect = document.getElementById(brandSelectId);
    const modelSelect = document.getElementById(modelSelectId);

    if (!brandSelect || !modelSelect) {
        return;
    }

    const updateModels = (preferredModel = '') => {
        const models = getTaxiModelsByBrand(brandSelect.value);
        const nextModel = models.includes(preferredModel) ? preferredModel : models[0];

        modelSelect.innerHTML = renderTaxiModelOptions(brandSelect.value, nextModel);
        modelSelect.value = nextModel || '';
        if (engineSelectId) {
            updateTaxiEngineSelectForModel(brandSelectId, modelSelectId, engineSelectId);
        }
    };

    brandSelect.addEventListener('change', () => updateModels());
    modelSelect.addEventListener('change', () => {
        if (engineSelectId) {
            updateTaxiEngineSelectForModel(brandSelectId, modelSelectId, engineSelectId);
        }
    });
    updateModels(selectedModel);
}

function parseValidationError(message) {
    const match = message.match(/validation failed:\s*(.+)$/i);
    if (!match) return null;
    return match[1]
        .split(/,(?=\s*\w[\w.]*:)/)
        .map((part) => part.replace(/^[\w.]+:\s*/, '').trim())
        .filter(Boolean)
        .join(' | ');
}

function normalizeErrorMessage(error, fallback = GENERIC_ERROR_MESSAGE) {
    const rawMessage = typeof error === 'string' ? error : (error?.message || fallback);
    const message = String(rawMessage || fallback).trim();
    const lower = message.toLowerCase();

    const parsed = parseValidationError(message);
    if (parsed) return parsed;

    if (lower.includes('anocompra') || lower.includes('ano compra') || lower.includes('ano de compra')) {
        if (lower.includes('maximum') || lower.includes('maximo') || lower.includes('superior')) {
            return `O ano de compra nao pode ser superior a ${getCurrentYear()}.`;
        }
    }

    if (lower.includes('anonascimento') || lower.includes('ano de nascimento') || lower.includes('18 anos')) {
        return `O motorista deve ter pelo menos 18 anos. O ano de nascimento deve ser igual ou anterior a ${getMinimumDriverBirthYear()}.`;
    }

    if (lower.includes('nif') && (lower.includes('9 digitos') || lower.includes('positivo') || lower.includes('invalid'))) {
        return 'O NIF deve ter exatamente 9 digitos e ser positivo';
    }

    if ((lower.includes('carta') || lower.includes('numerocartaconducao')) && (lower.includes('obrigatorio') || lower.includes('required') || lower.includes('invalid'))) {
        return 'A carta de conducao e obrigatoria';
    }

    if (lower.includes('nif') && (lower.includes('exists') || lower.includes('duplicate') || lower.includes('e11000'))) {
        return 'NIF ja existe';
    }

    if ((lower.includes('carta') || lower.includes('numerocartaconducao')) && (lower.includes('exists') || lower.includes('duplicate') || lower.includes('e11000'))) {
        return 'Carta de conducao ja existe';
    }

    if (lower.includes('email') && (lower.includes('exists') || lower.includes('duplicate') || lower.includes('e11000'))) {
        return 'Email ja existe';
    }

    if (lower.includes('email invalido')) {
        return 'Email invalido';
    }

    if ((lower.includes('taxi') || lower.includes('matricula')) && (lower.includes('exists') || lower.includes('duplicate') || lower.includes('e11000'))) {
        return 'Matricula ja existe';
    }

    if (lower.includes('required') || lower.includes('obrigat')) {
        return 'Campo obrigatorio';
    }

    if (lower.includes('invalid credentials') || lower.includes('credenciais invalidas') || lower.includes('driver not found')) {
        return 'Credenciais invalidas';
    }

    if (
        lower.includes('invalid or expired token') ||
        lower.includes('authentication required') ||
        lower.includes('sessao invalida ou expirada') ||
        lower.includes('autenticacao obrigatoria') ||
        lower.includes('token')
    ) {
        return SESSION_EXPIRED_MESSAGE;
    }

    if (lower.includes('failed to fetch') || lower.includes('networkerror')) {
        return 'Erro de ligacao ao servidor';
    }

    if (message.length > 120 || lower.includes('validationerror') || lower.includes('cast to')) {
        return fallback;
    }

    return message;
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

function normalizeApiList(result) {
    return Array.isArray(result) ? result : (result?.data || []);
}

function loadSharedNotifications() {
    const rawNotifications = localStorage.getItem(NOTIFICATIONS_STORAGE_KEY);
    if (!rawNotifications) return [];

    try {
        const notifications = JSON.parse(rawNotifications);
        return Array.isArray(notifications) ? notifications : [];
    } catch (error) {
        localStorage.removeItem(NOTIFICATIONS_STORAGE_KEY);
        return [];
    }
}

function addSharedNotification(notification) {
    const notifications = loadSharedNotifications();
    localStorage.setItem(NOTIFICATIONS_STORAGE_KEY, JSON.stringify([
        {
            id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            createdAt: new Date().toISOString(),
            ...notification
        },
        ...notifications
    ].slice(0, 80)));
}

function formatDriverAddress(address) {
    if (!address || typeof address !== 'object') {
        return '-';
    }

    const parts = [
        address.rua,
        address.lote ? `Lote ${address.lote}` : '',
        address.codigoPostal,
        address.cidade
    ].filter(Boolean);

    const coordinates = Number.isFinite(Number(address.latitude)) && Number.isFinite(Number(address.longitude))
        ? `(${Number(address.latitude)}, ${Number(address.longitude)})`
        : '';

    return [...parts, coordinates].filter(Boolean).join(', ') || '-';
}

function formatLocation(loc) {
    if (!loc || typeof loc !== 'object') return '-';
    const parts = [loc.rua, loc.lote, loc.cidade].filter(Boolean);
    return parts.join(', ') || '-';
}

function addAvailableRideNotification(ride) {
    if (!ride?._id || ride.status && ride.status !== 'pending') return;
    if (getRecordId(ride.driver) || getRecordId(ride.acceptedBy)) return;

    addSharedNotification({
        recipientType: 'driver',
        rideId: ride._id,
        title: 'Novo pedido de viagem',
        message: `Novo pedido de viagem de ${formatLocation(ride.origin)} para ${formatLocation(ride.destination)}.`
    });
}

function readAddressFields(prefix) {
    const postalInput = document.getElementById(`${prefix}MoradaCodigoPostal`);
    const postalCode = formatPortuguesePostalCode(postalInput.value);
    postalInput.value = postalCode;

    return {
        rua: document.getElementById(`${prefix}MoradaRua`).value.trim(),
        lote: document.getElementById(`${prefix}MoradaLote`).value.trim(),
        codigoPostal: postalCode,
        cidade: document.getElementById(`${prefix}MoradaCidade`).value.trim(),
        longitude: Number(document.getElementById(`${prefix}MoradaLongitude`).value),
        latitude: Number(document.getElementById(`${prefix}MoradaLatitude`).value)
    };
}

function isValidPostalCode(value) {
    return /^\d{4}-\d{3}$/.test(String(value || '').trim());
}

function formatPortuguesePostalCode(value) {
    const raw = String(value || '').trim();
    const digits = raw.replace(/\D/g, '');

    if (/^\d{7}$/.test(digits)) {
        return `${digits.slice(0, 4)}-${digits.slice(4)}`;
    }

    return raw;
}

function getPostalCodeLookupUrl(postalCode) {
    const params = new URLSearchParams({
        country: POSTAL_CODE_LOOKUP_COUNTRY,
        postalcode: postalCode,
        format: 'json',
        addressdetails: '1',
        limit: '1'
    });

    return `https://nominatim.openstreetmap.org/search?${params.toString()}`;
}

function getLocalityFromLookupResult(result) {
    const address = result?.address || {};
    return address.city
        || address.town
        || address.village
        || address.municipality
        || address.county
        || address.state_district
        || address.state
        || '';
}

async function lookupPostalCode(postalCode) {
    if (postalCodeLookupCache.has(postalCode)) {
        return postalCodeLookupCache.get(postalCode);
    }

    const response = await fetch(getPostalCodeLookupUrl(postalCode), {
        headers: { Accept: 'application/json' }
    });

    if (!response.ok) {
        throw new Error('Nao foi possivel consultar o codigo postal.');
    }

    const results = await response.json();
    const firstResult = Array.isArray(results) ? results[0] : null;
    const lookup = firstResult
        ? {
            cidade: getLocalityFromLookupResult(firstResult),
            latitude: Number(firstResult.lat),
            longitude: Number(firstResult.lon)
        }
        : null;

    postalCodeLookupCache.set(postalCode, lookup);
    return lookup;
}

function setPostalLookupStatus(prefix, message) {
    const status = document.getElementById(`${prefix}PostalLookupStatus`);
    if (status) {
        status.textContent = message;
    }
}

function bindPostalCodeAutofill(prefix) {
    const postalInput = document.getElementById(`${prefix}MoradaCodigoPostal`);
    const cityInput = document.getElementById(`${prefix}MoradaCidade`);
    const longitudeInput = document.getElementById(`${prefix}MoradaLongitude`);
    const latitudeInput = document.getElementById(`${prefix}MoradaLatitude`);

    if (!postalInput || !cityInput) {
        return;
    }

    async function fillLocalityFromPostalCode() {
        const postalCode = formatPortuguesePostalCode(postalInput.value);
        postalInput.value = postalCode;

        if (!isValidPostalCode(postalCode)) {
            setPostalLookupStatus(prefix, '');
            return;
        }

        const currentLookup = ++postalCodeLookupSequence;
        setPostalLookupStatus(prefix, 'A procurar localidade...');

        try {
            const lookup = await lookupPostalCode(postalCode);

            if (currentLookup !== postalCodeLookupSequence) {
                return;
            }

            if (!lookup?.cidade) {
                setPostalLookupStatus(prefix, 'Nao foi encontrada localidade para este codigo postal.');
                return;
            }

            cityInput.value = lookup.cidade;

            if (Number.isFinite(lookup.longitude) && longitudeInput) {
                longitudeInput.value = lookup.longitude.toFixed(6);
            }

            if (Number.isFinite(lookup.latitude) && latitudeInput) {
                latitudeInput.value = lookup.latitude.toFixed(6);
            }

            setPostalLookupStatus(prefix, `Localidade preenchida: ${lookup.cidade}.`);
        } catch (error) {
            setPostalLookupStatus(prefix, 'Nao foi possivel preencher automaticamente. Podes escrever a localidade manualmente.');
        }
    }

    postalInput.addEventListener('blur', fillLocalityFromPostalCode);
    postalInput.addEventListener('change', fillLocalityFromPostalCode);
}

function isValidLongitude(value) {
    return Number.isFinite(value) && value >= -180 && value <= 180;
}

function isValidLatitude(value) {
    return Number.isFinite(value) && value >= -90 && value <= 90;
}

function getAddressValidationMessage(address) {
    if (!isValidPostalCode(address.codigoPostal)) {
        return 'O codigo postal deve ter o formato 0000-000';
    }

    if (!isValidLongitude(address.longitude)) {
        return 'Longitude deve estar entre -180 e 180';
    }

    if (!isValidLatitude(address.latitude)) {
        return 'Latitude deve estar entre -90 e 90';
    }

    return '';
}

function getRecordId(record) {
    if (!record) return '';
    return typeof record === 'string' ? record : (record._id || '');
}

function formatTurnOption(turn) {
    const driverName = turn.driver?.nome || 'Motorista';
    const taxiLabel = turn.taxi?.matricula || 'Taxi';
    const start = formatDateTime(turn.dataInicio);
    const end = formatDateTime(turn.dataFim);

    return `${driverName} | ${taxiLabel} | ${start} - ${end}`;
}

function renderTaxiOptions(taxis, {
    selectedTaxiId = '',
    placeholder = 'Selecionar (opcional)'
} = {}) {
    const options = [`<option value="">${escapeHtml(placeholder)}</option>`];

    taxis.forEach((taxi) => {
        const id = getRecordId(taxi);
        const label = `${taxi.matricula || '-'} - ${taxi.marca || ''} ${taxi.modelo || ''}`.trim();
        const selected = id === selectedTaxiId ? 'selected' : '';
        options.push(`<option value="${escapeAttr(id)}" ${selected}>${escapeHtml(label)}</option>`);
    });

    return options.join('');
}

function formatDateTime(value) {
    if (!value) return '-';

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '-';

    return date.toLocaleString('pt-PT', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
}

function formatTurnPeriod(turn) {
    if (!turn?.dataInicio || !turn?.dataFim) {
        return 'N/A';
    }

    const start = new Date(turn.dataInicio);
    const end = new Date(turn.dataFim);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        return 'N/A';
    }

    const date = start.toLocaleDateString('pt-PT');
    const startTime = start.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
    const endTime = end.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });

    if (start.toDateString() !== end.toDateString()) {
        return `${formatDateTime(turn.dataInicio)} - ${formatDateTime(turn.dataFim)}`;
    }

    return `${date} ${startTime} - ${endTime}`;
}

async function readFriendlyError(response, fallback) {
    if (!response) {
        return normalizeErrorMessage(SESSION_EXPIRED_MESSAGE, fallback);
    }

    const body = await response.json().catch(() => ({}));
    return normalizeErrorMessage(body.message || body.error || fallback, fallback);
}

function getAuthToken() {
    const rawSession = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!rawSession) return null;
    try {
        const session = JSON.parse(rawSession);
        return session.token || null;
    } catch (e) {
        localStorage.removeItem(SESSION_STORAGE_KEY);
        return null;
    }
}

function getCurrentSessionInfo() {
    try {
        const token = getAuthToken();
        if (!token) return {};
        return JSON.parse(atob(token.split('.')[1]));
    } catch (e) {
        return {};
    }
}

function buildSelfBadge(nif) {
    const info = getCurrentSessionInfo();
    return info.nif && info.nif === nif ? ` <span class="badge-self">eu</span>` : '';
}

function redirectToIndex() {
    window.location.replace(INDEX_ROUTE);
}

function clearSessionAndRedirect() {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    redirectToIndex();
}

function handleLogout() {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    redirectToIndex();
}

const GESTOR_ALLOWED_PANELS = new Set(['dashboard', 'drivers', 'taxis', 'turns', 'managers']);

function applyRoleBasedTabVisibility(role) {
    if (role === 'admin') return;
    document.querySelectorAll('.nav-tab').forEach(tab => {
        const panel = tab.dataset.panel;
        if (!GESTOR_ALLOWED_PANELS.has(panel)) {
            tab.style.display = 'none';
        }
    });
    const addManagerBtn = document.getElementById('addManagerBtn');
    if (addManagerBtn) addManagerBtn.style.display = 'none';
}

async function verifyConsoleAccess() {
    const token = getAuthToken();

    if (!token) {
        clearSessionAndRedirect();
        return false;
    }

    try {
        const response = await fetch(AUTH_ME_ENDPOINT, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            clearSessionAndRedirect();
            return false;
        }

        const data = await response.json().catch(() => ({}));
        const userRole = data?.user?.role;
        if (userRole !== 'admin') {
            clearSessionAndRedirect();
            return false;
        }

        const adminNameEl = document.getElementById('adminName');
        if (adminNameEl && data.user) {
            const roleLabels = { admin: 'Administrador', gestor: 'Gestor', driver: 'Motorista', passenger: 'Passageiro' };
            const roles = Array.isArray(data.user.roles) ? data.user.roles : [userRole];
            const rolesText = roles.map(r => roleLabels[r] || r).join(' + ');
            adminNameEl.innerHTML = `<span class="user-name">${escapeHtml(data.user.nome)}</span><span class="user-nif">NIF ${escapeHtml(String(data.user.nif || ''))}</span><span class="user-role">${escapeHtml(rolesText)}</span>`;
        }

        return true;
    } catch (error) {
        clearSessionAndRedirect();
        return false;
    }
}

async function authenticatedJsonFetch(url, options = {}) {
    const response = await authenticatedFetch(url, options);

    if (!response) {
        return null;
    }

    if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}));
        throw new Error(normalizeErrorMessage(errorBody.message || errorBody.error, 'Pedido falhou'));
    }

    return response.json();
}

async function authenticatedFetch(url, options = {}) {
    const token = getAuthToken();

    if (!token) {
        redirectToIndex();
        return;
    }

    const config = {
        ...options,
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json',
            ...options.headers
        }
    };

    try {
        const response = await fetch(url, config);

        if (response.status === 401 || response.status === 403) {
            localStorage.removeItem(SESSION_STORAGE_KEY);
            redirectToIndex();
            return;
        }

        return response;
    } catch (error) {
        throw new Error(normalizeErrorMessage(error, 'Erro de ligacao ao servidor'));
    }
}


// --- CONEXÃO E DASHBOARD ---

async function getHealth() {
    return authenticatedJsonFetch(`${API_BASE_URL}/health`);
}

async function writeTest(message = 'test') {
    return authenticatedJsonFetch(`${API_BASE_URL}/test-write`, {
        method: 'POST',
        body: JSON.stringify({ message })
    });
}

async function readTest() {
    return authenticatedJsonFetch(`${API_BASE_URL}/test-read`);
}

function setDiagOutput(text) {
    const el = document.getElementById('diagOutput');
    if (el) el.textContent = text;
}

async function runHealthCheck() {
    setDiagOutput('A verificar...');
    try {
        const data = await getHealth();
        setDiagOutput(JSON.stringify(data, null, 2));
        setVmInfo(data.hostname);
    } catch (e) {
        setDiagOutput(`Erro: ${e.message}`);
    }
}

async function runWriteTest() {
    setDiagOutput('A escrever...');
    try {
        const data = await writeTest(`test-${Date.now()}`);
        setDiagOutput(JSON.stringify(data, null, 2));
    } catch (e) {
        setDiagOutput(`Erro: ${e.message}`);
    }
}

async function runReadTest() {
    setDiagOutput('A ler...');
    try {
        const data = await readTest();
        setDiagOutput(JSON.stringify(data, null, 2));
    } catch (e) {
        setDiagOutput(`Erro: ${e.message}`);
    }
}

function setVmInfo(hostname) {
    const el = document.getElementById('vmInfo');
    if (el) el.textContent = hostname ? `Resposta da VM: ${hostname}` : '';
}

async function checkConnection() {
    try {
        const data = await getHealth();
        document.getElementById('statusDot').classList.remove('disconnected');
        document.getElementById('statusText').innerText = 'Conectado';
        setVmInfo(data.hostname);
        loadDashboard();
    } catch (error) {
        document.getElementById('statusDot').classList.add('disconnected');
        document.getElementById('statusText').innerText = 'Servidor offline';
        setVmInfo(null);
    }
}

async function loadDashboard() {
    try {
        const [driversRes, passengersRes, taxisRes, ridesRes] = await Promise.all([
            authenticatedFetch(`${API_BASE_URL}/drivers`),
            authenticatedFetch(`${API_BASE_URL}/passengers`),
            authenticatedFetch(`${API_BASE_URL}/taxis`),
            authenticatedFetch(`${API_BASE_URL}/rides`)
        ]);

        const drivers = await driversRes.json();
        const passengers = await passengersRes.json();
        const taxis = await taxisRes.json();
        const rides = await ridesRes.json();

        driversData = sortByNewest(Array.isArray(drivers) ? drivers : [], ['createdAt', 'dataCriacao']);
        passengersData = sortByNewest(Array.isArray(passengers) ? passengers : [], ['createdAt', 'dataCriacao']);

        document.getElementById('totalDrivers').innerText = driversData.length;
        document.getElementById('totalPassengers').innerText = passengersData.length;
        document.getElementById('totalTaxis').innerText = Array.isArray(taxis) ? taxis.length : 0;
        document.getElementById('totalRides').innerText = Array.isArray(rides) ? rides.length : 0;

        const ridesList = Array.isArray(rides) ? rides : [];
        const totalRevenue = ridesList.reduce((sum, ride) => sum + safeNumber(ride.preco), 0);
        document.getElementById('totalRevenue').innerHTML = `€ ${formatCurrencyAmount(totalRevenue)}`;

        const todayStr = new Date().toDateString();
        const todayCount = ridesList.filter(r => r.horarioInicio && new Date(r.horarioInicio).toDateString() === todayStr).length;
        document.getElementById('todayRides').innerText = todayCount;

        await loadRecentRides();
    } catch (error) {
        showMessage(error, 'error');
    }
}

// Load Recent Rides
async function loadRecentRides() {
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/rides`);
        const rides = await response.json();
        const recentRides = sortByNewest(rides, ['createdAt', 'horarioInicio']).slice(0, 10);

        const tbody = document.getElementById('recentRidesBody');
        if (recentRides.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Nenhuma viagem encontrada</td></tr>';
            return;
        }

        tbody.innerHTML = recentRides.map(ride => `
            <tr>
                <td>${safeText(ride._id?.slice(-6))}</td>
                <td>${escapeHtml(formatLocation(ride.origin))}</td>
                <td>${escapeHtml(formatLocation(ride.destination))}</td>
                <td>€ ${formatCurrencyAmount(ride.preco)}</td>
                <td><span class="status-badge status-${safeStatusClass(ride.status)}">${safeText(ride.status, 'pending')}</span></td>
                <td>${escapeHtml(formatDateTime(ride.horarioInicio))}</td>
            </tr>
        `).join('');
    } catch (error) {
        document.getElementById('recentRidesBody').innerHTML = '<tr><td colspan="6" class="error">Erro ao carregar dados</td></tr>';
    }
}

// Load Drivers
async function loadDrivers() {
    try {
        driversData = sortByNewest(await (await authenticatedFetch(`${API_BASE_URL}/drivers`)).json(), ['createdAt', 'dataCriacao']);
        await fetchAllRoleData('drivers');
        renderDrivers();
    } catch (error) {
        document.getElementById('driversBody').innerHTML = '<tr><td colspan="7" class="error">Erro ao carregar registos</td></tr>';
    }
}

function renderDrivers() {
    const passengerNifSet = new Set(passengersData.map(p => p.nif));
    const searchTerm = document.getElementById('driverSearch')?.value.toLowerCase() || '';
    const filtered = driversData.filter(d => d.nome?.toLowerCase().includes(searchTerm) || d.nif?.includes(searchTerm));
    const tbody = document.getElementById('driversBody');

    if (filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty-state">Nenhum motorista encontrado</td></tr>';
        return;
    }

    tbody.innerHTML = filtered.map(driver => {
        const nomeCell = `${safeText(driver.nome)}${buildMultiRoleBadge(driver.nif)}${buildSelfBadge(driver.nif)}`;
        const driverId = escapeInlineJsString(driver._id);
        return `
        <tr>
            <td>${nomeCell}</td>
            <td>${safeText(driver.nif)}</td>
            <td>${safeText(driver.genero)}</td>
            <td>${safeText(driver.anoNascimento)}</td>
            <td>${escapeHtml(formatDriverAddress(driver.morada))}</td>
            <td>${safeText(driver.numeroCartaConducao)}</td>
            <td>
                <button class="btn-edit" onclick="window.editDriver('${driverId}')">✏️</button>
                <button class="btn-danger" onclick="window.deleteDriver('${driverId}')">🗑️</button>
            </td>
        </tr>`;
    }).join('');
}

function filterDrivers() { renderDrivers(); }

async function loadPassengers() {
    try {
        passengersData = sortByNewest(await (await authenticatedFetch(`${API_BASE_URL}/passengers`)).json(), ['createdAt', 'dataCriacao']);
        await fetchAllRoleData('passengers');
        renderPassengers();
    } catch (error) {
        document.getElementById('passengersBody').innerHTML = '<tr><td colspan="6" class="error">Erro ao carregar registos</td></tr>';
    }
}

function renderPassengers() {
    const driverNifSet = new Set(driversData.map(d => d.nif));
    const searchTerm = document.getElementById('passengerSearch')?.value.toLowerCase() || '';
    const filtered = passengersData.filter(p =>
        p.nome?.toLowerCase().includes(searchTerm) ||
        p.nif?.includes(searchTerm)
    );

    const tbody = document.getElementById('passengersBody');
    if (filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Nenhum passageiro encontrado</td></tr>';
        return;
    }

    tbody.innerHTML = filtered.map(passenger => {
        const nomeCell = `${safeText(passenger.nome)}${buildMultiRoleBadge(passenger.nif)}${buildSelfBadge(passenger.nif)}`;
        const passengerId = escapeInlineJsString(passenger._id);
        return `
        <tr>
            <td>${nomeCell}</td>
            <td>${safeText(passenger.nif)}</td>
            <td>${safeText(passenger.genero)}</td>
            <td>${safeText(passenger.email)}</td>
            <td>${escapeHtml(formatDateTime(passenger.dataCriacao))}</td>
            <td>
                <button class="btn-edit" onclick="window.editPassenger('${passengerId}')">✏️</button>
                <button class="btn-danger" onclick="window.deletePassenger('${passengerId}')">🗑️</button>
            </td>
        </tr>`;
    }).join('');
}

function filterPassengers() { renderPassengers(); }

async function loadTaxis() {
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/taxis`);
        taxisData = await response.json();
        renderTaxis();
    } catch (error) {
        document.getElementById('taxisBody').innerHTML = '<tr><td colspan="8" class="error">Erro ao carregar registos</td></tr>';
    }
}

function renderTaxis() {
    const searchTerm = document.getElementById('taxiSearch')?.value.toLowerCase() || '';
    const filtered = taxisData.filter(t =>
        t.matricula?.toLowerCase().includes(searchTerm) ||
        t.marca?.toLowerCase().includes(searchTerm)
    );

    const tbody = document.getElementById('taxisBody');
    if (filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-state">Nenhum táxi encontrado</td></tr>';
        return;
    }

    tbody.innerHTML = filtered.map(taxi => `
        <tr>
            <td>${safeText(taxi.matricula)}</td>
            <td>${safeText(taxi.marca)}</td>
            <td>${safeText(taxi.modelo)}</td>
            <td>${safeText(taxi.anoCompra)}</td>
            <td>${safeText(taxi.tipo_motor)}</td>
            <td>${safeText(taxi.nivel_conforto)}</td>
            <td>
                <span class="badge-info">${safeNumber(taxi.viagens?.length)} viagens</span><br>
                <span class="badge-info">${safeNumber(taxi.turnos?.length)} turnos</span>
            </td>
            <td>
                <button class="btn-secondary" onclick="window.viewTaxiRefuelHistory('${escapeInlineJsString(taxi._id)}')">Histórico</button>
                <button class="btn-edit" onclick="window.editTaxi('${escapeInlineJsString(taxi._id)}')">✏️</button>
                <button class="btn-danger" onclick="window.deleteTaxi('${escapeInlineJsString(taxi._id)}')">🗑️</button>
            </td>
        </tr>
    `).join('');
}

function filterTaxis() { renderTaxis(); }

function showPanel(panelId) {
    document.querySelectorAll('.nav-tab').forEach(tab => {
        tab.classList.toggle('active', tab.dataset.panel === panelId);
    });
    document.querySelectorAll('.panel').forEach(panel => {
        panel.classList.toggle('active', panel.id === panelId);
    });
}

async function loadRides() {
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/rides`);
        ridesData = sortByNewest(await response.json(), ['createdAt', 'horarioInicio']);
        renderRides();
    } catch (error) {
        document.getElementById('ridesBody').innerHTML = '<tr><td colspan="12" class="error">Erro ao carregar registos</td></tr>';
    }
}

function getStatusColor(status) {
    const colors = { pending: '#ffc107', accepted: '#17a2b8', ongoing: '#fd7e14', completed: '#28a745' };
    return colors[status] || '#6c757d';
}

function renderRides() {
    const ridesList = Array.isArray(ridesData) ? ridesData : [];
    const tbody = document.getElementById('ridesBody');
    if (ridesList.length === 0) {
        tbody.innerHTML = '<tr><td colspan="12" class="empty-state">Nenhuma viagem encontrada</td></tr>';
        return;
    }

    tbody.innerHTML = ridesList.map(ride => `
        <tr>
            <td>${safeText(ride._id?.slice(-6))}</td>
            <td>${safeNumber(Array.isArray(ride.passenger) ? ride.passenger.length : (ride.passenger ? 1 : 0))}</td>
            <td>${safeText(ride.driver?.nome)}</td>
            <td>${safeText(ride.taxi?.matricula)}</td>
            <td>${escapeHtml(formatTurnPeriod(ride.turn))}</td>
            <td>${escapeHtml(formatLocation(ride.origin))}</td>
            <td>${escapeHtml(formatLocation(ride.destination))}</td>
            <td>€ ${formatCurrencyAmount(ride.preco)}</td>
            <td>${safeNumber(ride.km)} km</td>
            <td><span class="status-badge status-${safeStatusClass(ride.status)}">${safeText(ride.status, 'pending')}</span></td>
            <td>${escapeHtml(formatDateTime(ride.horarioInicio))}</td>
            <td>
                <button class="btn-danger" onclick="window.deleteRide('${escapeInlineJsString(ride._id)}')">🗑️</button>
            </td>
        </tr>
    `).join('');
}

async function loadTurns() {
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/turns`);
        const result = await response.json();
        // Garante que extraímos o array corretamente, independentemente da estrutura da resposta
        turnsData = sortByNewest(Array.isArray(result) ? result : (result.data || []), ['createdAt', 'dataInicio']);
        renderTurns(turnsData);
    } catch (error) {
        document.getElementById('turnsBody').innerHTML = '<tr><td colspan="6" class="error">Erro ao carregar registos</td></tr>';
    }
}

function renderTurns(turns) {
    const tbody = document.getElementById('turnsBody');
    if (turns.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Nenhum turno encontrado</td></tr>';
        return;
    }

    tbody.innerHTML = turns.map(turn => {
        const rides = Array.isArray(turn.rides) ? turn.rides : [];
        const ridesCount = rides.length;
        const turnId = escapeInlineJsString(turn._id);
        const ridesCell = ridesCount > 0
            ? `<button class="btn-info" onclick="window.showTurnRidesModal('${turnId}')">${ridesCount} viagem${ridesCount !== 1 ? 's' : ''}</button>`
            : `<span class="text-muted">0 viagens</span>`;
        return `
        <tr>
            <td>${safeText(turn.driver?.nome || turn.driver)}</td>
            <td>${safeText(turn.taxi?.matricula || turn.taxi)}</td>
            <td>${escapeHtml(formatDateTime(turn.dataInicio))}</td>
            <td>${escapeHtml(formatDateTime(turn.dataFim))}</td>
            <td>${ridesCell}</td>
            <td>
                <button class="btn-danger" onclick="window.deleteTurn('${turnId}')">🗑️</button>
            </td>
        </tr>`;
    }).join('');
}

function showTurnRidesModal(turnId) {
    const turn = turnsData.find(t => t._id === turnId);
    if (!turn) return;

    const rides = Array.isArray(turn.rides) ? turn.rides : [];
    const driverName = turn.driver?.nome || '-';
    const taxiLabel = turn.taxi?.matricula || '-';
    const period = formatTurnPeriod(turn);

    const ridesHtml = rides.length === 0
        ? '<p class="empty-state">Nenhuma viagem neste turno.</p>'
        : `<table class="modal-table">
            <thead><tr><th>Origem</th><th>Destino</th><th>KM</th><th>Preço</th><th>Status</th><th>Início</th></tr></thead>
            <tbody>
                ${rides.map(r => `
                <tr>
                    <td>${escapeHtml(formatLocation(r.origin))}</td>
                    <td>${escapeHtml(formatLocation(r.destination))}</td>
                    <td>${safeNumber(r.km)} km</td>
                    <td>€ ${formatCurrencyAmount(r.preco)}</td>
                    <td><span class="status-badge status-${safeStatusClass(r.status)}">${safeText(r.status)}</span></td>
                    <td>${safeText(r.horarioInicio ? new Date(r.horarioInicio).toLocaleString() : '-')}</td>
                </tr>`).join('')}
            </tbody>
           </table>`;

    showAddModal(`Viagens do Turno — ${driverName} | ${taxiLabel} | ${period}`, `
        <div class="turn-rides-detail">
            ${ridesHtml}
        </div>
        <button type="button" class="btn-submit" data-action="closeAddModal">Fechar</button>
    `, 'modal-wide');
}

async function loadRefuels() {
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/refuels`);
        const result = await response.json();
        refuelsData = sortByNewest(Array.isArray(result) ? result : (result.data || []), ['createdAt', 'data']);
        renderRefuels(refuelsData);
    } catch (error) {
        document.getElementById('refuelsBody').innerHTML = '<tr><td colspan="9" class="error">Erro ao carregar registos</td></tr>';
    }
}

function renderRefuels(refuels) {
    const tbody = document.getElementById('refuelsBody');
    if (refuels.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="empty-state">Nenhum abastecimento encontrado</td></tr>';
        return;
    }

    const unit = (r) => r.unidade_energia === 'kWh' || r.tipo_combustivel === 'Eletricidade' ? 'kWh' : 'L';
    const turnLabel = (refuel) => {
        const turnId = refuel.turn?._id || refuel.turn;
        const driver = refuel.driver;
        const driverLabel = typeof driver === 'object' && driver
            ? (driver.nome || driver.nif || driver._id)
            : (driver || '-');
        return `${safeText(turnId ? String(turnId).slice(-6) : '-')}<br><small>${safeText(driverLabel)}</small>`;
    };
    tbody.innerHTML = refuels.map(refuel => `
        <tr>
            <td>${safeText(refuel.taxi?.matricula || refuel.taxi)}</td>
            <td>${safeText(refuel.tipo_combustivel)}</td>
            <td>${safeNumber(refuel.quantidade)} ${safeText(unit(refuel))}</td>
            <td>€ ${formatCurrencyAmount(refuel.custo_total)}</td>
            <td>${safeNumber(refuel.quilometragem_atual)} km</td>
            <td>${safeText(refuel.dataInicio ? new Date(refuel.dataInicio).toLocaleString() : '-')}</td>
            <td>${safeText(refuel.dataFim ? new Date(refuel.dataFim).toLocaleString() : '-')}</td>
            <td>${turnLabel(refuel)}</td>
            <td>
                <button class="btn-danger" onclick="window.deleteRefuel('${escapeInlineJsString(refuel._id)}')">🗑️</button>
            </td>
        </tr>
    `).join('');
}

async function loadInvoices() {
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/invoices`);
        const result = await response.json();
        invoicesData = sortByNewest(Array.isArray(result) ? result : (result.data || []), ['createdAt', 'data']);
        renderInvoices(invoicesData);
    } catch (error) {
        document.getElementById('invoicesBody').innerHTML = '<tr><td colspan="9" class="error">Erro ao carregar registos</td></tr>';
    }
}

function renderInvoices(invoices) {
    const tbody = document.getElementById('invoicesBody');
    if (invoices.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="empty-state">Nenhuma fatura encontrada</td></tr>';
        return;
    }

    const customerLabel = (invoice) => {
        const customer = invoice.cliente || invoice.clientes?.[0];
        return customer?.nome || customer?.nif || '-';
    };
    const taxiLabel = (invoice) => {
        const taxi = invoice.taxi || invoice.ride?.taxi;
        if (!taxi || typeof taxi !== 'object') return '-';
        return [taxi.matricula, taxi.marca, taxi.modelo].filter(Boolean).join(' ') || '-';
    };
    const paymentStatusLabel = (invoice) => invoice.estado_pagamento === 'paid' ? 'Pago' : 'Por pagar';
    const paymentMethodLabel = (invoice) => ({
        dinheiro: 'Dinheiro',
        cartao: 'Cartao',
        MBWay: 'MBWay',
        outro: 'Outro',
        'Nao especificado': 'Nao especificado'
    }[invoice.metodo_pagamento] || invoice.metodo_pagamento || 'Nao especificado');
    const paymentAction = (invoice) => {
        if (invoice.estado_pagamento === 'paid') return '<span class="status-pill success">Pago</span>';
        return `
            <select id="invoicePaymentMethod-${escapeAttr(invoice._id)}" class="inline-select">
                <option value="MBWay">MBWay</option>
                <option value="cartao">Cartao</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="outro">Outro</option>
            </select>
            <button class="btn-secondary" onclick="window.payInvoice('${escapeInlineJsString(invoice._id)}')">Pagar</button>
        `;
    };

    tbody.innerHTML = invoices.map(invoice => `
        <tr>
            <td>${safeText(invoice.numero_fatura)}</td>
            <td>${safeText(invoice.ride?._id?.slice(-6) || invoice.ride)}</td>
            <td>${safeText(customerLabel(invoice))}</td>
            <td>${safeText(taxiLabel(invoice))}</td>
            <td>EUR ${formatCurrencyAmount(invoice.valor)}</td>
            <td>${safeText(new Date(invoice.data).toLocaleDateString())}</td>
            <td>${safeText(invoice.tipo_fatura, 'Simplificada')}</td>
            <td>${safeText(paymentStatusLabel(invoice))}<br><small>${safeText(paymentMethodLabel(invoice))}</small></td>
            <td>
                ${paymentAction(invoice)}
                <button class="btn-danger" onclick="window.deleteInvoice('${escapeInlineJsString(invoice._id)}')">Eliminar</button>
            </td>
        </tr>
    `).join('');
}

// Delete functions
async function deleteDriver(id) {
    const driver = driversData.find(d => d._id === id);
    const isDualRole = driver && passengersData.some(p => p.nif === driver.nif);
    const confirmMsg = isDualRole
        ? `${driver.nome} é também passageiro. Eliminar apenas a conta de motorista?`
        : 'Eliminar este motorista?';
    if (!confirm(confirmMsg)) return;
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/drivers/${id}`, { method: 'DELETE' });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao remover registo'));
        }
        await loadDrivers();
        showMessage(`Motorista "${driver?.nome || ''}" removido com sucesso.`, 'success');
    } catch (error) { showMessage(error, 'error'); }
}

async function deletePassenger(id) {
    const passenger = passengersData.find(p => p._id === id);
    if (!confirm(`Excluir passageiro${passenger?.nome ? ` "${passenger.nome}"` : ''}?`)) return;
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/passengers/${id}`, { method: 'DELETE' });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao remover registo'));
        }
        await loadPassengers();
        showMessage(`Passageiro "${passenger?.nome || ''}" removido com sucesso.`, 'success');
    } catch (error) { showMessage(error, 'error'); }
}

async function deleteTaxi(id) {
    const taxi = taxisData.find(t => t._id === id);
    if (!confirm(`Eliminar táxi${taxi?.matricula ? ` ${taxi.matricula}` : ''}?`)) return;
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/taxis/${id}`, { method: 'DELETE' });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao remover registo'));
        }
        await loadTaxis();
        showMessage(`Táxi ${taxi?.matricula || ''} removido com sucesso.`, 'success');
    } catch (error) { showMessage(error, 'error'); }
}

async function deleteRide(id) {
    const ride = ridesData.find(r => r._id === id);
    if (!confirm('Excluir esta viagem?')) return;
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/rides/${id}`, { method: 'DELETE' });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao remover registo'));
        }
        await loadRides();
        await loadDashboard(); // Atualiza os números no topo
        showMessage(`Viagem ${ride ? `${formatLocation(ride.origin)} para ${formatLocation(ride.destination)}` : id.slice(-6)} removida com sucesso.`, 'success');
    } catch (error) { showMessage(error, 'error'); }
}

async function deleteTurn(id) {
    const turn = turnsData.find(t => t._id === id);
    if (!confirm(`Excluir turno${turn ? ` ${formatTurnOption(turn)}` : ''}?`)) return;
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/turns/${id}`, { method: 'DELETE' });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao remover registo'));
        }
        await loadTurns();
        showMessage(`Turno ${turn ? formatTurnOption(turn) : id.slice(-6)} removido com sucesso.`, 'success');
    } catch (error) { showMessage(error, 'error'); }
}

async function deleteRefuel(id) {
    if (!confirm('Excluir este abastecimento?')) return;
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/refuels/${id}`, { method: 'DELETE' });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao remover registo'));
        }
        await loadRefuels();
        showMessage('Abastecimento excluído!', 'success');
    } catch (error) { showMessage(error, 'error'); }
}

async function deleteInvoice(id) {
    if (!confirm('Excluir esta fatura?')) return;
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/invoices/${id}`, { method: 'DELETE' });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao remover registo'));
        }
        await loadInvoices();
        showMessage('Fatura excluída!', 'success');
    } catch (error) { showMessage(error, 'error'); }
}

async function payInvoice(id) {
    const method = document.getElementById(`invoicePaymentMethod-${id}`)?.value || 'MBWay';
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/invoices/${id}/payment`, {
            method: 'POST',
            body: JSON.stringify({ metodo_pagamento: method })
        });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao registar pagamento'));
        }
        await loadInvoices();
        showMessage('Pagamento registado com sucesso', 'success');
    } catch (error) { showMessage(error, 'error'); }
}

// Edit functions
function editDriver(id) {
    const driver = driversData.find(d => d._id === id);
    if (driver) {
        const address = driver.morada || {};
        showEditModal('Editar Motorista', `
            <div class="form-group">
                <label>Nome</label>
                <input type="text" id="editNome" value="${escapeAttr(driver.nome || '')}">
            </div>
            <div class="form-group">
                <label>Rua</label>
                <input type="text" id="editMoradaRua" value="${escapeAttr(address.rua || '')}" required>
            </div>
            <div class="form-group">
                <label>Lote</label>
                <input type="text" id="editMoradaLote" value="${escapeAttr(address.lote || '')}" required>
            </div>
            <div class="form-group">
                <label>Codigo Postal</label>
                <input type="text" id="editMoradaCodigoPostal" value="${escapeAttr(address.codigoPostal || '')}" placeholder="0000-000" required>
                <small id="editPostalLookupStatus" class="field-hint"></small>
            </div>
            <div class="form-group">
                <label>Cidade</label>
                <input type="text" id="editMoradaCidade" value="${escapeAttr(address.cidade || '')}" required>
            </div>
            <div class="form-group">
                <label>Longitude</label>
                <input type="number" id="editMoradaLongitude" value="${escapeAttr(address.longitude ?? '')}" step="any" required>
            </div>
            <div class="form-group">
                <label>Latitude</label>
                <input type="number" id="editMoradaLatitude" value="${escapeAttr(address.latitude ?? '')}" step="any" required>
            </div>
            <div class="form-group">
                <label>Nº Carta Condução</label>
                <input type="text" id="editCarta" value="${escapeAttr(driver.numeroCartaConducao || '')}" required>
            </div>
            <button type="button" class="btn-submit" data-action="saveDriver" data-id="${escapeAttr(id)}">Salvar</button>
        `);
        bindPostalCodeAutofill('edit');
    }
}

async function viewTaxiRefuelHistory(taxiId) {
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/refuels/taxi/${taxiId}`);
        const result = await response.json();
        refuelsData = sortByNewest(Array.isArray(result) ? result : (result.data || []), ['dataInicio', 'data', 'createdAt']);
        showPanel('refuels');
        renderRefuels(refuelsData);
        showMessage(refuelsData.length
            ? `Histórico de abastecimentos do táxi carregado (${refuelsData.length}).`
            : 'Este táxi ainda não tem abastecimentos registados.',
        'success');
    } catch (error) {
        showMessage('Erro ao carregar histórico de abastecimentos do táxi', 'error');
    }
}

function editPassenger(id) {
    const passenger = passengersData.find(p => p._id === id);
    if (passenger) {
        showEditModal('Editar Passageiro', `
            <div class="form-group">
                <label>Nome</label>
                <input type="text" id="editNome" value="${escapeAttr(passenger.nome || '')}">
            </div>
            <div class="form-group">
                <label>Email</label>
                <input type="email" id="editEmail" value="${escapeAttr(passenger.email || '')}">
            </div>
            <div class="form-group">
                <label>Género</label>
                <select id="editGenero">
                    <option value="" ${!passenger.genero ? 'selected' : ''}>Selecionar</option>
                    <option value="masculino" ${passenger.genero === 'masculino' ? 'selected' : ''}>Masculino</option>
                    <option value="feminino" ${passenger.genero === 'feminino' ? 'selected' : ''}>Feminino</option>
                </select>
            </div>
            <button type="button" class="btn-submit" data-action="savePassenger" data-id="${escapeAttr(id)}">Salvar</button>
        `);
    }
}

function editTaxi(id) {
    const taxi = taxisData.find(t => t._id === id);
    if (taxi) {
        const selectedBrand = TAXI_BRAND_MODELS[taxi.marca] ? taxi.marca : getTaxiBrands()[0];
        const selectedModel = getTaxiModelsByBrand(selectedBrand).includes(taxi.modelo)
            ? taxi.modelo
            : getTaxiModelsByBrand(selectedBrand)[0];

        showEditModal('Editar Táxi', `
            <div class="form-group">
                <label>Matrícula</label>
                <input type="text" id="editMatricula" value="${escapeAttr(taxi.matricula || '')}" placeholder="AA-00-BB">
            </div>
            <div class="form-group">
                <label>Marca</label>
                <select id="editMarca" required>
                    ${renderTaxiBrandOptions(selectedBrand)}
                </select>
            </div>
            <div class="form-group">
                <label>Modelo</label>
                <select id="editModelo" required>
                    ${renderTaxiModelOptions(selectedBrand, selectedModel)}
                </select>
            </div>
            <div class="form-group">
                <label>Tipo Motor</label>
                <select id="editTipoMotor">
                    <option value="combustão" ${taxi.tipo_motor === 'combustão' ? 'selected' : ''}>Combustão</option>
                    <option value="elétrico" ${taxi.tipo_motor === 'elétrico' ? 'selected' : ''}>Elétrico</option>
                </select>
            </div>
            <div class="form-group">
                <label>Nível Conforto</label>
                <select id="editConforto">
                    <option value="básico" ${taxi.nivel_conforto === 'básico' ? 'selected' : ''}>Básico</option>
                    <option value="luxuoso" ${taxi.nivel_conforto === 'luxuoso' ? 'selected' : ''}>Luxuoso</option>
                </select>
            </div>
            <button type="button" class="btn-submit" data-action="saveTaxi" data-id="${escapeAttr(id)}">Salvar</button>
        `);
        bindTaxiBrandModelSelects('editMarca', 'editModelo', selectedModel, 'editTipoMotor');
    }
}

async function saveDriver(id) {
    const license = normalizeDriverLicense(document.getElementById('editCarta').value);
    const morada = readAddressFields('edit');

    if (!isValidDriverLicense(license)) {
        showEditError('A carta de conducao e obrigatoria');
        return;
    }

    const addressValidationMessage = getAddressValidationMessage(morada);
    if (addressValidationMessage) {
        showEditError(addressValidationMessage);
        return;
    }

    const updatedData = {
        nome: document.getElementById('editNome').value,
        morada,
        numeroCartaConducao: license
    };

    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/drivers/${id}`, {
            method: 'PUT',
            body: JSON.stringify(updatedData)
        });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao atualizar registo'));
        }
        closeModal();
        await loadDrivers();
        showMessage('Motorista atualizado!', 'success');
    } catch (error) { showEditError(error, 'Erro ao atualizar registo'); }
}

async function savePassenger(id) {
    const email = document.getElementById('editEmail').value.trim();

    if (!email) {
        showEditError('Campo obrigatorio');
        return;
    }

    if (!isValidEmail(email)) {
        showEditError('Email invalido');
        return;
    }

    const updatedData = {
        nome: document.getElementById('editNome').value,
        email,
        genero: document.getElementById('editGenero').value
    };

    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/passengers/${id}`, {
            method: 'PUT',
            body: JSON.stringify(updatedData)
        });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao atualizar registo'));
        }
        closeModal();
        await loadPassengers();
        showMessage('Passageiro atualizado!', 'success');
    } catch (error) { showEditError(error, 'Erro ao atualizar registo'); }
}

async function saveTaxi(id) {
    const marca = document.getElementById('editMarca').value;
    const modelo = document.getElementById('editModelo').value;
    const matricula = normalizePortuguesePlate(document.getElementById('editMatricula').value);
    const tipoMotor = document.getElementById('editTipoMotor').value;

    if (!isValidTaxiBrandModel(marca, modelo)) {
        showEditError('Seleciona uma marca e modelo validos.');
        return;
    }

    if (!isValidPortuguesePlate(matricula)) {
        showEditError('A matricula deve seguir um formato portugues valido, como AA-00-BB, 00-AA-00, 00-00-AA ou AA-00-00.');
        return;
    }

    if (!isTaxiEngineCompatible(marca, modelo, tipoMotor)) {
        showEditError('Este modelo deve ser registado como eletrico.');
        return;
    }

    const updatedData = {
        matricula,
        marca,
        modelo,
        tipo_motor: tipoMotor,
        nivel_conforto: document.getElementById('editConforto').value
    };

    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/taxis/${id}`, {
            method: 'PUT',
            body: JSON.stringify(updatedData)
        });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao atualizar registo'));
        }
        closeModal();
        await loadTaxis();
        showMessage('Táxi atualizado com sucesso.', 'success');
    } catch (error) { showEditError(error, 'Erro ao atualizar registo'); }
}

function showEditModal(title, content) {
    document.querySelectorAll('#editModal .modal-message').forEach((element) => element.remove());
    document.getElementById('modalTitle').innerText = title;
    document.getElementById('modalBody').innerHTML = content;
    document.getElementById('editModal').classList.add('active');
}

function closeModal() {
    document.getElementById('editModal').classList.remove('active');
}

function showMessage(msg, type) {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        document.body.appendChild(container);
    }

    const text = type === 'error'
        ? normalizeErrorMessage(msg)
        : (typeof msg === 'string' ? msg : (msg?.message || String(msg)));

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

    const msgSpan = document.createElement('span');
    msgSpan.className = 'toast-message';
    const labelStrong = document.createElement('strong');
    labelStrong.className = 'toast-label';
    labelStrong.textContent = (TOAST_LABELS[type] || type) + ': ';
    msgSpan.appendChild(labelStrong);
    msgSpan.appendChild(document.createTextNode(text));

    const closeBtn = document.createElement('button');
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'Fechar');
    closeBtn.textContent = '✕';

    toast.appendChild(msgSpan);
    toast.appendChild(closeBtn);
    container.appendChild(toast);

    const dismiss = () => toast.remove();
    const timer = setTimeout(dismiss, type === 'error' ? 6000 : 3000);
    closeBtn.addEventListener('click', () => { clearTimeout(timer); dismiss(); });
}

function showModalMessage(modalId, msg, type = 'error') {
    const modalBody = document.querySelector(`#${modalId} .modal-content`);

    if (!modalBody) {
        showMessage(msg, type);
        return;
    }

    modalBody.querySelectorAll('.modal-message').forEach((element) => element.remove());
    const messageDiv = document.createElement('div');
    messageDiv.className = `message ${type} modal-message`;
    messageDiv.setAttribute('role', type === 'error' ? 'alert' : 'status');
    const modalLabel = document.createElement('strong');
    modalLabel.className = 'msg-label';
    modalLabel.textContent = (TOAST_LABELS[type] || type) + ': ';
    const cleanText = type === 'error' ? normalizeErrorMessage(msg) : msg;
    messageDiv.appendChild(modalLabel);
    messageDiv.appendChild(document.createTextNode(cleanText));

    const submitButton = modalBody.querySelector('.btn-submit');
    if (submitButton?.parentNode) {
        submitButton.parentNode.insertBefore(messageDiv, submitButton);
        messageDiv.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
    }

    modalBody.insertBefore(messageDiv, modalBody.children[1] || null);
}

function showAddError(error, fallback) {
    showModalMessage('addModal', normalizeErrorMessage(error, fallback), 'error');
}

function showEditError(error, fallback) {
    showModalMessage('editModal', normalizeErrorMessage(error, fallback), 'error');
}

function validateRequiredFields(fieldIds, modalId) {
    const hasMissingField = fieldIds.some((fieldId) => {
        const field = document.getElementById(fieldId);
        return !field || String(field.value || '').trim() === '';
    });

    if (hasMissingField) {
        showModalMessage(modalId, 'Campo obrigatorio', 'error');
        return false;
    }

    return true;
}

// ==================== ADD FUNCTIONS ====================

// Show Add Modals
function showAddDriverModal() {
    showAddModal('Adicionar Motorista', `
        <div class="form-group">
            <label>Nome *</label>
            <input type="text" id="addNome" required>
        </div>
        <div class="form-group">
            <label>NIF *</label>
            <input type="text" id="addNif" inputmode="numeric" minlength="9" maxlength="9" pattern="[0-9]{9}" required>
        </div>
        <div class="form-group">
            <label>Género *</label>
            <select id="addGenero" required>
                <option value="masculino">Masculino</option>
                <option value="feminino">Feminino</option>
            </select>
        </div>
        <div class="form-group">
            <label>Ano Nascimento *</label>
            <input type="text" id="addAnoNascimento" inputmode="numeric" minlength="4" maxlength="4" pattern="[0-9]{4}" required>
        </div>
        <div class="form-group">
            <label>Rua *</label>
            <input type="text" id="addMoradaRua" required>
        </div>
        <div class="form-group">
            <label>Lote *</label>
            <input type="text" id="addMoradaLote" required>
        </div>
        <div class="form-group">
            <label>Codigo Postal *</label>
            <input type="text" id="addMoradaCodigoPostal" placeholder="0000-000" required>
            <small id="addPostalLookupStatus" class="field-hint"></small>
        </div>
        <div class="form-group">
            <label>Cidade *</label>
            <input type="text" id="addMoradaCidade" required>
        </div>
        <div class="form-group">
            <label>Longitude *</label>
            <input type="number" id="addMoradaLongitude" value="-9.1393" step="any" required>
        </div>
        <div class="form-group">
            <label>Latitude *</label>
            <input type="number" id="addMoradaLatitude" value="38.7223" step="any" required>
        </div>
        <div class="form-group">
            <label>Nº Carta Condução *</label>
            <input type="text" id="addNumeroCarta" required>
        </div>
        <div class="form-group">
            <label>Password *</label>
            <input type="password" id="addPassword" required>
        </div>
        <button type="button" class="btn-submit" data-action="createDriver">Salvar</button>
    `);
    bindPostalCodeAutofill('add');
}

function showAddPassengerModal() {
    showAddModal('Adicionar Passageiro', `
        <div class="form-group">
            <label>Nome *</label>
            <input type="text" id="addNome" required>
        </div>
        <div class="form-group">
            <label>NIF *</label>
            <input type="text" id="addNif" inputmode="numeric" minlength="9" maxlength="9" pattern="[0-9]{9}" required>
        </div>
        <div class="form-group">
            <label>Email *</label>
            <input type="email" id="addEmail" required>
        </div>
        <div class="form-group">
            <label>Género</label>
            <select id="addGenero">
                <option value="">Selecionar</option>
                <option value="masculino">Masculino</option>
                <option value="feminino">Feminino</option>
            </select>
        </div>
        <div class="form-group">
            <label>Password *</label>
            <input type="password" id="addPassword" required>
        </div>
        <button type="button" class="btn-submit" data-action="createPassenger">Salvar</button>
    `);
}

function showAddTaxiModal() {
    const currentYear = getCurrentYear();
    const defaultBrand = getTaxiBrands()[0];

    showAddModal('Adicionar Táxi', `
        <div class="form-group">
            <label>Matrícula *</label>
            <input type="text" id="addMatricula" placeholder="AA-00-BB" required>
        </div>
        <div class="form-group">
            <label>Marca *</label>
            <select id="addMarca" required>
                ${renderTaxiBrandOptions(defaultBrand)}
            </select>
        </div>
        <div class="form-group">
            <label>Modelo *</label>
            <select id="addModelo" required>
                ${renderTaxiModelOptions(defaultBrand)}
            </select>
        </div>
        <div class="form-group">
            <label>Ano Compra *</label>
            <input type="number" id="addAnoCompra" min="1900" max="${currentYear}" required>
        </div>
        <div class="form-group">
            <label>Tipo Motor *</label>
            <select id="addTipoMotor" required>
                <option value="combustão">Combustão</option>
                <option value="elétrico">Elétrico</option>
            </select>
        </div>
        <div class="form-group">
            <label>Nível Conforto</label>
            <select id="addNivelConforto">
                <option value="básico">Básico</option>
                <option value="luxuoso">Luxuoso</option>
            </select>
        </div>
        <button type="button" class="btn-submit" data-action="createTaxi">Salvar</button>
    `);
    bindTaxiBrandModelSelects('addMarca', 'addModelo', '', 'addTipoMotor');
}

function showAddRideModal() {
    // Get drivers, taxis, passengers for selects
    Promise.all([
        authenticatedJsonFetch(`${API_BASE_URL}/drivers`),
        authenticatedJsonFetch(`${API_BASE_URL}/taxis`),
        authenticatedJsonFetch(`${API_BASE_URL}/passengers`),
        authenticatedJsonFetch(`${API_BASE_URL}/turns`)
    ]).then(([drivers, taxis, passengers, turnsResult]) => {
        const turns = normalizeApiList(turnsResult);

        showAddModal('Adicionar Viagem', `
            <fieldset class="address-fieldset">
                <legend>Origem</legend>
                <div class="form-row">
                    <div class="form-group"><label>Rua *</label><input type="text" id="addOriginRua" required></div>
                    <div class="form-group"><label>Lote *</label><input type="text" id="addOriginLote" required></div>
                </div>
                <div class="form-row">
                    <div class="form-group"><label>Cidade *</label><input type="text" id="addOriginCidade" required></div>
                    <div class="form-group"><label>Longitude *</label><input type="number" step="any" id="addOriginLng" required></div>
                    <div class="form-group"><label>Latitude *</label><input type="number" step="any" id="addOriginLat" required></div>
                </div>
            </fieldset>
            <fieldset class="address-fieldset">
                <legend>Destino</legend>
                <div class="form-row">
                    <div class="form-group"><label>Rua *</label><input type="text" id="addDestRua" required></div>
                    <div class="form-group"><label>Lote *</label><input type="text" id="addDestLote" required></div>
                </div>
                <div class="form-row">
                    <div class="form-group"><label>Cidade *</label><input type="text" id="addDestCidade" required></div>
                    <div class="form-group"><label>Longitude *</label><input type="number" step="any" id="addDestLng" required></div>
                    <div class="form-group"><label>Latitude *</label><input type="number" step="any" id="addDestLat" required></div>
                </div>
            </fieldset>
            <div class="form-group">
                <label>KM *</label>
                <input type="number" step="0.1" id="addKm" required>
            </div>
            <div class="form-group">
                <label>Preço manual (€)</label>
                <input type="number" step="0.01" min="0.01" id="addPreco" placeholder="Vazio = calculado automaticamente">
                <small>Preenche apenas se quiseres substituir o preço calculado.</small>
            </div>
            <div class="form-group">
                <label>Turno</label>
                <select id="addTurn">
                    <option value="">Selecionar (opcional)</option>
                    ${turns.map(turn => `
                        <option
                            value="${escapeAttr(turn._id)}"
                            data-driver="${escapeAttr(getRecordId(turn.driver))}"
                            data-taxi="${escapeAttr(getRecordId(turn.taxi))}"
                        >${escapeHtml(formatTurnOption(turn))}</option>
                    `).join('')}
                </select>
            </div>
            <div class="form-group">
                <label>Motorista</label>
                <select id="addDriver">
                    <option value="">Selecionar (opcional)</option>
                    ${drivers.map(d => `<option value="${escapeAttr(d._id)}">${safeText(d.nome)} (${safeText(d.nif)})</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label>Táxi</label>
                <select id="addTaxi">
                    ${renderTaxiOptions(taxis)}
                </select>
            </div>
            <div class="form-group">
                <label>Passageiros *</label>
                <select id="addPassenger" multiple size="3" required>
                    ${passengers.map(p => `<option value="${escapeAttr(p._id)}">${safeText(p.nome)} (${safeText(p.nif)})</option>`).join('')}
                </select>
                <small>Segure Ctrl para selecionar múltiplos passageiros</small>
            </div>
            <button type="button" class="btn-submit" data-action="createRide">Salvar</button>
        `);

        document.getElementById('addTurn')?.addEventListener('change', (event) => {
            const selected = event.target.selectedOptions[0];
            const driverId = selected?.dataset.driver || '';
            const taxiId = selected?.dataset.taxi || '';
            const taxiSelect = document.getElementById('addTaxi');

            if (driverId) {
                document.getElementById('addDriver').value = driverId;
            }

            if (taxiId) {
                taxiSelect.value = taxiId;
                taxiSelect.disabled = Boolean(selected?.value);
            } else {
                taxiSelect.disabled = false;
            }
        });
    }).catch(error => {
        showMessage('Erro ao carregar dados para a viagem', 'error');
    });
}

function showAddTurnModal() {
    Promise.all([
        authenticatedJsonFetch(`${API_BASE_URL}/drivers`),
        authenticatedJsonFetch(`${API_BASE_URL}/taxis`)
    ]).then(([drivers, taxis]) => {
        showAddModal('Adicionar Turno', `
            <div class="form-group">
                <label>Motorista *</label>
                <select id="addDriver" required>
                    <option value="">Selecionar</option>
                    ${drivers.map(d => `<option value="${escapeAttr(d._id)}">${safeText(d.nome)} (${safeText(d.nif)})</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label>Táxi *</label>
                <select id="addTaxi" required>
                    <option value="">Selecionar</option>
                    ${taxis.map(t => `<option value="${escapeAttr(t._id)}">${safeText(t.matricula)} - ${safeText(t.marca)} ${safeText(t.modelo)}</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label>Data Início *</label>
                <input type="datetime-local" id="addDataInicio" required>
            </div>
            <div class="form-group">
                <label>Data Fim *</label>
                <input type="datetime-local" id="addDataFim" required>
            </div>
            <button type="button" class="btn-submit" data-action="createTurn">Salvar</button>
        `);
    }).catch(error => {
        showMessage('Erro ao carregar dados para o turno', 'error');
    });
}

function showAddRefuelModal() {
    Promise.all([
        authenticatedJsonFetch(`${API_BASE_URL}/turns`),
        authenticatedJsonFetch(`${API_BASE_URL}/taxis`)
    ]).then(([turnsResult, taxis]) => {
        const turns = Array.isArray(turnsResult) ? turnsResult : (turnsResult.data || []);
        showAddModal('Adicionar Abastecimento', `
            <div class="form-group">
                <label>Turno *</label>
                <select id="addRefuelTurn" onchange="window.updateRefuelTurnDetails()" required>
                    <option value="">Selecionar</option>
                    ${turns.map(turn => {
                        const taxi = turn.taxi || {};
                        const driver = turn.driver || {};
                        const label = `${taxi.matricula || 'Taxi'} - ${driver.nome || driver.nif || 'Motorista'} (${new Date(turn.dataInicio).toLocaleString()} - ${new Date(turn.dataFim).toLocaleString()})`;
                        return `<option value="${escapeAttr(turn._id)}" data-taxi="${escapeAttr(taxi._id || taxi)}" data-motor="${escapeAttr(taxi.tipo_motor || 'combustão')}" data-start="${escapeAttr(turn.dataInicio || '')}" data-end="${escapeAttr(turn.dataFim || '')}">${escapeHtml(label)}</option>`;
                    }).join('')}
                </select>
            </div>
            <input type="hidden" id="addTaxi">
            <div class="form-group">
                <label>Tipo Combustível *</label>
                <select id="addTipoCombustivel" onchange="window.calculateEstimatedCost()" required>
                    <option value="">Selecione um turno primeiro</option>
                </select>
            </div>
            <div class="form-group">
                <label id="addQuantidadeLabel">Quantidade *</label>
                <input type="number" step="0.1" id="addQuantidade" placeholder="40 L" oninput="window.calculateEstimatedCost()" required>
            </div>
            <div class="form-group">
                <label>Custo Total (€)</label>
                <input type="text" id="addCustoTotal" value="Calculado automaticamente" disabled style="background-color: #f5f5f5; color: #666;">
            </div>
            <div class="form-group">
                <label>Quilometragem Atual *</label>
                <input type="number" id="addQuilometragem" required>
            </div>
            <div class="form-group">
                <label>Data/Hora Início</label>
                <input type="datetime-local" id="addRefuelDataInicio">
            </div>
            <div class="form-group">
                <label>Data/Hora Fim</label>
                <input type="datetime-local" id="addRefuelDataFim">
            </div>
            <button type="button" class="btn-submit" data-action="createRefuel">Salvar</button>
        `);
    }).catch(error => {
        showMessage('Erro ao carregar dados para o abastecimento', 'error');
    });
}

// --- Funções Auxiliares para o Modal de Abastecimentos ---

window.updateFuelOptions = function() {
    const taxiSelect = document.getElementById('addTaxi');
    const fuelSelect = document.getElementById('addTipoCombustivel');
    const quantityLabel = document.getElementById('addQuantidadeLabel');
    const quantityInput = document.getElementById('addQuantidade');
    const selectedOption = taxiSelect.options[taxiSelect.selectedIndex];
    const motorType = selectedOption ? selectedOption.getAttribute('data-motor') : '';

    if (!motorType) {
        if (quantityLabel) quantityLabel.textContent = 'Quantidade *';
        if (quantityInput) quantityInput.placeholder = '40 L';
        fuelSelect.innerHTML = '<option value="">Selecione um táxi primeiro</option>';
        window.calculateEstimatedCost();
        return;
    }

    const isElectric = motorType.toLowerCase() === 'elétrico' || motorType.toLowerCase() === 'eletrico';

    if (quantityLabel) quantityLabel.textContent = isElectric ? 'Quantidade (kWh) *' : 'Quantidade (litros) *';
    if (quantityInput) quantityInput.placeholder = isElectric ? '65 kWh' : '40 L';

    if (isElectric) {
        fuelSelect.innerHTML = '<option value="Eletricidade" selected>Eletricidade</option>';
    } else {
        fuelSelect.innerHTML = `
            <option value="Gasolina">Gasolina</option>
            <option value="Gasóleo">Gasóleo</option>
            <option value="GPL">GPL</option>
        `;
    }
    window.calculateEstimatedCost();
};

window.updateRefuelTurnDetails = function() {
    const turnSelect = document.getElementById('addRefuelTurn');
    const taxiInput = document.getElementById('addTaxi');
    const fuelSelect = document.getElementById('addTipoCombustivel');
    const quantityLabel = document.getElementById('addQuantidadeLabel');
    const quantityInput = document.getElementById('addQuantidade');
    const selectedOption = turnSelect?.options[turnSelect.selectedIndex];
    const taxiId = selectedOption ? selectedOption.getAttribute('data-taxi') : '';
    const motorType = selectedOption ? selectedOption.getAttribute('data-motor') : '';
    const startRaw = selectedOption ? selectedOption.getAttribute('data-start') : '';
    const endRaw = selectedOption ? selectedOption.getAttribute('data-end') : '';
    const startInput = document.getElementById('addRefuelDataInicio');
    const endInput = document.getElementById('addRefuelDataFim');

    if (taxiInput) taxiInput.value = taxiId || '';

    if (!motorType) {
        if (quantityLabel) quantityLabel.textContent = 'Quantidade *';
        if (quantityInput) quantityInput.placeholder = '40 L';
        if (fuelSelect) fuelSelect.innerHTML = '<option value="">Selecione um turno primeiro</option>';
        if (startInput) startInput.value = '';
        if (endInput) endInput.value = '';
        window.calculateEstimatedCost();
        return;
    }

    const isElectric = motorType.toLowerCase() === 'elétrico' || motorType.toLowerCase() === 'eletrico';
    if (quantityLabel) quantityLabel.textContent = isElectric ? 'Quantidade (kWh) *' : 'Quantidade (litros) *';
    if (quantityInput) quantityInput.placeholder = isElectric ? '65 kWh' : '40 L';
    if (fuelSelect) {
        fuelSelect.innerHTML = isElectric
            ? '<option value="Eletricidade" selected>Eletricidade</option>'
            : `
                <option value="Gasolina">Gasolina</option>
                <option value="Gasóleo">Gasóleo</option>
                <option value="GPL">GPL</option>
            `;
    }
    if (startInput && endInput && startRaw && endRaw) {
        const start = new Date(startRaw);
        const end = new Date(endRaw);
        const now = new Date();
        const defaultStart = now >= start && now <= end ? now : start;
        const defaultEnd = new Date(Math.min(defaultStart.getTime() + 15 * 60000, end.getTime()));
        startInput.value = defaultStart.toISOString().slice(0, 16);
        endInput.value = defaultEnd.toISOString().slice(0, 16);
    }
    window.calculateEstimatedCost();
};

window.calculateEstimatedCost = function() {
    const fuel = document.getElementById('addTipoCombustivel').value;
    const qtd = parseFloat(document.getElementById('addQuantidade').value) || 0;
    const costInput = document.getElementById('addCustoTotal');
    const unit = fuel === 'Eletricidade' ? 'kWh' : 'L';

    const prices = {
        'Gasolina': 1.9,
        'Gasóleo': 2.1,
        'Gasoleo': 2.1,
        'GPL': 0.9,
        'Eletricidade': 0.30
    };

    if (fuel && qtd > 0) {
        const total = (qtd * (prices[fuel] || 0)).toFixed(2);
        costInput.value = `~ EUR ${total} (${qtd} ${unit}, calculado no servidor)`;
        return;
    } else {
        costInput.value = "Calculado automaticamente";
    }
};

function showAddInvoiceModal() {
    authenticatedJsonFetch(`${API_BASE_URL}/rides`).then(rides => {
        const ridesList = (Array.isArray(rides) ? rides : []).filter(ride => ride.status === 'completed');
        showAddModal('Gerar Fatura', `
            <div class="form-group">
                <label>Viagem concluida *</label>
                <select id="addRide" required>
                    <option value="">Selecionar</option>
                    ${ridesList.map(r => `<option value="${escapeAttr(r._id)}">${safeText(r._id?.slice(-6))} - ${escapeHtml(formatLocation(r.origin))} → ${escapeHtml(formatLocation(r.destination))} (EUR ${formatCurrencyAmount(r.preco)})</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label>Tipo Fatura</label>
                <select id="addTipoFatura">
                    <option value="Simplificada">Simplificada</option>
                    <option value="Completa">Completa</option>
                </select>
            </div>
            <button type="button" class="btn-submit" data-action="createInvoice">Gerar</button>
        `);
    }).catch(error => {
        showMessage('Erro ao carregar dados para a fatura', 'error');
    });
}

// Create functions
async function createDriver() {
    if (!validateRequiredFields([
        'addNome',
        'addNif',
        'addGenero',
        'addAnoNascimento',
        'addMoradaRua',
        'addMoradaLote',
        'addMoradaCodigoPostal',
        'addMoradaCidade',
        'addMoradaLongitude',
        'addMoradaLatitude',
        'addNumeroCarta',
        'addPassword'
    ], 'addModal')) {
        return;
    }

    const nif = document.getElementById('addNif').value.trim();
    const anoNascimento = parseInt(document.getElementById('addAnoNascimento').value, 10);
    const numeroCartaConducao = normalizeDriverLicense(document.getElementById('addNumeroCarta').value);
    const morada = readAddressFields('add');

    if (!isValidNif(nif)) {
        showAddError('O NIF deve ter exatamente 9 digitos e ser positivo');
        return;
    }

    if (!isValidAdultBirthYear(anoNascimento)) {
        showAddError(`O motorista deve ter pelo menos 18 anos. O ano de nascimento deve ser igual ou anterior a ${getMinimumDriverBirthYear()}.`);
        return;
    }

    if (!isValidDriverLicense(numeroCartaConducao)) {
        showAddError('A carta de conducao e obrigatoria');
        return;
    }

    const addressValidationMessage = getAddressValidationMessage(morada);
    if (addressValidationMessage) {
        showAddError(addressValidationMessage);
        return;
    }

    const data = {
        nome: document.getElementById('addNome').value,
        nif,
        genero: document.getElementById('addGenero').value,
        anoNascimento,
        morada,
        numeroCartaConducao,
        password: document.getElementById('addPassword').value
    };

    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/drivers`, {
            method: 'POST',
            body: JSON.stringify(data)
        });
        if (response.ok) {
            closeAddModal();
            await loadDrivers();
            showMessage(`Motorista "${data.nome}" criado com sucesso.`, 'success');
        } else {
            showAddError(await readFriendlyError(response, 'Erro ao criar registo'));
        }
    } catch (error) {
        showAddError(error, 'Erro ao criar registo');
    }
}

async function createPassenger() {
    if (!validateRequiredFields(['addNome', 'addNif', 'addEmail', 'addPassword'], 'addModal')) {
        return;
    }

    const nif = document.getElementById('addNif').value.trim();
    const email = document.getElementById('addEmail').value.trim();

    if (!isValidNif(nif)) {
        showAddError('O NIF deve ter exatamente 9 digitos e ser positivo');
        return;
    }

    if (!isValidEmail(email)) {
        showAddError('Email invalido');
        return;
    }

    const data = {
        nome: document.getElementById('addNome').value,
        nif,
        email,
        genero: document.getElementById('addGenero').value || undefined,
        password: document.getElementById('addPassword').value
    };

    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/passengers`, {
            method: 'POST',
            body: JSON.stringify(data)
        });
        if (response.ok) {
            closeAddModal();
            await loadPassengers();
            showMessage(`Passageiro "${data.nome}" adicionado com sucesso.`, 'success');
        } else {
            showAddError(await readFriendlyError(response, 'Erro ao criar registo'));
        }
    } catch (error) {
        showAddError(error, 'Erro ao criar registo');
    }
}

async function createTaxi() {
    if (!validateRequiredFields(['addMatricula', 'addMarca', 'addModelo', 'addAnoCompra', 'addTipoMotor'], 'addModal')) {
        return;
    }

    const anoCompra = parseInt(document.getElementById('addAnoCompra').value, 10);
    const currentYear = getCurrentYear();
    const marca = document.getElementById('addMarca').value;
    const modelo = document.getElementById('addModelo').value;
    const matricula = normalizePortuguesePlate(document.getElementById('addMatricula').value);
    const tipoMotor = document.getElementById('addTipoMotor').value;

    if (anoCompra > currentYear) {
        showAddError(`O ano de compra nao pode ser superior a ${currentYear}.`);
        return;
    }

    if (!isValidTaxiBrandModel(marca, modelo)) {
        showAddError('Seleciona uma marca e modelo validos.');
        return;
    }

    if (!isValidPortuguesePlate(matricula)) {
        showAddError('A matricula deve seguir um formato portugues valido, como AA-00-BB, 00-AA-00, 00-00-AA ou AA-00-00.');
        return;
    }

    if (!isTaxiEngineCompatible(marca, modelo, tipoMotor)) {
        showAddError('Este modelo deve ser registado como eletrico.');
        return;
    }

    const data = {
        matricula,
        marca,
        modelo,
        anoCompra,
        tipo_motor: tipoMotor,
        nivel_conforto: document.getElementById('addNivelConforto').value
    };

    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/taxis`, {
            method: 'POST',
            body: JSON.stringify(data)
        });
        if (response.ok) {
            closeAddModal();
            await loadTaxis();
            showMessage(`Táxi ${data.matricula} adicionado com sucesso.`, 'success');
        } else {
            showAddError(await readFriendlyError(response, 'Erro ao criar registo'));
        }
    } catch (error) {
        showAddError(error, 'Erro ao criar registo');
    }
}

async function createRide() {
    if (!validateRequiredFields(['addOriginRua', 'addOriginLote', 'addOriginCidade', 'addOriginLng', 'addOriginLat',
                                  'addDestRua', 'addDestLote', 'addDestCidade', 'addDestLng', 'addDestLat', 'addKm'], 'addModal')) {
        return;
    }

    const passengerSelect = document.getElementById('addPassenger');
    const passengerIds = Array.from(passengerSelect.selectedOptions).map(opt => opt.value);

    if (passengerIds.length === 0) {
        showAddError('Campo obrigatorio');
        return;
    }

    const data = {
        origin: {
            rua: document.getElementById('addOriginRua').value,
            lote: document.getElementById('addOriginLote').value,
            cidade: document.getElementById('addOriginCidade').value,
            longitude: parseFloat(document.getElementById('addOriginLng').value),
            latitude: parseFloat(document.getElementById('addOriginLat').value)
        },
        destination: {
            rua: document.getElementById('addDestRua').value,
            lote: document.getElementById('addDestLote').value,
            cidade: document.getElementById('addDestCidade').value,
            longitude: parseFloat(document.getElementById('addDestLng').value),
            latitude: parseFloat(document.getElementById('addDestLat').value)
        },
        km: parseFloat(document.getElementById('addKm').value),
        passenger: passengerIds,
        n_pessoas: passengerIds.length,
        turn: document.getElementById('addTurn').value || undefined,
        driver: document.getElementById('addDriver').value || undefined,
        taxi: document.getElementById('addTaxi').value || undefined
    };

    const manualPriceValue = document.getElementById('addPreco')?.value.trim();
    if (manualPriceValue) {
        const manualPrice = Number(manualPriceValue);
        if (!Number.isFinite(manualPrice) || manualPrice <= 0) {
            showAddError('O preço manual deve ser maior do que 0.');
            return;
        }
        data.preco = Math.round(manualPrice * 100) / 100;
    }

    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/rides`, {
            method: 'POST',
            body: JSON.stringify(data)
        });
        if (response.ok) {
            const createdRide = await response.json();
            addAvailableRideNotification(createdRide);
            closeAddModal();
            await loadRides();
            showMessage(`Viagem ${createdRide._id?.slice(-6) || ''} adicionada com sucesso por € ${formatCurrencyAmount(createdRide.preco)}.`, 'success');
        } else {
            showAddError(await readFriendlyError(response, 'Erro ao criar registo'));
        }
    } catch (error) {
        showAddError(error, 'Erro ao criar registo');
    }
}

async function createTurn() {
    const dataInicioInput = document.getElementById('addDataInicio');
    const dataFimInput = document.getElementById('addDataFim');

    if (!dataInicioInput.value) {
        showAddError('Indica a data e hora de inicio do turno.');
        return;
    }

    if (!dataFimInput.value) {
        showAddError('Indica a data e hora de fim do turno.');
        return;
    }

    if (!validateRequiredFields(['addDriver', 'addTaxi', 'addDataInicio', 'addDataFim'], 'addModal')) {
        return;
    }

    const startDate = new Date(dataInicioInput.value);
    const endDate = new Date(dataFimInput.value);

    if (startDate >= endDate) {
        showAddError('A data de inicio tem de ser anterior a data de fim.');
        return;
    }

    if (endDate.getTime() - startDate.getTime() > MAX_TURN_DURATION_MS) {
        showAddError('Um turno nao pode ter duracao superior a 8 horas.');
        return;
    }

    const data = {
        driver: document.getElementById('addDriver').value,
        taxi: document.getElementById('addTaxi').value,
        dataInicio: startDate.toISOString(),
        dataFim: endDate.toISOString()
    };
    const driverLabel = document.getElementById('addDriver')?.selectedOptions?.[0]?.textContent || 'motorista selecionado';
    const taxiLabel = document.getElementById('addTaxi')?.selectedOptions?.[0]?.textContent || 'taxi selecionado';

    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/turns`, {
            method: 'POST',
            body: JSON.stringify(data)
        });
        if (response.ok) {
            closeAddModal();
            await loadTurns();
            showMessage(`Turno criado para ${driverLabel} no ${taxiLabel}.`, 'success');
        } else {
            showAddError(await readFriendlyError(response, 'Erro ao criar registo'));
        }
    } catch (error) {
        showAddError(error, 'Erro ao criar registo');
    }
}

async function createRefuel() {
    // Retirámos o 'addCustoTotal' da validação, pois o campo está disabled
    if (!validateRequiredFields(['addRefuelTurn', 'addTaxi', 'addTipoCombustivel', 'addQuantidade', 'addQuilometragem'], 'addModal')) {
        return;
    }

    const data = {
        taxi: document.getElementById('addTaxi').value,
        turn: document.getElementById('addRefuelTurn').value,
        tipo_combustivel: document.getElementById('addTipoCombustivel').value,
        quantidade: parseFloat(document.getElementById('addQuantidade').value),
        // O custo_total e preco_unitario foram removidos daqui - o backend calcula!
        quilometragem_atual: parseInt(document.getElementById('addQuilometragem').value)
    };
    const dataInicio = document.getElementById('addRefuelDataInicio')?.value;
    const dataFim = document.getElementById('addRefuelDataFim')?.value;
    if (dataInicio) data.dataInicio = dataInicio;
    if (dataFim) data.dataFim = dataFim;

    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/refuels`, {
            method: 'POST',
            body: JSON.stringify(data)
        });
        if (response.ok) {
            closeAddModal();
            await loadRefuels();
            showMessage('Abastecimento adicionado com sucesso!', 'success');
        } else {
            showAddError(await readFriendlyError(response, 'Erro ao criar registo'));
        }
    } catch (error) {
        showAddError(error, 'Erro ao criar registo');
    }
}

async function createInvoice() {
    if (!validateRequiredFields(['addRide'], 'addModal')) {
        return;
    }

    const data = {
        ride: document.getElementById('addRide').value,
        tipo_fatura: document.getElementById('addTipoFatura').value
    };

    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/invoices`, {
            method: 'POST',
            body: JSON.stringify(data)
        });
        if (response.ok) {
            closeAddModal();
            await loadInvoices();
            showMessage('Fatura gerada com sucesso!', 'success');
        } else {
            showAddError(await readFriendlyError(response, 'Erro ao criar registo'));
        }
    } catch (error) {
        showAddError(error, 'Erro ao criar registo');
    }
}

// ==================== MULTI-ROLE BADGES ====================

const USER_TYPE_LABELS = {
  Admin:     { label: 'Admin',      css: 'status-accepted' },
  Driver:    { label: 'Motorista',  css: 'status-ongoing' },
  Passenger: { label: 'Passageiro', css: 'status-completed' },
  Manager:   { label: 'Gestor',     css: 'status-pending' }
};

function getRolesForNif(nif) {
  const roles = [];
  if (driversData.some(d => d.nif === nif))    roles.push('Driver');
  if (passengersData.some(p => p.nif === nif)) roles.push('Passenger');
  if (adminsData.some(a => a.nif === nif))     roles.push('Admin');
  if (managersData.some(m => m.nif === nif))   roles.push('Manager');
  return roles;
}

function buildMultiRoleBadge(nif) {
  const roles = getRolesForNif(nif);
  const safeNif = escapeInlineJsString(nif);
  if (roles.length >= 4) {
    return ` <span class="badge-all-role" onclick="window.showRoleTooltip(event,'${safeNif}')">all-role</span>`;
  }
  if (roles.length === 3) {
    return ` <span class="badge-triple-role" onclick="window.showRoleTooltip(event,'${safeNif}')">triple-role</span>`;
  }
  if (roles.length === 2) {
    return ` <span class="badge-dual-role" onclick="window.showRoleTooltip(event,'${safeNif}')">dual-role</span>`;
  }
  return '';
}

async function fetchAllRoleData(excludeKey) {
  const fetches = {};
  if (excludeKey !== 'drivers'    && driversData.length === 0)    fetches.drivers    = authenticatedFetch(`${API_BASE_URL}/drivers`);
  if (excludeKey !== 'passengers' && passengersData.length === 0) fetches.passengers = authenticatedFetch(`${API_BASE_URL}/passengers`);
  if (excludeKey !== 'admins'     && adminsData.length === 0)     fetches.admins     = authenticatedFetch(`${API_BASE_URL}/admins`);
  if (excludeKey !== 'managers'   && managersData.length === 0)   fetches.managers   = authenticatedFetch(`${API_BASE_URL}/managers`);
  if (Object.keys(fetches).length === 0) return;
  const results = await Promise.all(Object.values(fetches));
  const keys = Object.keys(fetches);
  for (let i = 0; i < keys.length; i++) {
    const data = await results[i].json();
    if (keys[i] === 'drivers')    driversData    = sortByNewest(data, ['createdAt', 'dataCriacao']);
    if (keys[i] === 'passengers') passengersData = sortByNewest(data, ['createdAt', 'dataCriacao']);
    if (keys[i] === 'admins')     adminsData     = sortByNewest(data, ['createdAt', 'dataCriacao']);
    if (keys[i] === 'managers')   managersData   = sortByNewest(data, ['createdAt', 'dataCriacao']);
  }
}

function showRoleTooltip(event, nif) {
  event.stopPropagation();
  document.querySelector('.role-tooltip')?.remove();

  const roles = getRolesForNif(nif);
  if (roles.length === 0) return;

  const tooltip = document.createElement('div');
  tooltip.className = 'role-tooltip';
  tooltip.innerHTML = roles
    .map(r => {
      const info = USER_TYPE_LABELS[r] || { label: r, css: '' };
      return `<span class="status-pill ${safeStatusClass(info.css, '')}">${safeText(info.label)}</span>`;
    })
    .join('');

  document.body.appendChild(tooltip);

  const rect = event.target.getBoundingClientRect();
  tooltip.style.top  = `${rect.bottom + 6}px`;
  tooltip.style.left = `${rect.left}px`;

  const dismiss = () => { tooltip.remove(); document.removeEventListener('click', dismiss); };
  setTimeout(() => document.addEventListener('click', dismiss), 0);
}

// ==================== USERS ====================

let usersData = [];

async function loadUsers() {
  try {
    usersData = await (await authenticatedFetch(`${API_BASE_URL}/users`)).json();
    await fetchAllRoleData(null);
    renderUsers();
  } catch (error) {
    document.getElementById('usersBody').innerHTML = '<tr><td colspan="6" class="error">Erro ao carregar registos</td></tr>';
  }
}

function renderUsers() {
  const searchTerm = document.getElementById('userSearch')?.value.toLowerCase() || '';

  // Agrupa todos os documentos pelo NIF (uma linha por pessoa real)
  const byNif = {};
  usersData.forEach(u => {
    if (!byNif[u.nif]) byNif[u.nif] = [];
    byNif[u.nif].push(u);
  });

  const filteredGroups = Object.entries(byNif).filter(([nif, entries]) =>
    entries.some(u => u.nome?.toLowerCase().includes(searchTerm) || nif.includes(searchTerm))
  );

  const tbody = document.getElementById('usersBody');
  if (filteredGroups.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Nenhum utilizador encontrado</td></tr>';
    return;
  }

  tbody.innerHTML = filteredGroups.map(([nif, entries]) => {
    const first = entries[0];

    const typePills = entries
      .map(u => USER_TYPE_LABELS[u.__t] || { label: u.__t || '-', css: '' })
      .map(r => `<span class="status-pill ${safeStatusClass(r.css, '')}">${safeText(r.label)}</span>`)
      .join(' ');

    const roleBadge = buildMultiRoleBadge(nif);
    const selfBadge = buildSelfBadge(nif);

    const email = (entries.find(u => u.__t === 'Passenger') || entries.find(u => u.__t === 'Admin') || entries.find(u => u.__t === 'Manager') || first).email || '-';

    return `
      <tr>
        <td>${safeText(first.nome)}${roleBadge}${selfBadge}</td>
        <td>${safeText(nif)}</td>
        <td>${typePills}</td>
        <td>${safeText(first.genero)}</td>
        <td>${safeText(email)}</td>
        <td>${escapeHtml(formatDateTime(first.dataCriacao || first.createdAt))}</td>
      </tr>`;
  }).join('');
}

function filterUsers() { renderUsers(); }

// ==================== MANAGERS ====================

async function loadManagers() {
    try {
        managersData = sortByNewest(await (await authenticatedFetch(`${API_BASE_URL}/managers`)).json(), ['createdAt', 'dataCriacao']);
        await fetchAllRoleData('managers');
        renderManagers();
    } catch (error) {
        document.getElementById('managersBody').innerHTML = '<tr><td colspan="6" class="error">Erro ao carregar registos</td></tr>';
    }
}

function renderManagers() {
    const tbody = document.getElementById('managersBody');
    if (managersData.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Nenhum gestor encontrado</td></tr>';
        return;
    }

    const currentInfo = getCurrentSessionInfo();

    tbody.innerHTML = managersData.map(manager => {
        const isSelf = currentInfo.nif && manager.nif === currentInfo.nif;
        const managerId = escapeInlineJsString(manager._id);
        const deleteBtn = isSelf
            ? `<button class="btn-danger" disabled title="Nao pode eliminar a sua propria conta">🗑️</button>`
            : `<button class="btn-danger" onclick="window.deleteManager('${managerId}')">🗑️</button>`;
        const nameCell = `${safeText(manager.nome)}${buildMultiRoleBadge(manager.nif)}${isSelf ? ' <span class="badge-self">eu</span>' : ''}`;
        return `
        <tr>
            <td>${nameCell}</td>
            <td>${safeText(manager.nif)}</td>
            <td>${safeText(manager.genero)}</td>
            <td>${safeText(manager.email)}</td>
            <td>${escapeHtml(formatDateTime(manager.dataCriacao || manager.createdAt))}</td>
            <td>${deleteBtn}</td>
        </tr>`;
    }).join('');
}

function showAddManagerModal() {
    showAddModal('Adicionar Gestor', `
        <div class="form-group">
            <label>Nome *</label>
            <input type="text" id="addNome" required>
        </div>
        <div class="form-group">
            <label>NIF *</label>
            <input type="text" id="addNif" inputmode="numeric" minlength="9" maxlength="9" pattern="[0-9]{9}" required>
        </div>
        <div class="form-group">
            <label>Email *</label>
            <input type="email" id="addEmail" required>
        </div>
        <div class="form-group">
            <label>Género</label>
            <select id="addGenero">
                <option value="">Selecionar</option>
                <option value="masculino">Masculino</option>
                <option value="feminino">Feminino</option>
            </select>
        </div>
        <div class="form-group">
            <label>Password *</label>
            <input type="password" id="addPassword" required>
        </div>
        <button type="button" class="btn-submit" data-action="createManager">Guardar</button>
    `);
}

async function createManager() {
    if (!validateRequiredFields(['addNome', 'addNif', 'addEmail', 'addPassword'], 'addModal')) {
        return;
    }

    const nif = document.getElementById('addNif').value.trim();
    const email = document.getElementById('addEmail').value.trim();

    if (!isValidNif(nif)) {
        showAddError('O NIF deve ter exatamente 9 digitos e ser positivo');
        return;
    }

    if (!isValidEmail(email)) {
        showAddError('Email invalido');
        return;
    }

    const data = {
        nome: document.getElementById('addNome').value.trim(),
        nif,
        email,
        genero: document.getElementById('addGenero').value || undefined,
        password: document.getElementById('addPassword').value
    };

    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/managers`, {
            method: 'POST',
            body: JSON.stringify(data)
        });
        if (response.ok) {
            closeAddModal();
            await loadManagers();
            showMessage('Gestor adicionado com sucesso!', 'success');
        } else {
            showAddError(await readFriendlyError(response, 'Erro ao criar registo'));
        }
    } catch (error) {
        showAddError(error, 'Erro ao criar registo');
    }
}

async function deleteManager(id) {
    if (!confirm('Eliminar este gestor?')) return;
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/managers/${id}`, { method: 'DELETE' });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao remover registo'));
        }
        await loadManagers();
        showMessage('Gestor eliminado com sucesso', 'success');
    } catch (error) { showMessage(error, 'error'); }
}

// ==================== ADMINS ====================

let adminsData = [];

async function loadAdmins() {
    try {
        adminsData = sortByNewest(await (await authenticatedFetch(`${API_BASE_URL}/admins`)).json(), ['createdAt', 'dataCriacao']);
        await fetchAllRoleData('admins');
        renderAdmins();
    } catch (error) {
        document.getElementById('adminsBody').innerHTML = '<tr><td colspan="6" class="error">Erro ao carregar registos</td></tr>';
    }
}

function renderAdmins() {
    const tbody = document.getElementById('adminsBody');
    if (adminsData.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Nenhum administrador encontrado</td></tr>';
        return;
    }

    const currentInfo = getCurrentSessionInfo();

    tbody.innerHTML = adminsData.map(admin => {
        const isSelf = currentInfo.nif && admin.nif === currentInfo.nif;
        const adminId = escapeInlineJsString(admin._id);
        const deleteBtn = isSelf
            ? `<button class="btn-danger" disabled title="Nao pode eliminar a sua propria conta">🗑️</button>`
            : `<button class="btn-danger" onclick="window.deleteAdmin('${adminId}')">🗑️</button>`;
        const nameCell = `${safeText(admin.nome)}${buildMultiRoleBadge(admin.nif)}${isSelf ? ' <span class="badge-self">eu</span>' : ''}`;
        return `
        <tr>
            <td>${nameCell}</td>
            <td>${safeText(admin.nif)}</td>
            <td>${safeText(admin.genero)}</td>
            <td>${safeText(admin.email)}</td>
            <td>${escapeHtml(formatDateTime(admin.dataCriacao || admin.createdAt))}</td>
            <td>${deleteBtn}</td>
        </tr>`;
    }).join('');
}

function showAddAdminModal() {
    showAddModal('Adicionar Administrador', `
        <div class="form-group">
            <label>Nome *</label>
            <input type="text" id="addNome" required>
        </div>
        <div class="form-group">
            <label>NIF *</label>
            <input type="text" id="addNif" inputmode="numeric" minlength="9" maxlength="9" pattern="[0-9]{9}" required>
        </div>
        <div class="form-group">
            <label>Email *</label>
            <input type="email" id="addEmail" required>
        </div>
        <div class="form-group">
            <label>Género</label>
            <select id="addGenero">
                <option value="">Selecionar</option>
                <option value="masculino">Masculino</option>
                <option value="feminino">Feminino</option>
            </select>
        </div>
        <div class="form-group">
            <label>Password *</label>
            <input type="password" id="addPassword" required>
        </div>
        <button type="button" class="btn-submit" data-action="createAdmin">Guardar</button>
    `);
}

async function createAdmin() {
    if (!validateRequiredFields(['addNome', 'addNif', 'addEmail', 'addPassword'], 'addModal')) {
        return;
    }

    const nif = document.getElementById('addNif').value.trim();
    const email = document.getElementById('addEmail').value.trim();

    if (!isValidNif(nif)) {
        showAddError('O NIF deve ter exatamente 9 digitos e ser positivo');
        return;
    }

    if (!isValidEmail(email)) {
        showAddError('Email invalido');
        return;
    }

    const data = {
        nome: document.getElementById('addNome').value.trim(),
        nif,
        email,
        genero: document.getElementById('addGenero').value || undefined,
        password: document.getElementById('addPassword').value
    };

    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/admins`, {
            method: 'POST',
            body: JSON.stringify(data)
        });
        if (response.ok) {
            closeAddModal();
            await loadAdmins();
            showMessage('Administrador adicionado com sucesso!', 'success');
        } else {
            showAddError(await readFriendlyError(response, 'Erro ao criar registo'));
        }
    } catch (error) {
        showAddError(error, 'Erro ao criar registo');
    }
}

async function deleteAdmin(id) {
    if (!confirm('Eliminar este administrador?')) return;
    try {
        const response = await authenticatedFetch(`${API_BASE_URL}/admins/${id}`, { method: 'DELETE' });
        if (!response?.ok) {
            throw new Error(await readFriendlyError(response, 'Erro ao remover registo'));
        }
        await loadAdmins();
        showMessage('Administrador eliminado com sucesso', 'success');
    } catch (error) { showMessage(error, 'error'); }
}

// Modal controls for Add
function showAddModal(title, content, extraClass) {
    document.querySelectorAll('#addModal .modal-message').forEach((element) => element.remove());
    document.getElementById('addModalTitle').innerText = title;
    document.getElementById('addModalBody').innerHTML = content;
    const modalContent = document.querySelector('#addModal .modal-content');
    modalContent.dataset.extraClass = extraClass || '';
    if (extraClass) modalContent.classList.add(extraClass);
    document.getElementById('addModal').classList.add('active');
}

function closeAddModal() {
    const modalContent = document.querySelector('#addModal .modal-content');
    const extraClass = modalContent?.dataset.extraClass;
    if (extraClass) modalContent.classList.remove(extraClass);
    document.getElementById('addModal').classList.remove('active');
}

function handleConsoleAction(event) {
    const actionButton = event.target.closest('[data-action]');
    if (!actionButton) {
        return;
    }

    const actions = {
        runHealthCheck,
        runWriteTest,
        runReadTest,
        showAddDriverModal,
        showAddPassengerModal,
        showAddTaxiModal,
        showAddRideModal,
        showAddTurnModal,
        showAddRefuelModal,
        showAddInvoiceModal,
        showAddManagerModal,
        showAddAdminModal,
        closeModal,
        closeAddModal,
        createDriver,
        createPassenger,
        createTaxi,
        createRide,
        createTurn,
        createRefuel,
        createInvoice,
        createManager,
        createAdmin,
        saveDriver: () => saveDriver(actionButton.dataset.id),
        savePassenger: () => savePassenger(actionButton.dataset.id),
        saveTaxi: () => saveTaxi(actionButton.dataset.id)
    };

    const action = actions[actionButton.dataset.action];
    if (!action) {
        return;
    }

    event.preventDefault();
    Promise.resolve(action()).catch((error) => showMessage(error, 'error'));
}

// Navigation
document.addEventListener('DOMContentLoaded', () => {
    document.addEventListener('click', handleConsoleAction);
    document.getElementById('logoutButton')?.addEventListener('click', handleLogout);

    verifyConsoleAccess().then((hasAccess) => {
        if (!hasAccess) {
            return;
        }

        document.querySelectorAll('.nav-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
                document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
                tab.classList.add('active');
                const panelId = tab.dataset.panel;
                document.getElementById(panelId).classList.add('active');

                // Load data based on panel
                const loaders = {
                    dashboard: loadDashboard,
                    drivers: loadDrivers,
                    passengers: loadPassengers,
                    taxis: loadTaxis,
                    rides: loadRides,
                    turns: loadTurns,
                    refuels: loadRefuels,
                    invoices: loadInvoices,
                    managers: loadManagers,
                    admins: loadAdmins,
                    users: loadUsers
                };
                if (loaders[panelId]) loaders[panelId]();
            });
        });

        checkConnection();
    });
});

// Expose functions to global scope
window.getHealth = getHealth;
window.writeTest = writeTest;
window.readTest = readTest;
window.handleLogout = handleLogout;
window.runHealthCheck = runHealthCheck;
window.runWriteTest = runWriteTest;
window.runReadTest = runReadTest;
window.checkConnection = checkConnection;
window.loadDashboard = loadDashboard;
window.loadRecentRides = loadRecentRides;
window.loadDrivers = loadDrivers;
window.loadPassengers = loadPassengers;
window.loadTaxis = loadTaxis;
window.loadRides = loadRides;
window.loadTurns = loadTurns;
window.loadRefuels = loadRefuels;
window.loadInvoices = loadInvoices;
window.filterDrivers = filterDrivers;
window.filterPassengers = filterPassengers;
window.filterTaxis = filterTaxis;
window.deleteDriver = deleteDriver;
window.deletePassenger = deletePassenger;
window.deleteTaxi = deleteTaxi;
window.deleteRide = deleteRide;
window.deleteTurn = deleteTurn;
window.deleteRefuel = deleteRefuel;
window.deleteInvoice = deleteInvoice;
window.viewTaxiRefuelHistory = viewTaxiRefuelHistory;
window.payInvoice = payInvoice;
window.editDriver = editDriver;
window.editPassenger = editPassenger;
window.editTaxi = editTaxi;
window.saveDriver = saveDriver;
window.savePassenger = savePassenger;
window.saveTaxi = saveTaxi;
window.closeModal = closeModal;
window.showAddDriverModal = showAddDriverModal;
window.showAddPassengerModal = showAddPassengerModal;
window.showAddTaxiModal = showAddTaxiModal;
window.showAddRideModal = showAddRideModal;
window.showAddTurnModal = showAddTurnModal;
window.showTurnRidesModal = showTurnRidesModal;
window.showAddRefuelModal = showAddRefuelModal;
window.showAddInvoiceModal = showAddInvoiceModal;
window.createDriver = createDriver;
window.createPassenger = createPassenger;
window.createTaxi = createTaxi;
window.createRide = createRide;
window.createTurn = createTurn;
window.createRefuel = createRefuel;
window.createInvoice = createInvoice;
window.closeAddModal = closeAddModal;
window.loadUsers = loadUsers;
window.filterUsers = filterUsers;
window.showRoleTooltip = showRoleTooltip;
window.loadAdmins = loadAdmins;
window.showAddAdminModal = showAddAdminModal;
window.createAdmin = createAdmin;
window.deleteAdmin = deleteAdmin;
window.loadManagers = loadManagers;
window.showAddManagerModal = showAddManagerModal;
window.createManager = createManager;
window.deleteManager = deleteManager;

if (window.WsClient) {
  WsClient.connect();
  WsClient.on('ride:created', () => { loadRides(); loadDashboard(); });
  WsClient.on('ride:updated', () => { loadRides(); loadDashboard(); });
}
