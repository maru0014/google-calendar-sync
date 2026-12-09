// GAS と同じく、複数のファイルを 1 つのグローバル文脈に読み込む。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/**
 * 返す値から、関数宣言に加えてトップレベルの const・let も読める。
 * const・let はグローバルオブジェクトのプロパティにならないため、名前で評価して取り出す。
 */
function load(files) {
  const ctx = vm.createContext({});
  for (const f of files) {
    const file = path.join(__dirname, '..', 'src', f);
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  }
  return new Proxy(ctx, {
    get(target, key) {
      if (key in target || typeof key !== 'string' || !/^[A-Za-z_$][\w$]*$/.test(key)) return target[key];
      try {
        return vm.runInContext(key, ctx);
      } catch (_) {
        return undefined;
      }
    },
  });
}

module.exports = { load };
