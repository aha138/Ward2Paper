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
const terms = {focused:'精确检索', broad:'宽检索', example:'教学示例 · 人工选取'}

const topic = question => flat(question).replace(/\s+|[?。!]+$/gu,'')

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
  return {...base, papers, history}
}

export function makeCard(result, input) {
  if (!result?.papers?.length) throw Error('请先检索并取得可引用的摘要')
  if (!Array.isArray(input.findings) || !input.findings.length || input.findings.length > 5)
    throw Error('请选择 1–5 条有原文支持的发现')
  const findings = input.findings.map(({pmid,quote,claim,limit}) => {
    const paper = result.papers.find(p=>p.pmid === pmid)
    if (!paper) throw Error('PMID 不在本次结果中，请检查来源')
    const excerpt = flat(quote)
    if (excerpt.length < 16 || excerpt.length > 300) throw Error('请摘录连续的 16–300 个字符')
    const section = paper.sections.find(s=>flat(s.text).includes(excerpt))
    if (!section) throw Error(pmid + ' 未命中摘要原句，请复制同一段内的连续片段')
    const statement = safeText(claim, 260)
    const available = new Set(paper.sections.flatMap(s=>numbers(s.text)))
    const unmatched = numbers(statement).filter(n=>!available.has(n))
    if (unmatched.length) throw Error(pmid + ' 的摘要中未找到这些数字，请核对或删去：' + unmatched.join('、'))
    const { title, year, journal, url, doi } = paper
    return { pmid, title, year, journal:journal || '期刊待核', url, ...(doi ? {doi}:{}),
      claim:statement, limit:safeText(limit, 200), quote:excerpt, section:section.label }
  })
  const {question, pico, date, history} = result
  return { question, pico, date, demo:Boolean(result.demo), findings,
    followup:safeText(input.followup, 200),
    history:history.map(({scope, term, count, warnings, sourceIndex, cited})=>({
      label:(sourceIndex ? '检索 '+sourceIndex+' · ' : '') + terms[scope], term, count, warnings,
      ...(cited?.length ? {cited} : {}),
      link:'https://pubmed.ncbi.nlm.nih.gov/?term=' + encodeURIComponent(term)
    })) }
}

export function markdown(c) {
  return [
    '# ' + md(c.question),
    '', 'Ward2Paper · ' + c.date + (c.demo ? ' · 固定教学示例，非实时检索' : ' · PubMed 摘要检索'),
    '', '## PICO', '',
    ...Object.entries(c.pico).map(([k,v])=>'- **'+k.toUpperCase()+' · '+labels[k]+'**　'+md(v.label)+' / '+v.terms.join(' · ')),
    '', '## 查房汇报', '',
    ...c.findings.flatMap((f,i)=>[
      '### ' + (i+1) + '. ' + md(f.claim), '',
      '**解读边界**　' + md(f.limit), '',
      '> ' + md(f.quote), '',
      '[' + md(f.title) + '](' + f.url + ')　' + md(f.journal) + ' · ' + f.year +
      ' · PMID ' + f.pmid + ' · ' + md(f.section) + (f.doi ? ' · DOI ' + md(f.doi) : ''), ''
    ]),
    '## 下一个科研问题', '', md(c.followup), '', '## 检索记录','',
    ...c.history.flatMap(h=>['['+h.label+']('+h.link+') · '+h.count+' 篇', '', '    '+h.term, '',
      ...(h.cited ? ['本卡引用 PMID　'+h.cited.join('、'), ''] : []),
      ...(h.warnings?.length ? ['PubMed 提示　'+h.warnings.map(md).join(' / '), ''] : [])]),
    '仅供科研学习。引文匹配限于摘要文本，中文解读需核对全文。不能据此制定个人诊疗方案。',''
  ].join('\n')
}

export function html(c) {
  // The payload is data, never executable markup, even for adversarial titles.
  const data = JSON.stringify({...c, markdown:markdown(c)}).replaceAll('<', '\\u003c')
  return template.replace('/*CARD_DATA*/', () => data)
}
