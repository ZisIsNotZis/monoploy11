import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { comparePaybackReceipts } from '../support/payback-compare.mjs';

const baselinePath = process.env.PAYBACK_FROZEN_RECEIPT ?? fileURLToPath(new URL('../docs/evidence/receipt-4120-payback/payback.json', import.meta.url));
const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
const cliPath = fileURLToPath(new URL('../support/payback-compare.mjs', import.meta.url));
const cli = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

function variant(change) {
  const candidate = structuredClone(baseline);
  change(candidate);
  return candidate;
}

test('identical control sequence and outcome pass with coordinate and whitespace drift', () => {
  const candidate = variant(r => {
    r.taps[0].x += 3;
    r.taps[0].y -= 2;
    r.taps[1].text = ` ${r.taps[1].text}\n`;
    r.table.rows[0] = r.table.rows[0].replace(' 升到 ', '\n 升到  ');
  });
  const report = comparePaybackReceipts(baseline, candidate);
  assert.equal(report.equal, true);
  assert.deepEqual(report.differences, []);
  assert.deepEqual(report.geometry, [{
    touch: 1, selector: baseline.taps[0].selector,
    expected: [baseline.taps[0].x, baseline.taps[0].y],
    actual: [candidate.taps[0].x, candidate.taps[0].y],
  }]);
});

const routeIndex = baseline.taps.findIndex(tap => tap.selector.includes('[data-dir='));
for (const [name, field, change] of [
  ['entry path', 'entry', r => { r.entry = '/other'; }],
  ['seed', 'setup.seed', r => { r.setup.seed += 1; }],
  ['opening', 'setup.opening', r => { r.setup.opening = 'other'; }],
  ['style', 'setup.style', r => { r.setup.style = 'other'; }],
  ['direction despite unchanged final outcome', `taps[${routeIndex}].selector`, r => { r.taps[routeIndex].selector = '#choice button[data-dir="9,9"]'; }],
  ['tap order with unchanged count', 'taps[0].selector', r => { [r.taps[0], r.taps[1]] = [r.taps[1], r.taps[0]]; }],
  ['missing touch', 'taps.length', r => { r.taps.pop(); }],
  ['visible label even with the same selector', `taps[${routeIndex}].text`, r => { r.taps[routeIndex].text = '另一条路'; }],
  ['free renovation target', 'free', r => { r.free = '另一家店'; }],
  ['paid upgrade day', 'paid.day', r => { r.paid.day -= 1; }],
  ['paid upgrade title', 'paid.title', r => { r.paid.title = '另一项加盖'; }],
  ['settlement headline', 'result', r => { r.result = '没能正常收摊'; }],
  ['payback summary', 'table.summary', r => { r.table.summary = '付费 1 步，1 步回本'; }],
  ['paid payback row only', 'table.rows[1]', r => { r.table.rows[1] += '已回本'; }],
  ['settlement row order', 'table.rows[0]', r => { r.table.rows.reverse(); }],
]) {
  test(`reject changed ${name}`, () => {
    const report = comparePaybackReceipts(baseline, variant(change));
    assert.equal(report.equal, false);
    assert.ok(report.differences.some(diff => diff.field === field), JSON.stringify(report.differences));
  });
}

test('failed, errored or missing required outcome fields cannot be matches even if compared to themselves', () => {
  for (const [problem, change] of [
    [/records a failed run/, r => { r.failure = 'touch blocked'; }],
    [/errors must be empty/, r => { r.errors.push('console error'); }],
    [/errors must be empty/, r => { delete r.errors; }],
    [/table.open must be true/, r => { r.table.open = false; }],
    [/table.rows must contain settlement rows/, r => { r.table.rows = []; }],
    [/result must record the settlement headline/, r => { delete r.result; }],
  ]) {
    const incomplete = variant(change);
    assert.throws(() => comparePaybackReceipts(incomplete, incomplete), problem);
    assert.throws(() => comparePaybackReceipts(baseline, incomplete), problem);
  }
});

test('CLI distinguishes changed outcomes from invalid JSON', t => {
  const dir = mkdtempSync(join(tmpdir(), 'payback-compare-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const candidatePath = join(dir, 'candidate.json');
  writeFileSync(candidatePath, JSON.stringify(variant(r => { r.table.rows[1] += '已回本'; })));
  const changed = cli(baselinePath, candidatePath);
  assert.equal(changed.status, 1, changed.stderr);
  assert.match(changed.stderr, /FAIL 1 semantic difference.*\n\s+table\.rows\[1\]:/);
  writeFileSync(candidatePath, '{');
  const invalid = cli(baselinePath, candidatePath);
  assert.equal(invalid.status, 2, invalid.stderr);
  assert.match(invalid.stderr, /ERROR .*candidate\.json:/);
});

// The supervisor's external review artifact is deliberately not required in fresh checkouts.
const reviewedPath = process.env.PAYBACK_REVIEWED_RECEIPT;
test('actual frozen and supervisor touch receipts match except tap 1 geometry', {
  skip: !reviewedPath && 'Set PAYBACK_REVIEWED_RECEIPT and point PAYBACK_FROZEN_RECEIPT at the matching archived frozen run.',
}, () => {
  const reviewed = JSON.parse(readFileSync(reviewedPath, 'utf8'));
  const report = comparePaybackReceipts(baseline, reviewed);
  assert.equal(report.equal, true, JSON.stringify(report.differences));
  assert.equal(report.touches, 40);
  assert.deepEqual(report.geometry, [{
    touch: 1, selector: baseline.taps[0].selector,
    expected: [36, 374.515625], actual: [36, 372.515625],
  }]);
  const result = cli(baselinePath, reviewedPath);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS 40 touches/);
  assert.match(result.stdout, /Geometry \(diagnostic only\): 1 touch\(es\) differ/);
});
