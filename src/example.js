import {plan} from './pubmed.js'
import {makeCard} from './card.js'

export const example = {
  question:'重症成人使用平衡晶体液，能减少肾脏不良事件吗？',
  p:'成年重症患者|critically ill|intensive care',
  i:'平衡晶体液|balanced crystalloids|Plasma-Lyte',
  c:'生理盐水|saline',
  o:'肾脏不良事件|kidney|renal',
  study:'trial'
}

export const studies = [
  {
    pmid:'29485925', year:'2018', title:'Balanced Crystalloids versus Saline in Critically Ill Adults.',
    doi:'10.1056/NEJMoa1711584',
    quote:'1139 (14.3%) had a major adverse kidney event, as compared with 1211 of 7860 patients (15.4%) in the saline group',
    claim:'SMART 研究中，平衡晶体液组的主要肾脏不良事件发生率为 14.3%，生理盐水组为 15.4%。',
    limit:'主要终点包含死亡、新启用肾脏替代治疗和持续肾功能障碍，不能把复合终点的差异直接解释为单项获益。'
  },
  {
    pmid:'35041780', year:'2022', title:'Balanced Multielectrolyte Solution versus Saline in Critically Ill Adults.',
    doi:'10.1056/NEJMoa2114464',
    quote:'New renal-replacement therapy was initiated in 306 of 2403 patients (12.7%) in the BMES group and in 310 of 2394 patients (12.9%)',
    claim:'PLUS 研究中，新启用肾脏替代治疗的比例分别为 12.7% 和 12.9%。',
    limit:'该研究的主要终点为 90 天死亡率。这里对照的是单项肾脏结局，与 SMART 的复合终点不能直接合并。'
  }
]

export function demoCard() {
  return makeCard({
    ...plan(example), date:'2026-12-17', demo:true,
    history:[{scope:'example', term:'29485925[uid] OR 35041780[uid]', count:2, warnings:[]}],
    papers:studies.map(({pmid,title,doi,year,quote})=>({
      pmid, title, doi, year, journal:'N Engl J Med', url:'https://pubmed.ncbi.nlm.nih.gov/'+pmid+'/',
      sections:[{label:'RESULTS', text:quote}]
    }))
  }, { findings:studies, followup:'如果只比较相同随访时间内新启用肾脏替代治疗的比例，两项研究的结果还会有差异吗？' })
}
