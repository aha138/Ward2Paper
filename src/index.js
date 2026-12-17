import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { research } from './sources.js'
import { addPassages, readFulltext } from './fulltext.js'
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
    description:'Ward2Paper 从查房到科研。拆解 PICO，多库检索，查找 RCT 全文、临床指南及推荐表，生成查房汇报卡或查找笔记。' })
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

  register('ward_search','Ward2Paper 多库检索。先加载 ward2paper 技能。默认联查 PubMed、PMC、Crossref，随机试验另查 ClinicalTrials.gov，补查指南并提取可读正文。PICO 格式为 中文标签|英文短语|同义词。需要更多正文时用 ward_fulltext。',{
    question:string('概括的中文学习问题，不含患者信息'),
    p:string('人群，如 成人重症患者|critically ill|intensive care'),
    i:string('干预或暴露，如 平衡晶体液|balanced crystalloids|Plasma-Lyte。单独查指南可省略',false),
    c:string('对照，如 生理盐水|saline。没有明确对照时省略',false),
    o:string('结局，如 肾脏不良事件|kidney|renal。单独查指南可省略',false),
    study:{type:'string',enum:['all','trial','review','guideline'],description:'trial 优先 RCT；guideline 仅查指南，p 填指南主题。'},
    source:{type:'string',enum:['multi','pubmed','pmc','europepmc','crossref','registry'],description:'默认 multi。单独选 crossref 返回 DOI 线索，registry 返回随机试验注册记录。'},
    guidelines:{type:'boolean',description:'多库检索默认附带指南。用户只要研究时设为 false。'},
    guidelineTopic:string('补查指南的人群或疾病词，如 房颤|atrial fibrillation。默认沿用 p。',false),
    fullText:{type:'boolean',description:'读取 RCT 与指南的 PMC 正文段落。多库默认开启。'},
    mode:{type:'string',enum:['preview','auto','focused','broad'],description:'preview 仅预览，默认 auto 精确无结果时放宽'},
    limit:{type:'integer',description:'返回 1–8 条摘要，默认 5'}
  }, async(args,exec)=>{
    const owner = session(exec)
    const result = await research(args, exec.signal)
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
      ? '同一问题已有多批数据，普通汇报请停止扩展检索，选直接证据调用 ward_card。'
      : '优先用已返回的正文；如需特定指南推荐或试验结局，按 PMID 调 ward_fulltext。普通查房选 1–2 项直接证据和适用的指南即可制卡。'
    const index=result.papers.map(({pmid,kind,title,pmcid=null})=>({pmid,kind,title,pmcid}))
    return {searchId, nextStep, index, related, ...result}
  })

  register('ward_fulltext','从本会话已检出的论文或指南读取 PMC 正文。focus 可查找术语、结局、亚组或推荐表。返回的段落可直接引用到原 searchId。',{
    searchId:string('本会话 ward_search 返回的 searchId'),
    pmid:string('检索结果中的 PMID 字符串'),
    focus:string('可选英文短语，如 primary outcome、warfarin 或 anticoagulation，在本地匹配正文',false)
  },async(args,exec)=>{
    const r=cache.get(session(exec))?.get(args.searchId)
    const p=r?.papers.find(x=>x.pmid===args.pmid)
    if(!p) throw Error('请使用本会话检索结果中的 searchId 和 PMID'+(r?'。本批 PMID '+r.papers.map(x=>x.pmid).join('、'):''))
    const result=await readFulltext(p,r.pico,args.focus,exec.signal)
    addPassages(p,result)
    return {searchId:args.searchId,pmid:p.pmid,kind:p.kind,title:p.title,url:p.fullTextUrl||p.url,...result}
  })

  register('ward_card','按 PMID 匹配已检出的正文或摘要，逐条标明出处。RCT 结果与指南建议分列。保留能改变理解的关键信息，使用简明肯定句。',{
    searchId:string('本会话 ward_search 返回的 searchId'),
    findings:{type:'array',required:true,description:'1–5 条发现，每条对应一篇文章的一段原文',items:{
      type:'object',additionalProperties:false,properties:{
        searchId:string('仅跨检索时可填该文献原检索的 searchId，必须与主检索的 question 相同',false),
        pmid:string('文献 PMID 字符串'), quote:string('从单一正文或摘要段逐字复制连续 16–300 字符，优先引用正文短句'),
        evidence:{type:'string',enum:['fulltext','abstract'],description:'指定所选段落来源，省略则按原句匹配，正文优先'},
        claim:string('中文结果，数字保留原始格式，不加编号、年份或计算值'),
        limit:string('可选，仅补充会影响理解的适用人群、终点定义或随访时长。省略重复提醒。',false)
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
