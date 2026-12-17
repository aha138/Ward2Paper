import { SaxesParser } from 'saxes'
import { setTimeout as pause } from 'node:timers/promises'

export function safeText(value, max = 180) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw Error('请提供 1 至 ' + max + ' 字的内容')
  const text = value.normalize('NFKC').replace(/\s+/g, ' ').trim()
  if (/姓名|住院号|病历号|就诊号|床号|身份证|手机号|联系方式|联系电话|出生日期|家庭住址|\d+\s*床|床\s*\d+|患者[：: ]*[\u4e00-\u9fa5]某|\b(?:mrn|patient id|patient name|dob|phone)\b|(?:\d[\s-]*){7}|@|https?:|<\s*[/!a-z]/i.test(text))
    throw Error('请移除身份信息、链接、长编号和标记符号，仅保留通用学习问题')
  return value.replace(/\s+/g, ' ').trim()
}

const filters = {
  all: '',
  trial: 'randomized controlled trial[pt]',
  guideline: '(practice guideline[pt] OR guideline[pt])',
  review: '(systematic review[pt] OR meta-analysis[pt])'
}
export const labels = {p:'研究人群', i:'干预或暴露', c:'对照', o:'关注结局'}

export function plan(input) {
  const question = safeText(input.question, 240)
  const pico = {}
  for (const field of Object.keys(labels)) {
    if ((field === 'c' || (input.study === 'guideline' && field !== 'p')) && !input[field]?.trim()) continue
    const [label, ...raw] = safeText(input[field], 250).split(/[|｜]/).map(x => x.trim())
    const words = raw.map(w => w.normalize('NFKC').replace(/[’‘ʼ]/g,"'").replace(/[‐‑‒–—−]/g,'-'))
    if (!label || words.length < 1 || words.length > 3 ||
        words.some(w => !/^[a-z0-9][a-z0-9 +.,%'/-]{0,63}$/i.test(w) || !/[a-z]/i.test(w) ||
          /\b(and|not|or)\b/i.test(w)))
      throw Error(labels[field] + ' 请用「中文标签|英文短语|英文同义词」格式，提供 1–3 个独立英文词组')
    pico[field] = { label, terms: [...new Set(words)] }
  }
  const study = input.study ?? 'all'
  if (!Object.hasOwn(filters, study)) throw Error('研究类型无效')
  const clause = k => '(' + pico[k].terms.map(t => '"' + t + '"[tiab]').join(' OR ') + ')'
  if (study === 'guideline') {
    const suffix = ' AND ' + filters.guideline + ' NOT retracted publication[pt]'
    const title = clause('p').replaceAll('[tiab]','[ti]')
    return {question, pico, study, focused:pico.i ? title+' AND '+clause('i')+suffix : title+suffix,
      broad:(pico.i ? title : clause('p'))+suffix}
  }
  const make = keys => [...keys.filter(k => pico[k]).map(clause), filters[study],
    'hasabstract'].filter(Boolean).join(' AND ') + ' NOT retracted publication[pt]'
  return { question, pico, study, focused: make(['p','i','c','o']), broad: make(['p','i']) }
}

// A streaming parser preserves inline scientific markup in document order. No external entities.
export function parsePubmed(xml) {
  const parser = new SaxesParser()
  const stack = []
  const articles = []
  let row, capture
  const fields = {
    'MedlineCitation/PMID': 'pmid',
    'Article/ArticleTitle': 'title',
    'Journal/ISOAbbreviation': 'journal',
    'PubDate/Year': 'year',
    'PubDate/MedlineDate': 'date',
    'Abstract/AbstractText': 'section',
    'PublicationTypeList/PublicationType': 'type',
    'ArticleIdList/ArticleId': 'id'
  }
  parser.on('opentag', ({name, attributes}) => {
    stack.push(name)
    if (name === 'PubmedArticle') row = { types: [], sections: [] }
    if (!row || capture) return
    const key = fields[stack.slice(-2).join('/')]
    // Reference lists also contain ArticleIdList; only the parent article owns its identifiers.
    if (key === 'id' && stack.at(-3) !== 'PubmedData') return
    if (key) capture = { key, depth: stack.length, attributes, text: '' }
  })
  function append(data) { if (capture) capture.text += data }
  parser.on('text', append)
  parser.on('cdata', append)
  parser.on('closetag', ({name}) => {
    if (capture && stack.length === capture.depth) {
      const { key, attributes, text } = capture
      const value = text.replace(/\s+/g, ' ').trim()
      if (key === 'section') {
        if (value) row.sections.push({label:attributes.Label || attributes.NlmCategory || 'Abstract', text:value})
      } else if (key === 'type') row.types.push(value)
      else if (key === 'id') {
        if (attributes.IdType === 'doi' && /^10\.\d{4,9}\/\S+$/i.test(value)) row.doi = value
        if (attributes.IdType === 'pmc' && /^PMC\d+$/.test(value)) row.pmcid = value
      } else row[key] = value
      capture = null
    }
    if (name === 'PubmedArticle') {
      row.year ||= row.date?.match(/\d{4}/)?.[0] || '年份待核'
      row.kind = row.types.some(t=>/^(practice )?guideline$/i.test(t)) ? 'guideline' :
        row.types.includes('Randomized Controlled Trial') ? 'trial' : 'article'
      if (/^\d{1,10}$/.test(row.pmid) && row.title && (row.sections.length || row.pmcid) &&
          !row.types.some(t => /retract|expression of concern/i.test(t))) {
        row.url = 'https://pubmed.ncbi.nlm.nih.gov/' + row.pmid + '/'
        articles.push(row)
      }
      row = null
    }
    stack.pop()
  })
  parser.write(xml).close()
  return articles
}

// Leave at least 380 ms between starts, including concurrent searches and retries.
let nextStart = 0
export async function request(path, params, signal) {
  const url = new URL('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/' + path + '.fcgi')
  url.search = new URLSearchParams({ db:'pubmed', tool:'ward2paper', ...params })
  for (let attempt = 0; attempt < 2; attempt++) {
    const start = Math.max(nextStart, Date.now())
    nextStart = start + 380
    await pause(start - Date.now(), undefined, {signal})
    let status
    try {
      const timeout = AbortSignal.timeout(12000)
      const res = await fetch(url, { signal:signal ? AbortSignal.any([signal, timeout]) : timeout, redirect:'error' })
      status = res.status
      if (res.ok) return await res.text()
      await res.body?.cancel()
    } catch {
      signal?.throwIfAborted()
    }
    if (attempt || (status && status !== 429 && status < 500))
      throw Error((params.db === 'pmc' ? 'PMC' : 'PubMed')+' 请求失败' + (status ? ' (HTTP ' + status + ')' : '，请检查网络'))
    await pause(1200, undefined, {signal})
  }
}

export async function search(input, signal, get = request) {
  const query = plan(input)
  const limit = input.limit ?? 5
  const mode = input.mode ?? 'auto'
  if (!Number.isInteger(limit) || limit < 1 || limit > 8) throw Error('文献数量范围为 1–8')
  if (!['auto','broad','focused','preview'].includes(mode)) throw Error('检索模式无效')
  if (mode === 'preview') return { ...query, preview:true, message:'仅生成检索式，未联网' }
  const history = []
  async function run(scope) {
    const term = query[scope]
    const raw = await get('esearch', {term, retmode:'json', retmax:String(limit),sort:'relevance'}, signal)
    const r = JSON.parse(raw)?.esearchresult
    if (!Array.isArray(r?.idlist) || !/^\d+$/.test(r.count) || r.idlist.some(id=>!/^\d{1,10}$/.test(id)))
      throw Error('PubMed 未返回有效记录列表，请重试')
    const ids = [...new Set(r.idlist)].slice(0, limit)
    const warnings = [r.warninglist, r.errorlist].filter(Boolean).flatMap(w=>Object.values(w).flat()).map(String)
    history.push({ source:'PubMed', scope, term, translated:r.querytranslation || term, count:Number(r.count), ids, warnings })
    return ids
  }
  let ids = await run(mode === 'broad' ? 'broad' : 'focused')
  if (mode === 'auto' && !ids.length) ids = await run('broad')
  let papers = []
  if (ids.length) {
    const xml = await get('efetch', {id:ids.join(','), retmode:'xml', rettype:'abstract'}, signal)
    const parsed = parsePubmed(xml)
    papers = ids.map(id=>parsed.find(r=>r.pmid === id)).filter(Boolean)
    if (!papers.length) throw Error('无可核查的摘要，可能存在撤稿、缺失或接口异常。请人工复核。')
  }
  return { ...query, date:new Date().toISOString().slice(0,10), history, papers,
    message:papers.length ? '请按人群、结局与时间窗筛选。' : '未命中，可调整同义词或研究类型。' }
}
