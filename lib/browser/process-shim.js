const t0 = Date.now();
export const process = { env: {}, uptime: () => (Date.now() - t0) / 1000, memoryUsage: () => ({ rss: 0 }) };
