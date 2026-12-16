// Resolve each ephemeral media URL through its signed-in page. No shared OPFS fallback.
const MIME = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8", json: "application/json; charset=utf-8", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg",
};
const mimeOf = (p) => MIME[p.split(".").pop().toLowerCase()] ?? "application/octet-stream";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("message", (e) => { if (e.data?.type === "mudex-claim") e.waitUntil(self.clients.claim()); });

async function askClient(root,job,rel) {
  const wins=(await self.clients.matchAll({type:"window",includeUncontrolled:true}))
    .filter(c=>["/","/index.html","/preview.html","/preview"].includes(new URL(c.url).pathname));
  if(!wins.length)return null;
  return Promise.any(wins.map(c=>new Promise((resolve,reject)=>{
    const ch=new MessageChannel();
    const timer=setTimeout(reject,6000);
    ch.port1.onmessage=e=>{
      clearTimeout(timer);
      ch.port1.close();
      if(e.data?.blob)resolve(e.data.blob);else reject();
    };
    c.postMessage({type:"mudex-media",root,job,path:rel.join("/")},[ch.port2]);
  }))).catch(()=>null);
}

async function serve(req,root,job,parts) {
  if (parts.some(p=>!p||p===".."||p==="."||p.includes("/")||p.includes("\\")))return new Response(null,{status:400});
  const file=await askClient(root,job,parts);
  if(!file)return new Response(null,{status:404});
  const type = mimeOf(parts.at(-1));
  const size = file.size;
  const isolation = { "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox allow-scripts allow-forms allow-modals allow-downloads" };
  const range = req.headers.get("range")?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    return new Response(file.slice(start, end + 1), { status: 206, headers: { ...isolation, "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes", "Content-Length": String(end - start + 1), "Cache-Control": "no-store" } });
  }
  return new Response(file, { headers: { ...isolation, "Content-Type": type, "Content-Length": String(size), "Accept-Ranges": "bytes", "Cache-Control": "no-store" } });
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if(/^\/(f|thumb)\//.test(url.pathname))return e.respondWith(new Response(null,{status:404}));
  const m=url.pathname.match(/^(\/media\/[0-9a-f-]{36})\/(f|thumb)\/([^/]+)\/(.+)$/);
  if(!m)return;
  let job,rel;
  try{job=decodeURIComponent(m[3]);rel=m[4].split("/").map(decodeURIComponent);}
  catch{return e.respondWith(new Response(null,{status:400}));}
  if(m[2]==="thumb"&&!/\.(png|jpe?g|webp|gif|svg)$/i.test(rel.at(-1)))
    rel=[".mudex","thumbs",rel.join("/").replace(/[^\w.-]/g,"_")+".jpg"];
  else if(rel[0]===".mudex")return e.respondWith(new Response(null,{status:404}));
  e.respondWith(serve(e.request,m[1],job,rel));
});
