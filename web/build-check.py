# Execute the exact container commands shipped in the user-dispatched workflow on GitHub's Linux runner.
from pathlib import Path
import textwrap, os, json, tempfile, base64, subprocess, shutil
job = (Path(__file__).parent/"public/mudex-build.yml").read_text()
script = textwrap.dedent(job.split("<<'PY'\n")[1].split("# Start job")[0])
os.environ.update(ENDPOINT="https://mudex.mumuworld.com/build-agent/"+"a"*64+"/"+"b"*48,TICKET="c"*64)
exec(compile(script,"build-step","exec"))
def fileset(files):
    return [{"path":p,"data":base64.b64encode(s.encode()).decode()} for p,s in files.items()]

lock={"packages":{"":{},"node_modules/demo":{"integrity":"sha512-test","resolved":"https://registry.npmjs.org/demo/-/demo-1.tgz"}}}
fixture={"cacheScope":"project-one","install":"ci","files":fileset({"package.json":"{}","package-lock.json":json.dumps(lock)})}
cache_id=cache_key(fixture,"node-A")
assert cache_id and cache_key({**fixture,"files":fixture["files"]+fileset({"src.js":"updated"})},"node-A")==cache_id
assert cache_key(fixture,"node-B")!=cache_id
assert cache_key({**fixture,"cacheScope":"project-two"},"node-A")!=cache_id
assert cache_key({**fixture,"install":"install"},"node-A")==""
assert cache_key({**fixture,"files":fileset({"package.json":"{}","package-lock.json":json.dumps({**lock,"version":"2"})})},"node-A")!=cache_id
assert cache_key({**fixture,"files":fileset({"package.json":"{}"})},"node-A")==""
print("Cache key follows scope, lockfile, toolchain and install method",flush=True)

def containers():
    return subprocess.check_output(["docker","ps","-aq","--filter","name=mudex-job-"]).strip()

# A failing npm test must block the build. All temporary sources must be removed.
bad = fileset({"package.json":json.dumps({"dependencies":{"vite":"7"},"scripts":{"test":"node fail.js"}}),
               "fail.js":"process.exit(1)", "index.html":"Not for preview"})
events=[]
def report(data):
    events.append(data)
    return {"stop":False}
if not shutil.which("docker"):
    import inspect
    assert "report" in inspect.signature(build).parameters
    if os.environ.get("GITHUB_ACTIONS"):raise RuntimeError("Docker required")
    print("Docker unavailable locally. Container integration runs on Linux CI.")
    raise SystemExit(0)
try:
    with tempfile.TemporaryDirectory() as tmp:
        build(Path(tmp),bad,report)
    raise AssertionError("accepted failed test")
except subprocess.CalledProcessError:
    assert not Path(tmp).exists() and not containers()
    assert [e["stage"] for e in events if "stage" in e]==["test"]
print("Failure blocks export and cleans up",flush=True)
samples = [
  ("vite", {"vite":"7"}, {"index.html":'<div id="app"></div><script type="module" src="./app.jsx"></script>',
    "app.jsx":'import React from "react";import {createRoot} from "react-dom/client";createRoot(document.getElementById("app")).render(<div>MudexVite</div>)'}),
  ("next", {"next":"16"}, {"pages/index.js":'export default function Home(){return <h1>MudexNext</h1>}'})
]
for name,deps,files in samples:
    print("Testing",name,flush=True)
    scripts={}
    if name=="vite":
        scripts={"test":"node test.cjs"}
        files["test.cjs"]="""
const fs=require("node:fs"),assert=require("node:assert/strict");
assert(!process.env.TICKET && !process.env.GITHUB_TOKEN);
assert.equal(require("node:os").networkInterfaces().eth0,undefined);
fs.writeFileSync("index.html","TEST CHANGED SOURCE");
"""
    files["package.json"]=json.dumps({"private":True,"dependencies":{"react":"19","react-dom":"19",**deps},"scripts":scripts})
    events.clear()
    with tempfile.TemporaryDirectory() as tmp:
        result=build(Path(tmp),fileset(files),report)
        if name=="vite":
            files["package-lock.json"]=(Path(tmp)/"package-lock.json").read_text()
            with tempfile.TemporaryDirectory() as cache:
                for attempt in range(2):
                    events.clear()
                    with tempfile.TemporaryDirectory() as repeat:
                        build(Path(repeat),fileset(files),report,"ci",Path(cache))
                        assert any((Path(cache)/"_cacache/content-v2").rglob("*"))
                print("Clean installs with shared download cache passed",flush=True)
        expected="passed" if name=="vite" else "skipped"
        assert [e for e in events if e.get("stage")=="build"]==[{"stage":"build","tests":expected}]
        assert not containers()
        html=base64.b64decode(next(f["data"] for f in result if f["path"]=="index.html"))
        assert b"/__mudex__/" in html
        if name=="next":assert b"MudexNext" in html
        print("Exported",len(result),"files",flush=True)
        Path("export-test.json").write_text(json.dumps(result))
        subprocess.run(["node","--input-type=module","-e","""import {siteType} from './web/public/site-paths.js';
import fs from 'node:fs';
for(const f of JSON.parse(fs.readFileSync('export-test.json')))if(!siteType(f.path,true))throw Error(f.path);"""],check=True)
        if os.environ.get("RUNNER_TEMP"):
            pw=Path(os.environ["RUNNER_TEMP"])/"test/node_modules/playwright"
            subprocess.run(["node","web/build-preview-check.cjs",str(pw),shutil.which("google-chrome"),"export-test.json",
                            "MudexNext" if name=="next" else "MudexVite"],check=True)
        Path("export-test.json").unlink()
    assert not Path(tmp).exists()

with tempfile.TemporaryDirectory() as tmp:
    try:
        isolated(Path(tmp),["node","-e","setTimeout(()=>{},60000)"],3,report)
        raise AssertionError("timeout did not stop the job")
    except subprocess.TimeoutExpired:
        assert not containers()
    try:
        isolated(Path(tmp),["node","-e","setTimeout(()=>{},60000)"],25,lambda _:{"stop":True})
        raise AssertionError("cancel did not stop the job")
    except InterruptedError:
        assert not containers()
assert not Path(tmp).exists()
print("Timeout and cancellation cleaned up",flush=True)
