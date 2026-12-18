// Gate de documentação: PRD, contratos e arquivo de estado precisam estar coerentes entre si.
// Roda no container (cwd = raiz do repositório).
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const errors = [];
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(root, p));

const prd = read('docs/PRD.md');
const state = JSON.parse(read('state/project-state.json'));
const featureIds = Object.keys(state.features);
const criteriaPart = prd.split('## 7.')[0]; // critérios e cross-feature, sem a matriz final

// R01..R13 citadas em algum critério
for (let i = 1; i <= 13; i++) {
  const id = `R${String(i).padStart(2, '0')}`;
  if (!new RegExp(`\\b${id}\\b`).test(criteriaPart)) errors.push(`PRD: ${id} não é citada em nenhum critério`);
}

// >= 5 features e pelo menos uma wave com 2 ou mais
if (featureIds.length < 5) errors.push(`estado: só ${featureIds.length} features (mínimo 5)`);
const waves = {};
for (const id of featureIds) waves[state.features[id].wave] = (waves[state.features[id].wave] ?? 0) + 1;
if (!Object.values(waves).some((n) => n >= 2)) errors.push('estado: nenhuma wave com 2 ou mais features');
if (!/## 6\. Fora de escopo/.test(prd)) errors.push('PRD: falta a seção de fora de escopo');

const featureDirs = exists('features')
  ? fs.readdirSync(path.join(root, 'features'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  : [];
const contracts = {};
const validStatus = new Set(['pending', 'in_progress', 'in_review', 'done']);

for (const id of featureIds) {
  const dir = featureDirs.find((d) => d.startsWith(`${id}-`));
  if (!dir) {
    errors.push(`${id}: pasta features/${id}-* não existe`);
    continue;
  }
  for (const f of ['spec.md', 'plan.md', 'contract.md']) {
    if (!exists(`features/${dir}/${f}`)) errors.push(`${id}: falta features/${dir}/${f}`);
  }
  if (exists(`features/${dir}/contract.md`)) contracts[id] = read(`features/${dir}/contract.md`);

  // cada critério F0X-An do PRD aparece no contrato da própria feature
  const criteria = new Set(prd.match(new RegExp(`\\b${id}-A\\d+\\b`, 'g')) ?? []);
  if (criteria.size === 0) errors.push(`${id}: o PRD não tem critérios ${id}-A*`);
  for (const c of criteria) {
    if (contracts[id] && !contracts[id].includes(c)) errors.push(`${id}: o contrato não mapeia o critério ${c}`);
  }

  // estado
  const entry = state.features[id];
  if (!validStatus.has(entry.status)) errors.push(`${id}: status inválido "${entry.status}"`);
  if (entry.status === 'done' && !entry.latestReport) errors.push(`${id}: "done" sem latestReport`);
  if (entry.latestReport) {
    if (!exists(entry.latestReport)) errors.push(`${id}: latestReport não existe: ${entry.latestReport}`);
    if (!/\/evals\/\d{4}-\d{2}-\d{2}T\d{4}-[0-9a-f]{7}\.md$/.test(entry.latestReport)) {
      errors.push(`${id}: nome do relatório fora do padrão AAAA-MM-DDTHHMM-<sha7>.md: ${entry.latestReport}`);
    }
  }
}

// cada critério cross-feature do PRD aparece em pelo menos um contrato
const allContracts = Object.values(contracts).join('\n');
for (const xc of new Set(prd.match(/\bXC-\d{2}\b/g) ?? [])) {
  if (!allContracts.includes(xc)) errors.push(`${xc}: não aparece em nenhum contrato`);
}

if (errors.length) {
  console.error(`check-docs: ${errors.length} problema(s)`);
  for (const e of errors) console.error(` - ${e}`);
  process.exit(1);
}
console.log(`check-docs: OK (${featureIds.length} features, ${Object.keys(waves).length} waves)`);
