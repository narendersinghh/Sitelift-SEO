const fs = require('fs');
let code = fs.readFileSync('src/services/phpZipGenerator.ts', 'utf8');
code = code.replace(
  'return raw ? JSON.parse(raw) : defaultData;',
  'return raw ? Object.assign({}, defaultData, JSON.parse(raw)) : defaultData;'
);
fs.writeFileSync('src/services/phpZipGenerator.ts', code);
