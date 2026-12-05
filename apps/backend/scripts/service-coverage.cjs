// Run from apps/backend after npm run test:cov.
// This attributes cumulative coverage to source dependencies, not runtime coverage
// isolated by microservice. Shared files count in each reachable service and once globally.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const base = path.resolve(__dirname, '..');
const src = path.join(base, 'src');
const report = JSON.parse(fs.readFileSync(path.join(base, 'coverage/coverage-summary.json'), 'utf8'));
const metrics = ['statements', 'branches', 'functions', 'lines'];
const coverage = new Map(Object.entries(report).filter(([k]) => k !== 'total')
  .map(([k, v]) => [path.resolve(base, k), v]));
const services = ['users', 'reviews', 'social', 'booklists', 'notifications'];
const config = ts.readConfigFile(path.join(base, 'tsconfig.json'), ts.sys.readFile);
if (config.error) throw new Error('Cannot read tsconfig.json');
const options = ts.parseJsonConfigFileContent(config.config, ts.sys, base).options;
function reachable(entry) {
  const seen = new Set();
  function visit(file) {
    file = path.resolve(file);
    if (!file.startsWith(src + path.sep) || file.endsWith('.d.ts') || seen.has(file)) return;
    seen.add(file);
    const source = fs.readFileSync(file, 'utf8');
    for (const imp of ts.preProcessFile(source, true, true).importedFiles) {
      const resolved = ts.resolveModuleName(imp.fileName, file, options, ts.sys).resolvedModule;
      if (resolved) visit(resolved.resolvedFileName);
      else if (imp.fileName.startsWith('.')) throw new Error(`Unresolved import ${imp.fileName} in ${file}`);
    }
  }
  visit(entry);
  return seen;
}
const graph = new Map(services.map(name => [name, reachable(path.join(src, 'apps', name, 'main.ts'))]));
const useCount = new Map();
for (const files of graph.values()) for (const file of files) useCount.set(file, (useCount.get(file) || 0) + 1);
const missing = [...useCount.keys()].filter(file => !coverage.has(file));
if (missing.length) {
  console.error('Reachable files missing from coverage summary:');
  for (const file of missing) console.error(path.relative(base, file));
  process.exitCode = 1;
}
function aggregate(files) {
  const row = { files: 0 };
  const totals = Object.fromEntries(metrics.map(m => [m, { covered: 0, total: 0 }]));
  for (const file of files) {
    const data = coverage.get(file);
    if (!data) continue;
    row.files++;
    for (const m of metrics) {
      totals[m].covered += data[m].covered;
      totals[m].total += data[m].total;
    }
  }
  for (const m of metrics) {
    const { covered, total } = totals[m];
    row[m] = total ? `${(100 * covered / total).toFixed(2)}% (${covered}/${total})` : 'n/a (0/0)';
  }
  return row;
}
const inclusive = {}, exclusive = {};
for (const [name, files] of graph) {
  inclusive[name] = aggregate(files);
  exclusive[name] = aggregate([...files].filter(f => useCount.get(f) === 1));
}
const shared = [...useCount.keys()].filter(f => useCount.get(f) > 1);
const unassigned = [...coverage.keys()].filter(f => !useCount.has(f));
console.log('Cumulative coverage attributed to each service, including shared dependencies:');
console.table(inclusive);
console.log('Exclusive source coverage (files reachable from only one service):');
console.table(exclusive);
console.log('Shared and unassigned source coverage:');
console.table({ shared: aggregate(shared), unassigned: aggregate(unassigned) });
console.log('Unassigned files:');
for (const f of unassigned) console.log(path.relative(base, f));
const result = { methodology: 'Static TypeScript import reachability from each main.ts; cumulative test coverage; not service-isolated; shared files overlap in inclusive rows.', inclusive, exclusive, shared: aggregate(shared), unassigned: aggregate(unassigned), missing: missing.map(f => path.relative(base, f)), filesByService: Object.fromEntries([...graph].map(([name, files]) => [name, [...files].map(f => path.relative(base, f)).sort()])), global: report.total };
fs.writeFileSync(path.join(base, 'coverage/service-coverage.json'), JSON.stringify(result, null, 2) + '\n');
