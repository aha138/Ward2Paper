# Ward2Paper · 从查房到科研

**把一条查房疑问，整理成能在明天晨会上讲清楚、也能回到原文核对的证据卡。**

[下载安装包](https://github.com/aha138/Ward2Paper/raw/refs/heads/main/release/dsh-ward2paper-1.1.2.tgz)　·　[直接看示例](examples/rounds.md)　·　[下载交互卡片](https://github.com/aha138/Ward2Paper/raw/refs/heads/main/examples/Ward2Paper.html)　·　[查看测试](docs/testing.md)　·　[试用任务](docs/tryout.md)

这是一个面向实习医生和医学生的 DeepSeek Harness 插件。输入通用的中文学习问题，插件并行检索研究与指南，给试验结果和指南建议分别标注“正文”或“摘要”。展开摘录即可核对英文原句和原文位置。无需为插件单独配置模型密钥。

## 试一次查房汇报

> 用 Ward2Paper 查一下，重症成人使用平衡晶体液和生理盐水，肾脏结局有什么差异？优先随机试验，生成一分钟汇报并保存卡片。

| P 人群 | I 干预 | C 对照 | O 结局 |
|---|---|---|---|
| 成年重症患者 | 平衡晶体液 | 生理盐水 | 肾脏不良事件 |

两个数字很容易被讲成同一个结论。下面的固定示例让使用者先看清终点。

| 研究 | 摘要中的观察结果 | 汇报时需要说明 |
|---|---|---|
| [SMART · 2018](https://pubmed.ncbi.nlm.nih.gov/29485925/) | 两组主要肾脏不良事件发生率为 14.3% 和 15.4% | 这是包含死亡等事件的复合终点。 |
| [PLUS · 2022](https://pubmed.ncbi.nlm.nih.gov/35041780/) | 两组新启用肾脏替代治疗的比例为 12.7% 和 12.9% | 本行单独统计新启用肾脏替代治疗的患者。 |

**接下来可以问**　如果限定相同随访时间，单独比较新启用肾脏替代治疗的比例，研究间的差异是否仍然存在？

在 [HTML 卡片](examples/Ward2Paper.html) 上点击 “查看摘要摘录”，可看到英文摘录和 PubMed 链接。将文件下载后在浏览器中打开即可离线阅读、复制、导出或打印。示例采用人工选择的文献，实时检索结果会变化。

## 安装

已验证 DeepSeek Harness **0.3.0-rc.3**。项目为原生 Cordis 组合包，含一个技能和五个工具，无需编译。首次安装需要联网获取依赖。

**桌面版**　下载上方的 `.tgz`，保留压缩包。打开 DeepSeek Harness 的「插件 → 添加插件」，粘贴压缩包的本地绝对路径，按提示安装并启用。在新会话中用下列示例试用。也可以把仓库下载解压，填写含 `package.json` 的目录绝对路径。

**从旧版升级**　先等正在执行的任务完成。若在桌面进程运行时通过命令行替换同名插件，磁盘版本和已加载的模块可能暂时不同。完全退出后再打开桌面端，在新会话中验证。新版实时卡显示“随机试验 · 正文”“指南 · 摘要”等来源标记。

**Web 版**　在装有 Node.js 24.22.3 或更高兼容版本、pnpm 的环境中，进入安装包所在目录运行以下命令。

```sh
npx @deepseek-ai/dsh@0.3.0-rc.3 plugin --profile web add ./dsh-ward2paper-1.1.2.tgz
npx @deepseek-ai/dsh@0.3.0-rc.3 web
```

要移除 Web 插件，将第一行中的 `add ./dsh-ward2paper-1.1.2.tgz` 换成 `remove dsh-ward2paper`。桌面版和 Web 版使用不同配置。更多信息见 [官方安装说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)。

## 可以直接发给 Harness 的问题

| 目标 | 输入 |
|---|---|
| 快速体验 | 用 Ward2Paper 展示 SMART 和 PLUS 的固定教学示例，保存到工作区。 |
| 只拆问题 | 用 Ward2Paper 把“房颤患者使用阿哌沙班和华法林预防卒中有何差异”拆成 PICO，先只预览检索式。 |
| 检索汇报 | 用 Ward2Paper 联查上面的问题，选一篇随机试验和一份指南，标明适用条件和原句，保存汇报卡。 |
| 定位正文 | 用 Ward2Paper 检索重症成人平衡晶体液与生理盐水的随机试验，查阅 SMART 的主要结局正文，返回章节链接。 |
| 只查指南 | 用 Ward2Paper 查房颤指南，定位抗凝药物选择的推荐表，附发布机构、年份与适用条件。 |
| 复习 | 用 Ward2Paper 查找本工作区标题中含“房颤”的笔记。 |

## 选择检索来源

`ward_search` 默认使用 `source=multi`。用 `study=trial` 查随机对照试验，用 `study=guideline` 单独查指南。单独查指南时只需问题和主题，如 `p=房颤|atrial fibrillation`。多库模式默认补查指南，设 `guidelines=false` 可关闭。指定 `guidelineTopic` 可单独调整指南主题。

| 来源 | 检索内容 | 如何使用 |
|---|---|---|
| [PubMed](https://pubmed.ncbi.nlm.nih.gov/help/) | 题名、摘要与出版类型，包含 Guideline 和 Practice Guideline | 多库默认。单独指定 `pubmed` |
| [PubMed Central](https://pmc.ncbi.nlm.nih.gov/tools/textmining/) | 在正文索引查找干预和对照词，借助 PMID 核对研究类型 | 多库默认。单独指定 `pmc` |
| [Crossref](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) | 补充期刊题录和 DOI，按 DOI 去重 | 多库默认。单独指定 `crossref` |
| [ClinicalTrials.gov](https://clinicaltrials.gov/data-api/api) | 筛选随机分配试验，查看 NCT 号、登记状态、主要终点和有无已发布结果 | 多库的 trial 模式启用。单独指定 `registry` |
| [Europe PMC](https://europepmc.org/RestfulWebService) | 使用 MED 索引补查，按 PMID 回到 PubMed 取证 | 可单独指定 `europepmc`。接口可用性见测试记录 |

各库的计数口径不同，Crossref 的题名检索还会返回相关度较低的条目。汇报卡按 PMID 标注文献，把 DOI 线索与试验登记链接单列在检索记录中。单独查题录或登记时直接展示线索。某个服务超时，已取得的其他结果仍会返回。

## 从检索到汇报

1. **拆解问题。** 会话模型识别人群、干预、对照与结局，每项提供 1–3 个英文词组。选择 `mode=preview` 可以先在本地审阅检索式。
2. **选择文献。** 主检索默认取 5 篇候选，可设 1–8 篇。普通检索零命中时，自动模式放宽对照与结局条件。多库检索另可补充一篇 PMC 结果和最多三份指南。
3. **打开全文。** 默认尝试读取前两篇有 PMCID 的随机试验和一份有 PMCID 的指南。核对文献身份后，从 PMC XML 正文抽取段落和表格，每篇先给出最多 4 个片段。可用 `ward_fulltext` 传入同一会话的 `searchId`、`pmid` 及可选英文 `focus` 查找指定原句或章节。设置 `fullText=false` 可以省去正文请求。获取范围取决于 PMC 的可用正文，其他来源保留摘要或题录。
4. **生成证据卡。** `ward_card` 校验同一问题下的 PMID、原句及结果数字。选择 `evidence=fulltext` 时，摘录必须出现在已取得的正文片段中。选择 `abstract` 时仅匹配摘要。中文结果用一两句话写明比较组和关键数字，补充说明可省略。
5. **保存和找回。** 按需在工作区 `Ward2Paper-notes/` 下保存 Markdown 和 HTML。用 `ward_library` 按标题查找。会话保留最近 24 次有效检索，重启后需再次检索。用 `ward_demo` 可查看固定示例。

## 适用范围与隐私

用于医学学习和学术汇报。请在输入前移除患者身份信息，勿粘贴原始病历。Harness 模型会收到对话和检索结果。按所选来源，查询服务会收到英文检索词、过滤条件或文献编号。笔记以明文保存在工作区。

正式引用前，请核对人群、比较方向、时间和适用版本。系统按文字校验摘录与数值，语义解读由会话模型生成。原文权利归相应权利人所有，参见 [NCBI 使用条款](https://www.ncbi.nlm.nih.gov/home/about/policies/)。

## 开发与复现

```sh
npm ci
npm test
npm run test:live
npm run demo
npm pack
```

[产品设计与取舍](docs/product.md) · [可复现实验和已知限制](docs/testing.md) · [技能说明](SKILL.md) · [反馈问题](https://github.com/aha138/Ward2Paper/issues)
