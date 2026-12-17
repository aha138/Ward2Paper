# Ward2Paper · 从查房到科研

**把一条查房疑问，整理成能在明天晨会上讲清楚、也能回到原文核对的证据卡。**

[下载安装包](https://github.com/aha138/Ward2Paper/raw/refs/heads/main/release/dsh-ward2paper-1.0.3.tgz)　·　[直接看示例](examples/rounds.md)　·　[下载交互卡片](https://github.com/aha138/Ward2Paper/raw/refs/heads/main/examples/Ward2Paper.html)　·　[查看测试](docs/testing.md)　·　[试用任务](docs/tryout.md)

这是一个面向实习医生和医学生的 DeepSeek Harness 插件。输入通用的中文学习问题，由会话模型提取 PICO 并解读摘要。插件负责构建检索式、查询 PubMed、校验引用、导出笔记。无需为插件单独配置模型密钥。

## 试一次查房汇报

> 用 Ward2Paper 查一下，重症成人使用平衡晶体液和生理盐水，肾脏结局有什么差异？优先随机试验，生成一分钟汇报并保存卡片。

| P 人群 | I 干预 | C 对照 | O 结局 |
|---|---|---|---|
| 成年重症患者 | 平衡晶体液 | 生理盐水 | 肾脏不良事件 |

两个数字很容易被讲成同一个结论。下面的固定示例让使用者先看清终点。

| 研究 | 摘要中的观察结果 | 汇报时需要说明 |
|---|---|---|
| [SMART · 2018](https://pubmed.ncbi.nlm.nih.gov/29485925/) | 两组主要肾脏不良事件发生率为 14.3% 和 15.4% | 这是包含死亡等事件的复合终点。 |
| [PLUS · 2022](https://pubmed.ncbi.nlm.nih.gov/35041780/) | 两组新启用肾脏替代治疗的比例为 12.7% 和 12.9% | 该项为单项结局。不能直接拿它与上行做合并比较。 |

**接下来可以问**　如果限定相同随访时间，单独比较新启用肾脏替代治疗的比例，研究间的差异是否仍然存在？

在 [HTML 卡片](examples/Ward2Paper.html) 上点击 “查看摘要原文”，可看到英文摘录和 PubMed 链接。将文件下载后在浏览器中打开即可离线阅读、复制、导出或打印。示例采用人工选择的文献，实时检索结果会变化。

## 安装

已验证 DeepSeek Harness **0.3.0-rc.3**。项目为原生 Cordis 组合包，含一个技能和四个工具，无需编译。首次安装需要联网获取依赖。

**桌面版**　下载上方的 `.tgz`，保留压缩包。打开 DeepSeek Harness 的「插件 → 添加插件」，粘贴压缩包的本地绝对路径，按提示安装并启用。在新会话中用下列示例试用。也可以把仓库下载解压，填写含 `package.json` 的目录绝对路径。

**从旧版升级**　先等正在执行的任务完成。若在桌面进程运行时通过命令行替换同名插件，磁盘版本和已加载的模块可能暂时不同。完全退出后再打开桌面端，在新会话中验证。新版实时卡的“检索记录”会列出每次检索对应的“本卡引用 PMID”。

**Web 版**　在装有 Node.js 24.22.3 或更高兼容版本、pnpm 的环境中，进入安装包所在目录运行以下命令。

```sh
npx @deepseek-ai/dsh@0.3.0-rc.3 plugin --profile web add ./dsh-ward2paper-1.0.3.tgz
npx @deepseek-ai/dsh@0.3.0-rc.3 web
```

要移除 Web 插件，将第一行中的 `add ./dsh-ward2paper-1.0.3.tgz` 换成 `remove dsh-ward2paper`。桌面版和 Web 版使用不同配置。更多信息见 [官方安装说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)。

## 可以直接发给 Harness 的问题

| 目标 | 输入 |
|---|---|
| 快速体验 | 用 Ward2Paper 展示 SMART 和 PLUS 的固定教学示例，保存到工作区。 |
| 只拆问题 | 用 Ward2Paper 把“房颤患者使用阿哌沙班和华法林预防卒中有何差异”拆成 PICO，先只预览检索式。 |
| 检索汇报 | 用 Ward2Paper 检索上面的问题，限随机试验。标明每个结论的 PMID、原句和局限，保存一张汇报卡。 |
| 复习 | 用 Ward2Paper 查找本工作区标题中含“房颤”的笔记。 |

## 一个问题如何变成一张卡

1. **拆解。** `ward2paper` 技能引导当前模型识别人群、干预、可选对照与结局，每项提供 1–3 个英文检索词。问题不完整时先澄清。
2. **检索。** `ward_search` 使用 [NCBI E-utilities](https://www.ncbi.nlm.nih.gov/sites/books/NBK25499/) 的 ESearch 与 EFetch。精确检索无命中时，自动模式只保留人群、干预和文献类型等限制，并记录两次查询。返回相关度排序的前 1–8 条候选，默认 5 条。
3. **核对。** `ward_card` 只接受本会话同一问题检索结果中的 PMID，验证英文摘录在对应摘要段连续出现，并核对中文结果中的数值是否在该摘要出现。使用同一个问题补查同义词或研究类型时，可以把不同批次的结果放进一张卡。检索记录列出每批引用的 PMID。若校验失败，模型须复查原句。文本匹配不能识别所有组别颠倒、终点混用或因果误读。
4. **保存。** 明确要求保存时，插件会在当前工作区的 `Ward2Paper-notes/` 下新建同名 Markdown 和 HTML。使用 `ward_library` 按标题搜索，默认最多查看按文件名倒序排列的前 200 份笔记，最多显示 30 条。每个会话暂存最近 24 次有效检索，重启后需要重新检索。
5. **演示。** `ward_demo` 不访问 PubMed，返回标记清楚的固定示例。所有对话功能都需要 Harness 有可用模型，单独打开示例 HTML 无此要求。

## 适用范围与隐私

- 仅用于科研学习和汇报准备。先将问题概括为通用学习场景。**不要粘贴病历、患者姓名、床号或任何可识别患者的资料。**
- 对话内容会先交给 Harness 配置的模型。插件拦截部分常见身份标记，无法保证自动脱敏。PubMed 请求携带英文检索词、过滤条件或 PMID，不上传原始问题和本地笔记。导出文件保存在工作区，属于明文资料。
- 仅基于摘要、标题和索引信息。检索存在遗漏，尤其是英文词组不匹配、尚未完成文献类型标引时。必须核对原文、研究适用范围及最新更正。请勿用于个体诊疗决策。
- 数据来自 [PubMed](https://pubmed.ncbi.nlm.nih.gov/)。文献原文和摘要的权利归相应权利人所有，使用时参见 [NCBI 使用条款](https://www.ncbi.nlm.nih.gov/home/about/policies/)。

## 开发与复现

```sh
npm ci
npm test
npm run test:live
npm run demo
npm pack
```

[产品设计与取舍](docs/product.md) · [可复现实验和已知限制](docs/testing.md) · [技能说明](SKILL.md) · [反馈问题](https://github.com/aha138/Ward2Paper/issues)
