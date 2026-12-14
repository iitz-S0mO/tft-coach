// Copie le site (index.html, app.js, data.js, live.js, vendor/) dans desktop/app pour l'appli.
const fs = require("fs"), path = require("path");
const src = path.join(__dirname, ".."), dst = path.join(__dirname, "app");
fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(dst, { recursive: true });
for (const f of ["index.html", "app.js", "data.js", "live.js"]) fs.copyFileSync(path.join(src, f), path.join(dst, f));
fs.cpSync(path.join(src, "vendor"), path.join(dst, "vendor"), { recursive: true });
console.log("Site copié dans", dst);
