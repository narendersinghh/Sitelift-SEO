const fs = require('fs');
const path = 'src/components/ConnectionsView.tsx';
let content = fs.readFileSync(path, 'utf8');

content = content.replace(
  /storage\.saveGaConnection\(updated\);/,
  "storage.saveGaConnection(updated);\n    seedInitialDataForWebsite(website.id, 'ga4');"
);

content = content.replace(
  /storage\.saveGscConnection\(updated\);/,
  "storage.saveGscConnection(updated);\n    seedInitialDataForWebsite(website.id, 'gsc');"
);

fs.writeFileSync(path, content, 'utf8');
