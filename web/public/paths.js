// Only ordinary source files. Never import settings, credentials or automation.
export function validPath(path) {
  return typeof path === "string" && path.length <= 240 &&
    path.split("/").every(part => /^[\p{L}\p{N}_@()[\]+-][\p{L}\p{N}\p{M}_. +@()[\]-]*$/u.test(part)
      && !/^(node_modules|credentials|secrets?|id_rsa|dist|vendor|build)([.-]|$)/i.test(part)) &&
    /\.(html?|css|s[ac]ss|[cm]?[jt]sx?|vue|svelte|md|txt|json|py|rs|go|java|kt|c|cpp|h|cs|sql|ya?ml|toml|rb|php|swift|dart)$/i.test(path);
}
