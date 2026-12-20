// Generate one portable HTML using the same assets and order as the fixed entry.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const read = path => readFileSync(new URL("../"+path,import.meta.url),"utf8").replace(/\r\n/g,"\n");
const boot = read("src/boot.js");
const files = [...boot.matchAll(/"(src\/[a-z]+\.js)"/g)].map(m=>m[1]);
if (!files.includes("src/service.js")) throw new Error("Unexpected boot manifest");
const scripts = files.map(path=>"<script>\n"+read(path).replace(/<\/script/gi,"<\\/script")+"\n</script>").join("\n");
const html = read("index.html").replace("</head>",() => "<style>\n"+read("styles/workbench.css")+"\n</style></head>")
  .replace(/<script src="\.\/src\/boot\.js(?:\?[^"]*)?"><\/script>/,()=>scripts);
if (html.includes("<script src=") || !html.includes("WBCatalog")) throw Error("Incomplete portable HTML");
const out = new URL("../dist/",import.meta.url);
mkdirSync(out,{recursive:true});
writeFileSync(new URL("Web-Bridge.html",out),"<!--\n"+read("LICENSE-lucide.txt")+"\n-->\n"+html);
