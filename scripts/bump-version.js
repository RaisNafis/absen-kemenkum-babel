#!/usr/bin/env node
/**
 * Automated Version Bumping Utility for Absen Kemenkum Babel
 * Synchronizes semantic versioning across:
 * - package.json
 * - src-tauri/Cargo.toml
 * - src-tauri/tauri.conf.json
 * - src/js/config.js
 * - src/index.html
 * 
 * Usage:
 *   node scripts/bump-version.js <new-version>
 *   npm run bump <new-version>
 *   e.g.: npm run bump 1.0.3
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const rawArg = process.argv[2];

// 1. Baca versi saat ini dari package.json
const pkgPath = path.join(rootDir, 'package.json');
const pkgContent = fs.readFileSync(pkgPath, 'utf8');
const pkg = JSON.parse(pkgContent);
const currentVersion = pkg.version || '1.0.2';

if (!rawArg) {
  console.log(`\x1b[36mℹ Versi aplikasi saat ini:\x1b[0m \x1b[1m${currentVersion}\x1b[0m`);
  console.log('\x1b[33mCara penggunaan:\x1b[0m');
  console.log('  npm run bump <versi-baru>');
  console.log('  node scripts/bump-version.js <versi-baru>');
  console.log('Contoh:');
  console.log('  npm run bump 1.0.3\n');
  process.exit(0);
}

// 2. Bersihkan dan validasi input versi (semantic versioning: X.Y.Z)
const cleanVersion = rawArg.trim().replace(/^[vV]\.?/, '');
const versionRegex = /^\d+\.\d+\.\d+$/;

if (!versionRegex.test(cleanVersion)) {
  console.error(`\x1b[31m✖ Error: Format versi tidak valid: "${rawArg}"\x1b[0m`);
  console.error('Harap gunakan format semantic versioning standar (contoh: 1.0.3 atau 1.1.0).');
  process.exit(1);
}

if (cleanVersion === currentVersion) {
  console.log(`\x1b[33m⚠ Versi yang dimasukkan (${cleanVersion}) sama dengan versi saat ini. Tidak ada perubahan.\x1b[0m`);
  process.exit(0);
}

console.log(`\x1b[36m🚀 Memperbarui versi aplikasi:\x1b[0m \x1b[31m${currentVersion}\x1b[0m ➔ \x1b[32m\x1b[1m${cleanVersion}\x1b[0m\n`);

let updatedCount = 0;

// 1. Update package.json
try {
  pkg.version = cleanVersion;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  console.log(`  \x1b[32m✔\x1b[0m [package.json] versi diperbarui ke ${cleanVersion}`);
  updatedCount++;
} catch (err) {
  console.error(`  \x1b[31m✖\x1b[0m Gagal memperbarui package.json:`, err.message);
}

// 2. Update src-tauri/Cargo.toml
try {
  const cargoPath = path.join(rootDir, 'src-tauri', 'Cargo.toml');
  let cargoContent = fs.readFileSync(cargoPath, 'utf8');
  // Hanya ganti versi pada baris package
  const newCargoContent = cargoContent.replace(/^version\s*=\s*"[^"]+"/m, `version = "${cleanVersion}"`);
  if (newCargoContent !== cargoContent) {
    fs.writeFileSync(cargoPath, newCargoContent, 'utf8');
    console.log(`  \x1b[32m✔\x1b[0m [src-tauri/Cargo.toml] versi diperbarui ke ${cleanVersion}`);
    updatedCount++;
  } else {
    console.log(`  \x1b[33m⚠\x1b[0m [src-tauri/Cargo.toml] tidak ada perubahan baris versi.`);
  }
} catch (err) {
  console.error(`  \x1b[31m✖\x1b[0m Gagal memperbarui src-tauri/Cargo.toml:`, err.message);
}

// 3. Update src-tauri/tauri.conf.json
try {
  const tauriPath = path.join(rootDir, 'src-tauri', 'tauri.conf.json');
  let tauriContent = fs.readFileSync(tauriPath, 'utf8');
  const tauriObj = JSON.parse(tauriContent);
  tauriObj.version = cleanVersion;
  fs.writeFileSync(tauriPath, JSON.stringify(tauriObj, null, 2) + '\n', 'utf8');
  console.log(`  \x1b[32m✔\x1b[0m [src-tauri/tauri.conf.json] versi diperbarui ke ${cleanVersion}`);
  updatedCount++;
} catch (err) {
  console.error(`  \x1b[31m✖\x1b[0m Gagal memperbarui src-tauri/tauri.conf.json:`, err.message);
}

// 4. Update src/js/config.js
try {
  const configPath = path.join(rootDir, 'src', 'js', 'config.js');
  let configContent = fs.readFileSync(configPath, 'utf8');
  // Ganti fallback default version string
  const newConfigContent = configContent.replace(
    /: '(?:\d+\.\d+\.\d+)';/g,
    `: '${cleanVersion}';`
  );
  if (newConfigContent !== configContent) {
    fs.writeFileSync(configPath, newConfigContent, 'utf8');
    console.log(`  \x1b[32m✔\x1b[0m [src/js/config.js] versi diperbarui ke ${cleanVersion}`);
    updatedCount++;
  } else {
    console.log(`  \x1b[33m⚠\x1b[0m [src/js/config.js] tidak ada perubahan pola versi.`);
  }
} catch (err) {
  console.error(`  \x1b[31m✖\x1b[0m Gagal memperbarui src/js/config.js:`, err.message);
}

// 5. Update src/index.html
try {
  const htmlPath = path.join(rootDir, 'src', 'index.html');
  let htmlContent = fs.readFileSync(htmlPath, 'utf8');
  // Ganti seluruh kemunculan versi di HTML (window.APP_VERSION, V.X.Y.Z, dsb)
  const escapedOld = currentVersion.replace(/\./g, '\\.');
  const oldRegex = new RegExp(`(V\\.?|version\\s*:\\s*|APP_VERSION\\s*\\|\\|\\s*['"]|window\\.APP_VERSION\\s*=\\s*['"])${escapedOld}`, 'g');
  const newHtmlContent = htmlContent.replace(oldRegex, `$1${cleanVersion}`);
  
  if (newHtmlContent !== htmlContent) {
    fs.writeFileSync(htmlPath, newHtmlContent, 'utf8');
    console.log(`  \x1b[32m✔\x1b[0m [src/index.html] versi diperbarui ke ${cleanVersion}`);
    updatedCount++;
  } else {
    console.log(`  \x1b[33m⚠\x1b[0m [src/index.html] tidak ada perubahan pola versi.`);
  }
} catch (err) {
  console.error(`  \x1b[31m✖\x1b[0m Gagal memperbarui src/index.html:`, err.message);
}

// 6. Update src/js/api.js (fallback mock)
try {
  const apiPath = path.join(rootDir, 'src', 'js', 'api.js');
  let apiContent = fs.readFileSync(apiPath, 'utf8');
  const escapedOld = currentVersion.replace(/\./g, '\\.');
  const apiRegex = new RegExp(`(current_version|latest_version):\\s*['"]${escapedOld}['"]`, 'g');
  const newApiContent = apiContent.replace(apiRegex, `$1: '${cleanVersion}'`);
  if (newApiContent !== apiContent) {
    fs.writeFileSync(apiPath, newApiContent, 'utf8');
    console.log(`  \x1b[32m✔\x1b[0m [src/js/api.js] fallback mock versi diperbarui ke ${cleanVersion}`);
    updatedCount++;
  }
} catch (err) {
  console.error(`  \x1b[31m✖\x1b[0m Gagal memperbarui src/js/api.js:`, err.message);
}

console.log(`\n\x1b[32m🎉 Berhasil menyinkronkan ${updatedCount} berkas ke versi V.${cleanVersion}!\x1b[0m`);
console.log('\x1b[36mLangkah selanjutnya untuk membuat installer:\x1b[0m');
console.log('  \x1b[1mnpm run build:tauri\x1b[0m\n');
