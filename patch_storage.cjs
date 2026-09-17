const fs = require('fs');

const path = 'src/services/storage.ts';
let content = fs.readFileSync(path, 'utf8');

const insertAfterPageMetrics = `
  public savePageMetricsList(newMetrics: PageMetricDaily[]): void {
    const all = this.get<PageMetricDaily[]>(STORAGE_KEYS.PAGE_METRICS, []);
    all.push(...newMetrics);
    this.set(STORAGE_KEYS.PAGE_METRICS, all);
  }
`;

content = content.replace(
  /public getPageMetrics\(.*?\{[\s\S]*?return metrics;\n  \}/,
  match => match + insertAfterPageMetrics
);

const insertAfterGscMetrics = `
  public saveGscMetricsList(newMetrics: GscQueryMetricDaily[]): void {
    const all = this.get<GscQueryMetricDaily[]>(STORAGE_KEYS.GSC_METRICS, []);
    all.push(...newMetrics);
    this.set(STORAGE_KEYS.GSC_METRICS, all);
  }
`;

content = content.replace(
  /public getGscMetrics\(.*?\{[\s\S]*?return metrics;\n  \}/,
  match => match + insertAfterGscMetrics
);

fs.writeFileSync(path, content, 'utf8');
