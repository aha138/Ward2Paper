import { SaxesParser } from 'saxes'
import { request, safeText } from './pubmed.js'

const compact = value => value.replace(/\s+/g,' ').trim()
export const pmcLink = id => 'https://pmc.ncbi.nlm.nih.gov/articles/'+id+'/'

// Read only the primary article body. JATS tables often carry guideline recommendations.
export function paragraphs(xml, paper) {
  const parser = new SaxesParser()
  const stack = [], sections = [], ids = {}, rows = []
  let body = false, active, skip = 0, articles = 0
  parser.on('opentag', ({name,attributes:a})=>{
    stack.push(name)
    if (name==='article') articles++
    if (skip || ['sub-article','response','ref-list','supplementary-material','alternatives','fig','fn-group'].includes(name)
      || (name==='xref' && a['ref-type']==='bibr')) {skip++; return}
    if (name==='article-id' && stack.at(-2)==='article-meta')
      active={type:'id',key:a['pub-id-type'],depth:stack.length,value:''}
    if (name==='body' && stack.at(-2)==='article') body=true
    if (!body) return
    if (name==='sec') sections.push({id:a.id, title:''})
    if (active) {
      if (['td','th','p','break'].includes(name)) active.value+=' '
      return
    }
    if ((name==='title' && stack.at(-2)==='sec') || name==='tr' || name==='p')
      active={type:name,depth:stack.length,value:''}
  })
  const add = text=>{ if (active && !skip) active.value+=text }
  parser.on('text',add)
  parser.on('cdata',add)
  parser.on('closetag',({name})=>{
    if (skip) {skip--; stack.pop(); return}
    if (active && active.depth===stack.length) {
      const text=compact(active.value)
      if (active.type==='id') ids[active.key]=text
      else if (active.type==='title' && sections.length) sections.at(-1).title=text
      else if (text.length>=30) {
        const label=sections.map(s=>s.title).filter(Boolean).slice(-2).join(' / ') || '正文'
        const anchor=sections.findLast(s=>s.id)?.id
        const url=pmcLink(paper.pmcid)+(anchor?'#'+encodeURIComponent(anchor):'')
        rows.push({label, text, url, source:'fulltext', table:active.type==='tr'})
      }
      active=undefined
    }
    if (name==='sec' && body) sections.pop()
    if (name==='body') body=false
    stack.pop()
  })
  parser.write(xml).close()
  const pmcid = String(ids.pmcid || ids.pmc || '').replace(/^PMC/,'')
  if (articles!==1 || 'PMC'+pmcid!==paper.pmcid || ids.pmid!==paper.pmid ||
      (ids.doi && paper.doi && ids.doi.toLowerCase()!==paper.doi.toLowerCase()))
    throw Error('正文标识与文献不一致')
  return rows
}

export function selectPassages(rows, paper, pico, focus, limit=4) {
  const keywords = focus ? [safeText(focus,80).toLowerCase()] :
    ['i','c','o'].flatMap(k=>pico[k]?.terms || []).map(t=>t.toLowerCase())
  const guide=paper.kind==='guideline'
  const ranked=rows.map(row=>{
    const text=row.text.toLowerCase(), label=row.label.toLowerCase()
    const hits=keywords.filter(k=>text.includes(k))
    const heading=keywords.some(k=>label.includes(k))
    if (focus && !hits.length && !heading) return null
    let score=hits.length*4 + (heading ? 2 : 0)
    if (guide) {
      if (/\brecommend(ed|ation|ations|s)?\b|should |is indicated|is reasonable|may be considered/i.test(text)) score+=7
      if (row.table && /recommended|should |is indicated|is reasonable|may be considered/i.test(text)) score+=5
      if (/guideline development|writing committee|methodology/.test(label)) score-=10
    } else {
      if (/results|findings|outcomes|end points/.test(label)) score+=7
      if (/\d\s*%|confidence interval|hazard ratio/.test(text)) score+=4
      if (/discussion|introduction|background/.test(label)) score-=5
    }
    const at=hits.length ? Math.min(...hits.map(k=>text.indexOf(k))) : 0
    const offset=Math.max(0,Math.min(at-300,row.text.length-1250))
    return {score, passage:{...row,text:row.text.slice(offset,offset+1250)}}
  }).filter(Boolean).sort((a,b)=>b.score-a.score)
  return ranked.slice(0,limit).map(r=>r.passage)
}

export async function readFulltext(paper,pico,focus,signal,get=request) {
  if (!/^PMC\d+$/.test(paper.pmcid)) return {status:'未收录 PMC 正文',sections:[]}
  const xml=await get('efetch',{db:'pmc',id:paper.pmcid.slice(3),retmode:'xml'},signal)
  if (!xml.includes('<body')) return {status:'PMC 暂未提供正文',sections:[]}
  const rows=paragraphs(xml,paper)
  const sections=selectPassages(rows,paper,pico,focus,focus?6:4)
  return {status:sections.length?'已获取正文片段':(focus?'正文中未找到该词':'暂无可提取段落'),sections}
}

export function addPassages(paper, result) {
  paper.fullTextStatus = result.status
  for(const s of result.sections) {
    if(!paper.sections.some(x=>x.source==='fulltext' && x.text===s.text && x.url===s.url))
      paper.sections.push(s)
  }
  // Only retain selected passages, never a whole article in session memory.
  const excerpts=paper.sections.filter(s=>s.source==='fulltext')
  if(excerpts.length>30)
    paper.sections=paper.sections.filter(s=>s.source!=='fulltext').concat(excerpts.slice(-30))
}
