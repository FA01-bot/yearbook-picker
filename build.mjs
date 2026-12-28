import { readFileSync, writeFileSync } from "node:fs";
const read = (f) => readFileSync(f, "utf8").replaceAll("\r\n","\n");
const store = read("store.js")
  .split("export async function cloudStore")[0]
  .replace(/^import [\s\S]*?;/m, "const firebaseConfig={};")
  .replaceAll("export ", "");
const app = read("app.js").replace(/^import [\s\S]*?;/m, "");
writeFileSync(
  "yearbook-demo.html",
  read("index.html")
    .replace(
      '<link rel="stylesheet" href="style.css" />',
      () => "<style>" + read("style.css") + "</style>",
    )
    .replace('<button id="create"', '<button hidden id="create"')
    .replace(
      '<script src="jszip.min.js"></script>\n  <script type="module" src="app.js"></script>',
      () =>
        "<script>" +
        read("jszip.min.js") +
        '</script><script type="module">' +
        store +
        app +
        "</script>",
    ),
);

