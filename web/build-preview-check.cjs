// Render the CI export through the same sandbox used by the personal vault.
const {chromium}=require(process.argv[2]);
const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
async function check(){
  const browser=await chromium.launch({executablePath:process.argv[3]});
  try{
    const page=await browser.newPage();
    await page.route("**/*",route=>{
      const url=new URL(route.request().url());
      if(url.origin!=="http://127.0.0.1")return route.abort();
      if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:"<iframe></iframe>"});
      if(!/^\/[a-z-]+\.js$/.test(url.pathname))return route.abort();
      return route.fulfill({path:path.join(__dirname,"public",url.pathname),contentType:"text/javascript"});
    });
    await page.goto("http://127.0.0.1/");
    await page.evaluate(async files=>{
      const {privateDocument,mountPreview}=await import("/preview.js");
      await mountPreview(document.querySelector("iframe"),null,"index.html",null,
        {test:true,document:await privateDocument(files)});
    },JSON.parse(fs.readFileSync(process.argv[4],"utf8")));
    const target=page.frameLocator("iframe").getByText(process.argv[5],{exact:true});
    await target.waitFor({timeout:8000});
    assert(await target.isVisible());
    console.log("Private preview rendered",process.argv[5]);
  }finally{await browser.close();}
}
check().catch(e=>{console.error(e.message.slice(0,400));process.exitCode=1;});
