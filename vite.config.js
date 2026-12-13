// Relative base: the same build is served from GitHub Pages (/standin-cam/) and from inside the APK (/).
export default { base: './', worker: { format: 'es' }, build: { target: 'es2022', chunkSizeWarningLimit: 1200 } };
