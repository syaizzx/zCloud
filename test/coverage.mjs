import { appendFileSync } from 'node:fs';
import { relative } from 'node:path';

// Node emits one summary per file, followed by the complete run.
export default async function* report(events) {
  let coverage, counts;
  for await (const { type, data } of events) {
    if (type === 'test:summary' && !data.file) counts = data.counts;
    if (type === 'test:coverage') coverage = data.summary;
  }
  if (!counts?.tests || !coverage) throw new Error('Missing test or coverage results');
  const lines = [
    '## Node.js tests and API branch coverage',
    '',
    `Passed **${counts.passed}/${counts.tests}** · failed **${counts.failed}** · skipped **${counts.skipped}** · cancelled **${counts.cancelled}** · TODO **${counts.todo}**`,
    '',
    '| Compiled module | Lines | Branches | Functions |',
    '| --- | ---: | ---: | ---: |',
  ];
  const missing = [];
  for (const name of ['billing-routes', 'billing-review', 'capacity', 'checkout', 'provisioning']) {
    const file = coverage.files.find(item =>
      relative(coverage.workingDirectory, item.path) === `apps/api/dist/lib/${name}.js`);
    if (!file?.coveredBranchCount) {
      missing.push(name);
      lines.push(`| ${name} | — | No executed branches | — |`);
      continue;
    }
    const branches = `${file.coveredBranchCount}/${file.totalBranchCount} (${file.coveredBranchPercent.toFixed(2)}%)`;
    lines.push(`| ${name} | ${file.coveredLinePercent.toFixed(2)}% | ${branches} | ${file.coveredFunctionPercent.toFixed(2)}% |`);
  }
  const markdown = lines.join('\n') + '\n';
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  yield markdown;
  if (counts.skipped || counts.todo || missing.length) process.exitCode = 1;
}
