// 本地筛选复盘工具：查看用户手动删除入库梗时填写的理由，并标记已复盘。
// 用法：
//   node tools/selection-review.mjs                列出待复盘的删除记录
//   node tools/selection-review.mjs --all          列出全部删除记录
//   node tools/selection-review.mjs --done [id..]  标记复盘完成（不写 id = 全部待复盘）
// 数据：data/deletions.json（由 WebUI 删除按钮写入）；筛选规则源文件：data/selection-rules.md
import {deletions,markDeletionsReviewed,selectionRules} from './lib.mjs'

const args = process.argv.slice(2)
const all = args.includes('--all')
const doneIdx = args.indexOf('--done')

if (doneIdx >= 0) {
  const ids = args.slice(doneIdx + 1).filter(x => !x.startsWith('--'))
  const r = markDeletionsReviewed(ids.length ? ids : null)
  console.log(`已标记复盘 ${r.updated} 条（全部删除记录 ${r.total} 条）`)
  process.exit(0)
}

const list = deletions()
const todo = all ? list : list.filter(d => !d.reviewed)
console.log(`删除记录 ${list.length} 条 · 待复盘 ${list.filter(d => !d.reviewed).length} 条 · 筛选规则 data/selection-rules.md ${selectionRules().trim() ? '已存在' : '未创建'}`)
for (const d of todo) {
  console.log(`\n[${d.reviewed ? '已复盘' : '待复盘'}] ${d.deletedAt || ''}  《${d.name}》（${d.category || '—'}） id=${d.id}`)
  console.log(`  理由：${d.reason}`)
}
if (!todo.length) console.log('（没有待复盘的删除记录）')
