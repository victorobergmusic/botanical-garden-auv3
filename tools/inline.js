// Puts the interface into one file, fonts and all: a web view in an iPad plugin cannot be trusted to find files beside it.
const fs = require('fs'), path = require('path'), ui = path.join(__dirname, '../ui'), read = f => fs.readFileSync(path.join(ui, f), 'utf8');
const css = read('style.css').replace(/url\((fonts\/[^)]+)\)/g, (_, f) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(ui, f)).toString('base64')})`);
const html = read('index.html').replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${css}</style>`).replace(/<script src="([^"]+)"><\/script>/g, (_, f) => { const s = read(f); if (/<\/script/i.test(s)) throw new Error(f); return `<script>\n${s}</script>`; });
fs.writeFileSync(path.join(__dirname, '../plugin/garden.html'), html); console.log('plugin/garden.html', Math.round(html.length / 1024), 'kB');
