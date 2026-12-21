// Disabled compatibility endpoints. Do not inspect configured paths.
const message = '共享版已禁用 NAS，请通过本地文件导入脚本。'
export function readNasConfig() { return { roots: [], disabled: true, message } }
export function saveNasConfig(roots) { throw Error(message) }
export function searchNasScripts(query) { return { ...readNasConfig(), items: [], total: 0 } }
export function assertInsideNas(pathInput) { throw Error(message) }
