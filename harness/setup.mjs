// Setup on a new machine: copy the example config and data dictionary into place.
// Never overwrites; a file that already exists is kept as it is. The copies are
// gitignored, so company settings, definitions and results stay on this machine.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib/config.mjs';

const pairs = [
  ['config/workflow.config.example.json', 'config/workflow.config.json'],
  ['config/internal-terms.example.txt', 'config/internal-terms.txt'],
  ...readdirSync(join(ROOT, 'config', 'dictionary.example'))
    .map((f) => [`config/dictionary.example/${f}`, `config/dictionary/${f}`]),
];

mkdirSync(join(ROOT, 'config', 'dictionary'), { recursive: true });
for (const [from, to] of pairs) {
  if (existsSync(join(ROOT, to))) {
    console.log(`Kept     ${to}`);
    continue;
  }
  copyFileSync(join(ROOT, from), join(ROOT, to));
  console.log(`Created  ${to}`);
}
console.log('Next     fill the placeholders listed in README.md, then run npm run check-config');
