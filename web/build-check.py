# Execute the exact container commands shipped in the user-dispatched workflow on GitHub's Linux runner.
from pathlib import Path
import textwrap, os, json, tempfile, base64
job = (Path(__file__).parent/"public/mudex-build.yml").read_text()
script = textwrap.dedent(job.split("python3 - <<'PY'\n")[1].split("# Start job")[0])
os.environ.update(ENDPOINT="https://mudex.mumuworld.com/build-agent/"+"a"*64+"/"+"b"*48,TICKET="c"*64)
exec(compile(script,"build-step","exec"))
samples = [
  ("vite", {"vite":"7"}, {"index.html":'<div id="app"></div><script type="module" src="./app.jsx"></script>',
    "app.jsx":'import React from "react";import {createRoot} from "react-dom/client";createRoot(document.getElementById("app")).render(<div>MudexVite</div>)'}),
  ("next", {"next":"16"}, {"pages/index.js":'export default function Home(){return <h1>MudexNext</h1>}'})
]
for name,deps,files in samples:
    print("Testing",name,flush=True)
    files["package.json"]=json.dumps({"private":True,"dependencies":{"react":"19","react-dom":"19",**deps}})
    with tempfile.TemporaryDirectory() as tmp:
        result=build(Path(tmp),[{"path":p,"data":base64.b64encode(s.encode()).decode()} for p,s in files.items()])
        html=base64.b64decode(next(f["data"] for f in result if f["path"]=="index.html"))
        assert b"/__mudex__/" in html
        if name=="next":assert b"MudexNext" in html
        print("Exported",len(result),"files",flush=True)
        Path("export-test.json").write_text(json.dumps(result))
        subprocess.run(["node","--input-type=module","-e","""import {siteType} from './web/public/site-paths.js';
import fs from 'node:fs';
for(const f of JSON.parse(fs.readFileSync('export-test.json')))if(!siteType(f.path,true))throw Error(f.path);"""],check=True)
        Path("export-test.json").unlink()
