// Source snapshots and served assets use separate allowlists.
function clean(path){
  return typeof path==="string" && path.length<=280 &&
    path.split("/").every(p=>/^[\p{L}\p{N}_@~()[\]+-][\p{L}\p{N}\p{M}_. +@~()[\]-]*$/u.test(p)&&
      !/^(node_modules|credentials?|secrets?|tokens?|private|id_rsa|dist|build|vendor|review|tmp)([.-]|$)/i.test(p));
}
const types={
  html:"text/html",htm:"text/html",css:"text/css",js:"text/javascript",mjs:"text/javascript",
  png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",gif:"image/gif",svg:"image/svg+xml",webp:"image/webp",
  avif:"image/avif",ico:"image/x-icon",woff:"font/woff",woff2:"font/woff2",ttf:"font/ttf",
  wav:"audio/wav",mp3:"audio/mpeg",mp4:"video/mp4",webm:"video/webm",ogg:"audio/ogg",wasm:"application/wasm"
};
export function siteType(path,built=false){
  if(!clean(path))return null;
  const ext=path.split(".").at(-1).toLowerCase();
  if(built&&ext==="txt")return "text/plain";
  if((built||/^assets\//.test(path))&&ext==="json"&&!/(^|\/)(package(-lock)?|tsconfig)\.json$/.test(path))return "application/json";
  return Object.hasOwn(types,ext)?types[ext]:null;
}
export function sourcePath(path){
  return clean(path)&&!!(siteType(path)||/\.(json|md|txt|tsx?|jsx|cjs|mts|cts|scss|less|csv)$/i.test(path));
}
