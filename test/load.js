// GAS と同じく、複数のファイルを 1 つのグローバル文脈に読み込む。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(files) {
  const ctx = vm.createContext({});
  for (const f of files) {
    const file = path.join(__dirname, '..', 'src', f);
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  }
  return ctx;
}

module.exports = { load };
