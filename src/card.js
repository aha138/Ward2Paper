import { readFileSync } from 'node:fs'
import { labels, safeText } from './pubmed.js'

const template = readFileSync(new URL('./card.html', import.meta.url), 'utf8')
const flat = str => str.normalize('NFKC').replace(/\s+/g, ' ').trim()
const md = str => str.replace(/([\\\[\]<>*_~|])/g, '\\$1')
// Canonicalize both sides, preserving ungrouped lists, decimals and percent units.
const numbers = str => flat(str)
  .replace(/(?<![\d.])\d{1,3}(?:,\d{3})+(?!\d)/g, n => n.replaceAll(',', ''))
  .replace(/(\d)\s+%/g, '$1%')
  .match(/\d+(?:\.\d+)?%?/g) || []
const terms = {focused:'精确检索', broad:'宽检索', example:'教学示例 · 人工选取',lookup:'补充检索'}
const category = {guide:'指南',trial:'随机试验',article:'研究'}

const topic = question => flat(question).replace(/\s+|[?。!]+$/gu,'')

// Offer a verbatim recovery option from the requested source. Never accept a
// near match or replace a quotation without a second, exact submission.
function quoteHint(sections, excerpt, evidence) {
  const candidates = sections.filter(s=>!evidence || (s.source || 'abstract')===evidence)
    .map(s=>flat(s.text))
  // Longest exact sequence of whole words, including punctuation and numbers.
  const words = excerpt.replace(/[)\].,;:]+$/, '').split(' ')
  let best = ''
  for (let start=0;start<words.length;start++) {
    let part=''
    for (let i=start;i<words.length;i++) {
      part+=(part?' ':'')+words[i]
      if (part.length<16) continue
      if (!candidates.some(t=>t.includes(part))) break
      if (part.length>best.length) best=part
    }
  }
  return best.length>=24 ? '。核对后可逐字使用以下连续片段 '+JSON.stringify(best) : ''
}

// Do not mix cached results from separate questions or sessions. Keep the
// original search chain (including zero-hit passes) for every cited paper.
export function assembleEvidence(cache, args) {
  const base = cache?.get(args.searchId)
  if (!base) throw Error('本次检索已过期或来自其他会话，请重新检索')
  const sources = [base]
  const papers = []
  const used = new Set()
  for (const finding of args.findings) {
    let source = base
    if (finding.searchId) {
      source = cache.get(finding.searchId)
      if (!source || topic(source.question) !== topic(base.question))
        throw Error('引用检索已过期或不属于同一个问题，请核对 searchId')
    } else if (!base.papers.some(p=>p.pmid===finding.pmid)) {
      source = [...cache.values()].reverse().find(r => topic(r.question)===topic(base.question)
        && r.papers.some(p=>p.pmid===finding.pmid))
    }
    const paper = source?.papers.find(p=>p.pmid===finding.pmid)
    if (!paper) throw Error('PMID 不在本问题的检索结果中，请检查来源')
    if (!sources.includes(source)) sources.push(source)
    if (used.has(paper.pmid)) continue
    used.add(paper.pmid)
    papers.push({...paper, sourceIndex:sources.indexOf(source)+1})
  }
  const history = sources.flatMap((s,i) => s.history.map(h=>({
    ...h, sourceIndex:i+1, cited:(h.ids || []).filter(id=>papers.some(p=>p.sourceIndex===i+1 && p.pmid===id))
  })))
  const issues=[...new Set(sources.flatMap(s=>s.issues || []))]
  const collect=key=>[...new Map(sources.flatMap(s=>s.leads?.[key]||[]).map(x=>[x.url,x])).values()].slice(0,5)
  const leads={crossref:collect('crossref'),registry:collect('registry')}
  return {...base, papers, history, issues, leads}
}

