const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.join(__dirname, '..', '..', '..');
const consolaPath = path.join(repoRoot, 'lb', 'frontend', 'js', 'consola.js');
const consolaNginxPath = path.join(repoRoot, 'lb', 'frontend-nginx', 'frontend', 'js', 'consola.js');

const consolaSource = fs.readFileSync(consolaPath, 'utf8');

test('[US-14 SEC.01] consola define helper de escape HTML para dados da API', () => {
    assert.match(consolaSource, /function escapeHtml\(value\)/);
    assert.match(consolaSource, /&amp;/);
    assert.match(consolaSource, /&lt;/);
    assert.match(consolaSource, /&quot;/);
    assert.match(consolaSource, /&#39;/);
});

test('[US-14 SEC.01] payload HTML malicioso e escapado como texto', () => {
    const helperSource = consolaSource.match(/const HTML_ESCAPE_MAP = \{[\s\S]*?function escapeHtml\(value\) \{[\s\S]*?\n\}/)?.[0];
    assert.ok(helperSource, 'escapeHtml helper not found');

    const escapeHtml = Function(`${helperSource}; return escapeHtml;`)();
    const payload = `<img src=x onerror=alert(1)>"'&`;

    assert.equal(
        escapeHtml(payload),
        '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'
    );
});

test('[US-14 SEC.01] renderizadores da consola escapam campos persistidos vindos da API', () => {
    const dangerousPatterns = [
        /\$\{driver\.nome \|\| '-'\}/,
        /\$\{passenger\.nome \|\| '-'\}/,
        /\$\{ride\.driver\?\.nome \|\| '-'\}/,
        /\$\{turn\.driver\?\.nome \|\| turn\.driver \|\| '-'\}/,
        /\$\{refuel\.tipo_combustivel \|\| '-'\}/,
        /\$\{invoice\.numero_fatura \|\| '-'\}/,
        /\$\{first\.nome \|\| '-'\}/,
        /\$\{manager\.nome \|\| '-'\}/,
        /\$\{admin\.nome \|\| '-'\}/
    ];

    dangerousPatterns.forEach((pattern) => {
        assert.doesNotMatch(consolaSource, pattern);
    });

    assert.match(consolaSource, /safeText\(driver\.nome\)/);
    assert.match(consolaSource, /safeText\(passenger\.nome\)/);
    assert.match(consolaSource, /safeText\(taxi\.matricula\)/);
    assert.match(consolaSource, /escapeHtml\(formatLocation\(ride\.origin\)\)/);
    assert.match(consolaSource, /escapeAttr\(turn\._id\)/);
});

test('[US-14 SEC.01] copia frontend-nginx mantem fix XSS sincronizado', () => {
    const consolaNginxSource = fs.readFileSync(consolaNginxPath, 'utf8');
    assert.equal(consolaNginxSource, consolaSource);
});
