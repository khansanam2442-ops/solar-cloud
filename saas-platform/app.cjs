const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const rootDir = __dirname;
const distServer = path.join(rootDir, 'dist', 'server.cjs');
const distIndex = path.join(rootDir, 'dist', 'index.html');

if (!fs.existsSync(distServer) || !fs.existsSync(distIndex)) {
  console.log('[SaaS Startup] Production dist artifacts missing. Running npm run build...');
  execSync('npm run build', { cwd: rootDir, stdio: 'inherit' });
}

require(distServer);
