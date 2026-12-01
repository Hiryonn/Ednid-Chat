// Copie les versions navigateur des bibliothèques dans renderer/vendor après "npm install" :
//   supabase-js     → renderer/vendor/supabase.js        (obligatoire)
//   livekit-client  → renderer/vendor/livekit-client.js  (relais vocal ; sans lui : pair-à-pair)
const fs = require('fs');
const path = require('path');

const outDir = path.join(__dirname, '..', 'renderer', 'vendor');
fs.mkdirSync(outDir, { recursive: true });

function copy(pkg, files, out, required) {
  // Certains paquets (livekit-client) n'exposent pas leur package.json : on regarde aussi node_modules
  let dir = null;
  try { dir = path.dirname(require.resolve(pkg + '/package.json')); } catch { /* exports fermés */ }
  if (!dir) {
    const guess = path.join(__dirname, '..', 'node_modules', ...pkg.split('/'));
    if (fs.existsSync(guess)) dir = guess;
  }
  if (!dir) {
    if (required) { console.error(pkg + ' : paquet introuvable'); process.exit(1); }
    console.warn(pkg + ' : paquet absent, ignoré');
    return;
  }
  const src = files.map(p => path.join(dir, p)).find(p => fs.existsSync(p));
  if (!src) {
    if (required) { console.error(pkg + ' : fichier navigateur introuvable dans', dir); process.exit(1); }
    console.warn(pkg + ' : fichier navigateur introuvable, ignoré');
    return;
  }
  fs.copyFileSync(src, path.join(outDir, out));
  console.log(pkg + ' copié dans renderer/vendor/' + out);
}

copy('@supabase/supabase-js', ['dist/umd/supabase.js', 'dist/umd/supabase.min.js'], 'supabase.js', true);
copy('livekit-client', ['dist/livekit-client.umd.js', 'dist/livekit-client.umd.min.js', 'dist/livekit-client.umd.cjs'], 'livekit-client.js', false);