export function makeCard(result, input) {
  if (!result?.papers?.length) throw Error('请先检索并取得可引用的摘要')
  if (!Array.isArray(input.findings) || !input.findings.length || input.findings.length > 5)
    throw Error('请选择 1–5 条有原文支持的发现')
  const findings = input.findings.map(({pmid,quote,claim,limit,evidence},index) => {
    const paper = result.papers.find(p=>p.pmid === pmid)
    if (!paper) throw Error('PMID 不在本次结果中，请检查来源')
    const excerpt = flat(quote)
    if (excerpt.length < 16 || excerpt.length > 300) throw Error('请摘录连续的 16–300 个字符')
    const matches=paper.sections.filter(s=>flat(s.text).includes(excerpt))
    const section=evidence ? matches.find(s=>(s.source||'abstract')===evidence) :
      matches.find(s=>s.source==='fulltext') || matches[0]
    if (!section) throw Error('第 '+(index+1)+' 条 PMID '+pmid+' 未命中所选原文，请复制同一段内的连续片段'+quoteHint(paper.sections,excerpt,evidence))
    const full=section.source==='fulltext'
    const kind=paper.kind==='guideline'?'guide':paper.kind
    const badge=(category[kind] || '研究')+' · '+(full?'正文':'摘要')
    const statement = safeText(claim, 260)
    const available = new Set(paper.sections.filter(s=>(s.source==='fulltext')===full).flatMap(s=>numbers(s.text)))
    const unmatched = numbers(statement).filter(n=>!available.has(n))
    if (unmatched.length) throw Error(pmid + ' 的'+(full?'正文片段':'摘要')+'中未找到这些数字，请核对：' + unmatched.join('、'))
    const { title, year, journal, url, doi } = paper
    return { pmid, title, year, journal:journal || '期刊待核', url, ...(doi ? {doi}:{}),
      badge, evidence:full?'fulltext':'abstract', ...(full?{articleUrl:section.url,pmcid:paper.pmcid}:{}),
      claim:statement, limit:limit?.trim()?safeText(limit, 200):'', quote:excerpt, section:section.label }
  })
  const {question, pico, date, history} = result
  const links=[...(result.leads?.crossref || []).map(x=>({text:'Crossref · '+x.title,url:x.url})),
    ...(result.leads?.registry || []).map(x=>({text:x.id+' · '+x.title,url:x.url}))]
  return { question, pico, date, demo:Boolean(result.demo), findings, issues:result.issues || [],links,
    followup:safeText(input.followup, 200),
    history:history.map(({source,scope,term,count,warnings,sourceIndex,cited,link})=>({
      label:(sourceIndex ? '检索 '+sourceIndex+' · ' : '') + (source ? source+' · ' : '') + terms[scope],
      term, count, warnings, unit:source==='ClinicalTrials.gov'?'项':source==='Crossref'?'条题名检索结果':'篇',
      ...(cited?.length ? {cited} : {}),
      link:link || 'https://pubmed.ncbi.nlm.nih.gov/?term=' + encodeURIComponent(term)
    })) }
}

export function markdown(c) {
  return [
    '# ' + md(c.question),
    '', 'Ward2Paper · ' + c.date + (c.demo ? ' · 固定教学示例' : ' · 循证查房'),
    '', '## PICO', '',
    ...Object.entries(c.pico).map(([k,v])=>'- **'+k.toUpperCase()+' · '+labels[k]+'**　'+md(v.label)+' / '+v.terms.join(' · ')),
    '', '## 查房汇报', '',
    ...c.findings.flatMap((f,i)=>[
      '### ' + (i+1) + '. ' + f.badge, '', md(f.claim), '',
      ...(f.limit ? [md(f.limit),''] : []),
      '> ' + md(f.quote), '',
      '[' + md(f.title) + '](' + f.url + ')　' + md(f.journal) + ' · ' + f.year +
      ' · PMID ' + f.pmid + ' · ' + md(f.section) + (f.doi ? ' · DOI ' + md(f.doi) : ''), '',
      ...(f.articleUrl ? ['[查看正文 · '+f.pmcid+']('+f.articleUrl+')',''] : [])
    ]),
    '## 下一个科研问题', '', md(c.followup), '', '## 检索记录','',
    ...c.history.flatMap(h=>['['+h.label+']('+h.link+') · '+h.count+' '+h.unit, '', '    '+h.term, '',
      ...(h.cited ? ['本卡引用 PMID　'+h.cited.join('、'), ''] : []),
      ...(h.warnings?.length ? ['PubMed 提示　'+h.warnings.map(md).join(' / '), ''] : [])]),
    ...c.issues.map(x=>'- '+md(x)), '',
    ...(c.links.length ? ['### 补充题录与试验登记','',...c.links.map(x=>'- ['+md(x.text)+'](<'+x.url+'>)')] : [])
  ].join('\n').trimEnd()+'\n'
}

export function html(c) {
  // The payload is data, never executable markup, even for adversarial titles.
  const data = JSON.stringify({...c, markdown:markdown(c)}).replaceAll('<', '\\u003c')
  return template.replace('/*CARD_DATA*/', () => data)
}
