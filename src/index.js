import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { search } from './pubmed.js'
import { assembleEvidence, html, makeCard, markdown } from './card.js'
import { demoCard } from './example.js'

export const name = 'ward2paper'
export const inject = ['tools','skills','fs','workingDirectory']
const skill = readFileSync(new URL('../SKILL.md', import.meta.url), 'utf8')
const folder = 'Ward2Paper-notes'
const maxSearches = 24
const string = (description, required=true)=>({type:'string', description, ...(required ? {required} : {})})
const save = {type:'boolean',description:'用户要求导出或保存时才设为 true。在当前工作区新建 Markdown 与 HTML 文件。'}
const session = exec => {
  if (!exec?.agent?.session || exec.host) throw Error('请使用本地 DSH 会话')
  return exec.agent.session
}

async function directory(ctx, exec) {
  session(exec)
  const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
  const info = await ctx.fs.lstat(folder, {cwd}, exec.signal)
  if (info && info.type !== 'directory') throw Error('笔记目录不能是链接或同名文件')
  return {cwd, signal:exec.signal, exists:!!info}
}

async function deliver(ctx, exec, card, persist) {
  const md = markdown(card)
  const files = []
  if (persist) {
    const opts = await directory(ctx, exec)
    const policy = ctx.get('sandboxPolicy')?.resolve({session:session(exec)})
    const base = folder + '/' + card.date + '-' + randomUUID().slice(0,8)
    for (const [ext, content] of [['md',md],['html',html(card)]]) {
      const target = await ctx.fs.resolve(base+'.'+ext, opts)
      try {
        await ctx.fs.writeText(target, content, {kind:'createIfAbsent'}, exec.signal, policy)
      } catch (error) {
        throw Error('导出失败，已保存 '+(files.join('、') || '0 个文件')+'。检查工作区写入权限。'+error.message)
      }
      files.push(target.displayPath)
    }
  }
  return {markdown:md,files}
}

export function apply(ctx) {
  ctx.skills.register({ name, source:'bundled', content:skill,
    description:'Ward2Paper 从查房到科研。把通用医学学习疑问拆成 PICO，检索 PubMed，引用摘要，生成查房汇报卡或查找本地笔记。' })
  const cache = new WeakMap()
  function register(name, description, parameters, execute) {
    ctx.tools.register(defineTool({
      name, description, parameters, timeoutMs:95000,
      output:{schema:{type:'json'},render:(_args,result)=>[{
        type:'text',text:result.markdown ? result.markdown + '\n导出文件：' + (result.files.join('、') || '未保存') : JSON.stringify(result)
      }]},
      execute
    }))
  }

  register('ward_search','Ward2Paper：把已去标识的查房学习问题转成 PICO 后检索 PubMed。各字段为 中文标签|英文词组|可选同义词，仅英文词组联网。先加载 ward2paper 技能。有可用直接证据即可制卡。同一问题的多次检索可以合并，保留完全相同的 question，不需要让所有 PMID 出现在同一次检索。',{
    question:string('概括的中文学习问题，不含患者信息'),
    p:string('人群，如 成人重症患者|critically ill|intensive care'),
    i:string('干预或暴露，如 平衡晶体液|balanced crystalloids|Plasma-Lyte'),
    c:string('对照，如 生理盐水|saline。没有明确对照时省略',false),
    o:string('结局，如 肾脏不良事件|kidney|renal'),
    study:{type:'string',enum:['all','trial','review']},
    mode:{type:'string',enum:['preview','auto','focused','broad'],description:'preview 仅预览，默认 auto 精确无结果时放宽'},
    limit:{type:'integer',description:'返回 1–8 条摘要，默认 5'}
  }, async(args,exec)=>{
    const owner = session(exec)
    const result = await search(args, exec.signal)
    if (!result.papers?.length) return result
    const results = cache.get(owner) || new Map()
    const searchId = randomUUID().slice(0,12)
    results.set(searchId, result)
    // Keep early trial results available when later queries check reviews or subgroups.
    if (results.size > maxSearches) results.delete(results.keys().next().value)
    cache.set(owner,results)
    const related = [...results.entries()].filter(([id,r])=>id!==searchId && r.question===result.question)
      .map(([id,r])=>({searchId:id,pmids:r.papers.map(p=>p.pmid)}))
    const nextStep = related.length
      ? '本问题已有多次检索。普通查房请停止扩展检索，立即从各批次选择有直接证据的研究调用 ward_card；若仍无匹配证据，请明确报告缺口。用户要求深度调研时可继续。'
      : '普通查房只需一至两篇直接证据。核对摘要后优先调用 ward_card，只有缺少直接证据或用户明确要求时再补充检索。'
    return {searchId, nextStep, related, ...result}
  })

  register('ward_card','用 ward_search 的 PMID 和连续英文摘要片段生成中文汇报卡。同一会话同一问题可跨检索引用。核对出处和数字后可按需导出到工作区。',{
    searchId:string('本会话 ward_search 返回的 searchId'),
    findings:{type:'array',required:true,description:'1–5 条发现，每条对应一篇文章的一处摘要',items:{
      type:'object',additionalProperties:false,properties:{
        searchId:string('仅跨检索时可填该文献原检索的 searchId，必须与主检索的 question 相同',false),
        pmid:string('文献 PMID 字符串'), quote:string('从单个摘要段逐字复制连续 16–300 字符，优先支持结果的短句'),
        claim:string('中文结果，数字保留原始格式，不加编号、年份或计算值'),
        limit:string('解释适用范围、终点或研究设计限制')
      }
    }},
    followup:string('可继续查证的一个研究问题'), save
  }, async(args,exec)=>{
    const result = assembleEvidence(cache.get(session(exec)),args)
    return deliver(ctx,exec,makeCard(result,args),args.save)
  })

  register('ward_demo','查看 Ward2Paper 的 SMART 与 PLUS 固定教学示例，不联网，不代表本次实时检索。',{save},
    async(args,exec)=>deliver(ctx,exec,demoCard(),args.save))

  register('ward_library','列出当前工作区最近的查房笔记，按问题关键词过滤。不联网。',{
    keyword:string('可选的本地筛选词',false)
  }, async(args,exec)=>{
    const opts=await directory(ctx,exec)
    if (!opts.exists) return {notes:[]}
    const dir=await ctx.fs.resolve(folder,opts)
    const entries=await ctx.fs.listDir(dir,exec.signal)
    const notes=[]
    for (const entry of entries.filter(e=>e.type==='file' && /^\d{4}-\d{2}-\d{2}-[a-f0-9]{8}\.md$/.test(e.name)).sort((a,b)=>b.name.localeCompare(a.name)).slice(0,200)) {
      if (entry.size > 65536) continue
      const text=await ctx.fs.readText(entry.target,exec.signal)
      if (!text.startsWith('# ') || !text.includes('\n\nWard2Paper · ')) continue
      const title=text.split('\n')[0].slice(2,260)
      if (args.keyword && !title.toLowerCase().includes(args.keyword.toLowerCase())) continue
      notes.push({title, path:entry.target.displayPath, date:entry.name.slice(0,10)})
      if (notes.length===30) break
    }
    return {notes}
  })
}
