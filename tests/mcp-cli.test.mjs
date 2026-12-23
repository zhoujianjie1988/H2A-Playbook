import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MCP_SERVER = path.join(ROOT, 'mcp', 'server.mjs');
const EXP_CLI = path.join(ROOT, 'bin', 'exp-cli.mjs');
const CARD_CLI = path.join(ROOT, 'bin', 'render-card.mjs');

function mkTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runMcpSession(requests, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MCP_SERVER], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c.toString('utf8')));
    child.stderr.on('data', (c) => (stderr += c.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0 && code !== null) {
        reject(new Error(`MCP exited ${code}: ${stderr}`));
        return;
      }
      const msgs = stdout
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      resolve(msgs);
    });
    for (const r of requests) child.stdin.write(JSON.stringify(r) + '\n');
    child.stdin.end();
  });
}

test('MCP server exposes 6 tools and executes list/get/active/commit/undo/render_card end-to-end', async () => {
  const expDir = mkTmp('h2a-mcp-exp-');
  const scratchDir = mkTmp('h2a-mcp-scratch-');
  try {
    const msgs = await runMcpSession(
      [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'exp_list', arguments: { dir: expDir } } },
        { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'exp_get', arguments: { dir: expDir, id: 'EXP-003' } } },
        { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'exp_active_context', arguments: { dir: expDir } } },
        { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'exp_commit', arguments: { dir: expDir, precheckOnly: true } } },
        { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'exp_render_card', arguments: { dir: expDir, mode: 'index', scratchDir } } },
        { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'exp_render_card', arguments: { dir: expDir, mode: 'index' } } },
      ],
      { ORCA_CHAT_SCRATCH_DIR: '' }
    );

    const byId = Object.fromEntries(msgs.map((m) => [m.id, m]));
    assert.equal(byId[1].result.serverInfo.name, 'h2a-playbook-mcp');
    const tools = byId[2].result.tools;
    assert.equal(tools.length, 6);
    assert.deepEqual(
      tools.map((t) => t.name),
      ['exp_list', 'exp_get', 'exp_active_context', 'exp_commit', 'exp_undo', 'exp_render_card']
    );

    const listRes = JSON.parse(byId[3].result.content[0].text);
    assert.equal(listRes.ok, true);
    assert.equal(listRes.cardCount, 3);
    assert.equal(listRes.tags.length, 6);

    const getRes = JSON.parse(byId[4].result.content[0].text);
    assert.equal(getRes.ok, true);
    assert.match(getRes.card.title, /H↔A/);

    const activeRes = JSON.parse(byId[5].result.content[0].text);
    assert.equal(activeRes.ok, true);
    assert.ok(activeRes.policyPath && fs.existsSync(activeRes.policyPath));

    const precheckRes = JSON.parse(byId[6].result.content[0].text);
    assert.equal(precheckRes.shouldRun, true);

    const cardRes = JSON.parse(byId[7].result.content[0].text);
    assert.equal(cardRes.ok, true);
    assert.ok(cardRes.byteLength < 512_000);
    assert.ok(fs.existsSync(cardRes.filePath));
    assert.match(cardRes.directive, /^::orca-visual\{file=/);

    const skipRes = JSON.parse(byId[8].result.content[0].text);
    assert.equal(skipRes.skipped, true);
    assert.equal(skipRes.code, 'NO_CHAT_SCRATCH_DIR');

    // Modify EXP-001, commit via MCP, and revert via exp_undo
    const exp1Path = path.join(expDir, 'cards', 'EXP-001_提需求与项目对齐五要素.md');
    fs.writeFileSync(exp1Path, `${fs.readFileSync(exp1Path, 'utf8')}\n- MCP_COMMIT_TEST\n`, 'utf8');
    const msgs2 = await runMcpSession([
      { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'exp_commit', arguments: { dir: expDir, message: 'test: append line' } } },
      { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'exp_undo', arguments: { dir: expDir } } },
    ]);
    const cRes = JSON.parse(msgs2[0].result.content[0].text);
    assert.equal(cRes.committed, true);
    const uRes = JSON.parse(msgs2[1].result.content[0].text);
    assert.equal(uRes.ok, true);
    assert.equal(fs.readFileSync(exp1Path, 'utf8').includes('MCP_COMMIT_TEST'), false);
  } finally {
    fs.rmSync(expDir, { recursive: true, force: true });
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
});

test('bin/exp-cli.mjs and bin/render-card.mjs work identically standalone', () => {
  const expDir = mkTmp('h2a-cli-exp-');
  const scratchDir = mkTmp('h2a-cli-scratch-');
  try {
    const initOut = JSON.parse(execFileSync(process.execPath, [EXP_CLI, 'init', '--dir', expDir], { encoding: 'utf8' }));
    assert.equal(initOut.ok, true);
    assert.equal(initOut.seeded, true);
    const cardOut = JSON.parse(
      execFileSync(process.execPath, [CARD_CLI, '--dir', expDir, '--mode', 'index', '--scratch-dir', scratchDir, '--json'], {
        encoding: 'utf8',
      })
    );
    assert.equal(cardOut.ok, true);
    assert.ok(fs.existsSync(cardOut.filePath));
    const cardHtml = fs.readFileSync(cardOut.filePath, 'utf8');
    assert.ok(cardHtml.includes('<details class="exp-card-fold"'));
    assert.ok(cardHtml.includes('@media (max-width: 430px)'));
    assert.equal(cardHtml.includes('富文本'), false);
  } finally {
    fs.rmSync(expDir, { recursive: true, force: true });
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
});
