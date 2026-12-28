import { readFileSync, writeFileSync } from "node:fs";
const read = (f) => readFileSync(f, "utf8").replaceAll("\r\n", "\n");
const store = read("store.js").replaceAll("export ", "");
const app = read("app.js").replace(/^import [\s\S]*?;/m, "");
let html = read("index.html")
  .replace(
    /<link rel="stylesheet"[^>]*>/,
    () => "<style>" + read("style.css") + "</style>",
  )
  .replace(
    /<script src="jszip.min.js"><\/script>\s*<script type="module" src="app.js[^"]*"><\/script>/,
    () =>
      "<script>" +
      read("jszip.min.js") +
      '</script><script type="module">' +
      store +
      app +
      "</script>",
  );
writeFileSync("yearbook-demo.html", html);

