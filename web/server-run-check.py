"""Exercise the same offline server and driver that users dispatch."""
import os, textwrap
from pathlib import Path
os.environ.update(ENDPOINT="https://mudex.mumuworld.com/build-agent/"+"a"*64+"/"+"b"*48,TICKET="c"*64)
template=(Path(__file__).parent/"public/mudex-server.yml").read_text()
code=textwrap.dedent(template.split("<<'PY'\n")[1].split("# Start job")[0])
exec(compile(code,"server-test","exec"))
app="""const http=require("node:http");
if(process.env.TICKET||process.env.ENDPOINT||process.env.GITHUB_TOKEN)process.exit(1);
http.createServer(async(req,res)=>{
 let s="";for await(const c of req)s+=c;
 res.setHeader("content-type","application/json");
 res.end(JSON.stringify([req.url,req.method,s,Object.keys(require("os").networkInterfaces())]));
}).listen(+process.env.PORT,"127.0.0.1")"""
files=[{"path":p,"data":base64.b64encode(s.encode()).decode()} for p,s in
       [("server.js",app),("package.json",'{"scripts":{"start":"node server.js"}}')]]
def check(expire):
    events=[]
    def report(data):
        events.append(data)
        if data.get("ready"):return {"remaining":100 if expire else 300000}
        if data.get("poll"):
            if any("reply" in e for e in events):return {"stop":True}
            return {"job":{"method":"POST","path":"/api/example","body":"hello","type":"text/plain","id":"1"}}
        return {}
    serve({"server":True,"files":files,"install":"install"},report)
    assert any("ready" in e for e in events)
    if not expire:
        result=next(e["reply"] for e in events if "reply" in e)
        assert result["status"]==200 and json.loads(result["body"])==["/api/example","POST","hello",["lo"]]
    assert not subprocess.check_output(["docker","ps","-aq","--filter","name=mudex-server-"]).strip()
    print("Offline API and cleanup passed",expire)
check(False)
check(True)
