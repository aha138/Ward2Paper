import test from 'node:test'
import assert from 'node:assert/strict'
import { search } from '../src/pubmed.js'
import { makeCard } from '../src/card.js'
import { example, studies } from '../src/example.js'

test('ICU query retrieves two independently checked studies; exact abstracts support demo excerpts',async()=>{
  const r=await search({...example,limit:8})
  console.log('ICU', r.history[0].count, r.papers.map(x=>x.pmid))
  for (const s of studies) {
    const paper=r.papers.find(p=>p.pmid===s.pmid)
    assert.ok(paper,'search ranking changed, check PMID '+s.pmid)
    assert.equal(paper.doi,s.doi)
    assert.equal(paper.title,s.title)
  }
  assert.equal(makeCard(r,{findings:studies,followup:'时间窗是否一致？'}).findings.length,2)
})
test('atrial fibrillation search retrieves ARISTOTLE',async()=>{
  const r=await search({question:'房颤患者预防卒中',p:'房颤|atrial fibrillation',i:'阿哌沙班|apixaban',
    c:'华法林|warfarin',o:'卒中|stroke',study:'trial',limit:8})
  console.log('AF',r.history[0].count,r.papers.map(x=>x.pmid))
  assert.ok(r.papers.some(p=>p.pmid==='21870978'))
})
