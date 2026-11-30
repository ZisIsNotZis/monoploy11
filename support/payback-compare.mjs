// Usage: node support/payback-compare.mjs <reference-payback.json> <candidate-payback.json>
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';

const normalizeText = text => text.replace(/\s+/g, ' ').trim();
const hasText = value => typeof value === 'string' && normalizeText(value).length > 0;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Only the observed route and outcome are compared. Coordinates are CSS pixels and can
// drift with viewport, wrapping or browser versions without changing what was touched.
function semanticReceipt(receipt, label) {
  const require = (condition, field, expected) => {
    if (!condition) throw new Error(`${label}: ${field} ${expected}`);
  };
  require(isRecord(receipt), 'receipt', 'must be an object');
  require(!Object.hasOwn(receipt, 'failure'), 'receipt', `records a failed run: ${JSON.stringify(receipt.failure)}`);
  require(Array.isArray(receipt.errors) && receipt.errors.length === 0, 'errors', `must be empty, got ${JSON.stringify(receipt.errors)}`);
  require(hasText(receipt.entry), 'entry', 'must be a nonempty path');
  const { setup, paid, table, taps } = receipt;
  require(Number.isInteger(setup?.seed), 'setup.seed', 'must be an integer');
  require(hasText(setup?.opening), 'setup.opening', 'must be nonempty');
  require(hasText(setup?.style), 'setup.style', 'must be nonempty');
  require(hasText(receipt.free), 'free', 'must record the free renovation target');
  require(Number.isInteger(paid?.day) && paid.day > 0, 'paid.day', 'must be a positive integer');
  require(hasText(paid?.title), 'paid.title', 'must be nonempty');
  require(hasText(receipt.result), 'result', 'must record the settlement headline');
  require(table?.open === true, 'table.open', 'must be true');
  require(hasText(table?.summary), 'table.summary', 'must be nonempty');
  require(Array.isArray(table?.rows) && table.rows.length > 0, 'table.rows', 'must contain settlement rows');
  require(Array.isArray(taps) && taps.length > 0, 'taps', 'must contain the ordered touches');

  return {
    entry: receipt.entry,
    setup: { seed: setup.seed, opening: setup.opening, style: setup.style },
    taps: taps.map((tap, i) => {
      require(hasText(tap?.selector), `taps[${i}].selector`, 'must be nonempty');
      // A radio input can have no own text; the selector still identifies the choice.
      require(typeof tap.text === 'string', `taps[${i}].text`, 'must be a string');
      return { selector: tap.selector, text: normalizeText(tap.text) };
    }),
    free: normalizeText(receipt.free),
    paid: { day: paid.day, title: normalizeText(paid.title) },
    result: normalizeText(receipt.result),
    table: { open: true, summary: normalizeText(table.summary), rows: table.rows.map((row, i) => {
      require(hasText(row), `table.rows[${i}]`, 'must be nonempty');
      return normalizeText(row);
    }) },
  };
}

function recordDifferences(expected, actual, differences, field = '') {
  if (Array.isArray(expected)) {
    if (expected.length !== actual.length) differences.push({ field: `${field}.length`, expected: expected.length, actual: actual.length });
    expected.slice(0, actual.length).forEach((value, index) => recordDifferences(value, actual[index], differences, `${field}[${index}]`));
  } else if (isRecord(expected)) {
    for (const key of Object.keys(expected)) recordDifferences(expected[key], actual[key], differences, field ? `${field}.${key}` : key);
  } else if (expected !== actual) differences.push({ field, expected, actual });
}

// Malformed or unsuccessful receipts throw with an input role and field; two failed
// runs are not a successful match. A valid comparison returns semantic and layout diffs.
export function comparePaybackReceipts(reference, candidate) {
  const expected = semanticReceipt(reference, 'reference');
  const actual = semanticReceipt(candidate, 'candidate');
  const differences = [];
  recordDifferences(expected, actual, differences);
  // Coordinates would be misleading if the trace no longer aligned by control.
  const sameRoute = isDeepStrictEqual(expected.taps.map(tap => tap.selector), actual.taps.map(tap => tap.selector));
  const geometry = sameRoute ? reference.taps.flatMap(({ selector, x, y }, i) => {
    const other = candidate.taps[i];
    return x === other.x && y === other.y ? [] : [{ touch: i + 1, selector, expected: [x, y], actual: [other.x, other.y] }];
  }) : null;
  return { equal: differences.length === 0, differences, geometry, touches: actual.taps.length };
}

function loadReceipt(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`${path}: ${error.message}`);
  }
}

function main(args) {
  if (args.length !== 2) {
    console.error('Usage: node support/payback-compare.mjs <reference-payback.json> <candidate-payback.json>');
    return 2;
  }
  try {
    const report = comparePaybackReceipts(...args.map(loadReceipt));
    if (report.equal) console.log(`PASS ${report.touches} touches: route and settlement match`);
    else {
      console.error(`FAIL ${report.differences.length} semantic difference(s)`);
      for (const { field, expected, actual } of report.differences.slice(0, 5)) {
        console.error(`  ${field}: expected ${JSON.stringify(expected)}; got ${JSON.stringify(actual)}`);
      }
      if (report.differences.length > 5) console.error('  (only first 5 shown)');
    }
    if (report.geometry === null) console.log('Geometry (diagnostic only): not compared because the selector sequence differs');
    else {
      console.log(`Geometry (diagnostic only): ${report.geometry.length} touch(es) differ`);
      for (const { touch, selector, expected, actual } of report.geometry.slice(0, 5)) {
        console.log(`  tap ${touch} ${selector}: ${JSON.stringify(expected)} → ${JSON.stringify(actual)}`);
      }
      if (report.geometry.length > 5) console.log('  (only first 5 shown)');
    }
    return report.equal ? 0 : 1;
  } catch (error) {
    console.error(`ERROR ${error.message}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
