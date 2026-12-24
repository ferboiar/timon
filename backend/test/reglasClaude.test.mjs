// Reglas, skills, permisos y hook de Claude Code: sin deriva respecto a .cline/ (DC-95). No necesita base de datos.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIR_REGLAS = path.join(RAIZ, '.cline/rules');
const DIR_CLINERULES = path.join(RAIZ, '.clinerules');
const DIR_SKILLS = path.join(RAIZ, '.cline/skills');
const DIR_SKILLS_CLAUDE = path.join(RAIZ, '.claude/skills');
const RUTA_CLAUDE_MD = path.join(RAIZ, 'CLAUDE.md');
const RUTA_SETTINGS = path.join(RAIZ, '.claude/settings.json');
const RUTA_HOOK = path.join(RAIZ, '.claude/hooks/guardas.mjs');

const ENGRAM_LECTURA = [
    'mem_context',
    'mem_current_project',
    'mem_doctor',
    'mem_get_observation',
    'mem_list_projects',
    'mem_search',
    'mem_search_prompts',
    'mem_suggest_topic_key'
];

const ENGRAM_ESCRITURA = [
    'mem_capture_passive',
    'mem_compare',
    'mem_consolidate',
    'mem_judge',
    'mem_judge_many',
    'mem_pin',
    'mem_review',
    'mem_save',
    'mem_save_prompt',
    'mem_session_end',
    'mem_session_finalize',
    'mem_session_start',
    'mem_session_summary',
    'mem_unpin',
    'mem_update'
];

const listarMd = (dir) =>
    fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .sort();

test('CLAUDE.md importa cada regla de .cline/rules/ y .clinerules/ y todos los @imports existen', () => {
    const claudeMd = fs.readFileSync(RUTA_CLAUDE_MD, 'utf8');
    const imports = [...claudeMd.matchAll(/^@([^\s]+)$/gm)].map((m) => m[1]);

    assert.ok(imports.length > 0, 'CLAUDE.md no declara @imports');

    for (const rel of imports) {
        assert.ok(fs.existsSync(path.join(RAIZ, rel)), `falta el fichero importado ${rel}`);
    }

    const esperados = [
        ...listarMd(DIR_REGLAS).map((f) => `.cline/rules/${f}`),
        ...listarMd(DIR_CLINERULES).map((f) => `.clinerules/${f}`)
    ];

    for (const rel of esperados) {
        assert.ok(imports.includes(rel), `CLAUDE.md no importa ${rel}`);
    }
});

test('cada skill de .cline/skills/ tiene enlace simbólico en .claude/skills/ que resuelve a su SKILL.md', () => {
    const origen = fs
        .readdirSync(DIR_SKILLS, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort();
    const enlaces = fs.readdirSync(DIR_SKILLS_CLAUDE).sort();

    assert.deepEqual(enlaces, origen);

    for (const nombre of origen) {
        const rutaEnlace = path.join(DIR_SKILLS_CLAUDE, nombre);
        const rutaDestino = path.join(DIR_SKILLS, nombre);

        assert.ok(fs.lstatSync(rutaEnlace).isSymbolicLink(), `${nombre}: debe ser enlace simbólico`);
        assert.equal(fs.realpathSync(rutaEnlace), fs.realpathSync(rutaDestino), `${nombre}: destino inesperado`);
        assert.ok(fs.existsSync(path.join(rutaEnlace, 'SKILL.md')), `${nombre}: no resuelve a SKILL.md`);
    }
});

test('.claude/settings.json es JSON válido con memoria automática, conectores y plugins desactivados', () => {
    const settings = JSON.parse(fs.readFileSync(RUTA_SETTINGS, 'utf8'));

    assert.equal(settings.autoMemoryEnabled, false);
    assert.equal(settings.disableClaudeAiConnectors, true);
    assert.equal(settings.enabledPlugins?.['superpowers@anthropic-plugin-directory'], false);
    assert.equal(settings.enabledPlugins?.['frontend-design@anthropic-plugin-directory'], false);
});

test('permissions de .claude/settings.json permite las 8 lecturas de Engram y ninguna de las 15 escrituras', () => {
    const settings = JSON.parse(fs.readFileSync(RUTA_SETTINGS, 'utf8'));
    const allow = new Set(settings.permissions?.allow ?? []);
    const ask = new Set(settings.permissions?.ask ?? []);

    for (const tool of ENGRAM_LECTURA) {
        const nombre = `mcp__engram__${tool}`;

        assert.ok(allow.has(nombre), `falta lectura de Engram en allow: ${nombre}`);
    }

    for (const tool of ENGRAM_ESCRITURA) {
        const nombre = `mcp__engram__${tool}`;

        assert.ok(!allow.has(nombre), `escritura de Engram no debe estar en allow: ${nombre}`);
        assert.ok(ask.has(nombre), `escritura de Engram debe estar en ask: ${nombre}`);
    }
});

test('el hook .claude/hooks/guardas.mjs está registrado en settings.json y bloquea los comandos prohibidos', () => {
    const settings = JSON.parse(fs.readFileSync(RUTA_SETTINGS, 'utf8'));

    // Se invoca con node: no necesita el bit de ejecución, que git no registra con core.fileMode=false (S-15).
    assert.match(settings.hooks?.PreToolUse?.[0]?.hooks?.[0]?.command ?? '', /^node\s.*\/\.claude\/hooks\/guardas\.mjs"?$/);
    assert.ok(fs.existsSync(RUTA_HOOK), 'falta .claude/hooks/guardas.mjs');

    const ejecutarHook = (entrada, crudo = false) =>
        spawnSync(process.execPath, [RUTA_HOOK], {
            input: crudo ? entrada : JSON.stringify({ tool_input: { command: entrada } }),
            encoding: 'utf8'
        });

    assert.equal(ejecutarHook('git add -A').status, 2);
    assert.equal(ejecutarHook('git add .').status, 2);
    assert.equal(ejecutarHook('git status').status, 0);
    assert.equal(ejecutarHook('git push --force').status, 2);
    assert.equal(ejecutarHook('cat backend/src/db/.db_connection').status, 2);
    assert.equal(ejecutarHook('no-es-json', true).status, 2);
});
