const esbuild = require('esbuild');

esbuild.build({
  entryPoints: [
    'src/popup.js',
    'src/content.js',
    'src/background.js',
    'src/utils.js',
    'src/livekit-client.js',
    'src/hotstar-adapter.js',
    'src/hotstar-page-inject.js'
  ],
  bundle: true,
  outdir: 'dist',
  minify: false,
  sourcemap: true,
  define: { 'process.env.NODE_ENV': '"production"' }
}).then(() => console.log("Build success"))
  .catch(e => { console.error(e); process.exit(1); });
