const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require(process.argv[2]);

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const file = path.join(__dirname, "public", pathname === "/" ? "index.html" : pathname);
  if (!fs.existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": ({ ".html": "text/html", ".svg": "image/svg+xml", ".js": "text/javascript", ".css": "text/css" })[path.extname(file)] ?? "text/plain" });
  fs.createReadStream(file).pipe(res);
});

async function main() {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: process.argv[3] });
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    page.setDefaultTimeout(12000);
    await page.context().route("https://mumu-visit-counter.**", r=>r.abort());
    const errors = [], calls = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/status", r => r.fulfill({json:{image_models:["image-test","image-two"],models:["gpt-4.1","gpt-4.1-mini","gpt-5","gpt-5-mini","gpt-5-nano","gpt-6.1-terra"],budget_usd:5,remaining_usd:5}}));
    const {WorkspaceVault,spaceRequest}=await import("./src/space.js");
    const {DatabaseSync}=require("node:sqlite");
    const vaults=new Map();
    const env={VAULT:{idFromName:k=>k,get:k=>{
      if(!vaults.has(k)){
        const db=new DatabaseSync(":memory:");
        const store={sql:{exec:(q,...args)=>db.prepare(q).all(...args)},transactionSync:cb=>cb()};
        vaults.set(k,new WorkspaceVault({storage:store}));
      }
      return vaults.get(k);
    }}};
    global.fetch=async url=>{assert(url.endsWith("/status"));return new Response("{}");};
    const prod="https://mudex.mumuworld.com";
    const base=process.env.MUDEX_SITE||("http://127.0.0.1:"+server.address().port);
    async function prepare(p){
      p.on("dialog",d=>d.accept());
      await p.route("**/status",r=>r.fulfill({json:{models:["gpt-6.1-terra"],remaining_usd:5,budget_usd:5}}));
      await p.route("**/space/account",async r=>{
        const req=r.request();
        const response=await spaceRequest(new Request(prod+"/space/account",{method:"POST",headers:{...req.headers(),origin:prod},body:req.postData()}),env);
        return r.fulfill({status:response.status,json:await response.json()});
      });
      await p.addInitScript(()=>{if(window===top)localStorage.setItem("mudex.settings",JSON.stringify({code:"test"}));});
      await p.goto(base);
      await p.waitForSelector("#model");
    }
    await prepare(page);
    const upload=(name,data)=>({name,mimeType:"text/plain",buffer:Buffer.from(data)});
    await page.setInputFiles("#filePick",[upload("index.html",'<h1>Shared quiz</h1><script type="module" src="./main.js"></script>'),upload("main.js",'localStorage.setItem("level","1");document.body.append("Score saved")')]);
    await page.frameLocator(".pvframe").getByText("Shared quiz").waitFor();
    await page.click("#openSpace",{timeout:3000});
    await page.fill("#accountName","Quiz author");
    await page.click("#createAccount");
    const key=await page.inputValue("#issuedKey");
    assert.equal(key.length,64);
    assert(!JSON.stringify(await page.evaluate(()=>({...localStorage}))).includes(key));
    await page.click("#keySaved");
    await page.click("#pushSpace");
    await page.click("#makePreview");
    const preview=await page.locator("#previewLink").getAttribute("href");
    await page.click("#releaseSpace");
    const url=await page.locator("#liveLink").getAttribute("href");
    assert.notEqual(preview,url);
    assert.match(await (await spaceRequest(new Request(url),env)).text(),/Shared quiz/);
    const external=await browser.newPage();
    await external.route("**/*",async r=>{
      const response=await spaceRequest(new Request(r.request().url()),env);
      await r.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
    });
    await external.goto(url);
    await external.getByText("Score saved").waitFor({timeout:3000});
    await external.close();
    await page.screenshot({path:path.join(require("os").tmpdir(),"mudex-space.png")});
    const second=await browser.newPage({viewport:{width:390,height:844}});
    second.setDefaultTimeout(11000);
    await prepare(second);
    await second.click("#showSide");await second.click("#openSpace");
    await second.fill("#accountKey",key);await second.click("#loginAccount");
    await second.click("[data-space-id]");
    await second.screenshot({path:path.join(require("os").tmpdir(),"mudex-space-phone.png")});
    await second.click("#pullSpace");
    await second.click("#showPanel");
    await second.frameLocator(".pvframe").getByText("Shared quiz").waitFor();
    await page.click("#stopSpace");
    await page.waitForSelector("#liveLink",{state:"detached"});
    assert.equal((await spaceRequest(new Request(url),env)).status,404);
    assert.deepEqual(errors,[]);
    console.log("Space UI cross-device restore, publish, unpublish passed");
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
