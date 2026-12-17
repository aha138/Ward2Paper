# Ward2Paper 1.0.0 · 验证记录

2026-12-17 · Windows · Node.js 24.24.0 · DeepSeek Harness 0.3.0-rc.3 · pnpm 11.25.0

| 验证 | 实测结果 | 能说明什么 |
|---|---|---|
| 离线回归 | 20 / 20 通过 | PICO、输入拦截、零命中降级、异常响应、重复记录、撤稿过滤、跨会话隔离、引文与数字校验、HTML 安全、写入保护 |
| PubMed 联网 | 2 / 2 通过 | 重症补液查询命中 20 篇，前 8 条包含 35041780 和 29485925。房颤查询命中 78 篇，前 8 条包含 21870978。数量与排序随数据库更新 |
| 真实宿主集成 | 通过 | 在独立配置中安装压缩包。由本地模拟模型按预设顺序发起调用，实际 DSH 加载技能与四个工具、访问 PubMed、写入两种格式、回查文件并返回示例 |
| 公开包回验 | 通过 | 从 GitHub 重新下载压缩包，SHA-256 与发布文件一致。在独立 Web 配置安装并启动，宿主完成登录跳转后主页返回 HTTP 200 |
| 浏览器 | 通过所列检查 | 打开 HTML，展开两篇研究的摘要和检索过程，核对 DOI 和链接，触发 Markdown 下载 |
| 运行依赖审计 | 当次 npm audit --omit=dev 报告 0 个已知漏洞 | 仅代表依赖审计当时的结果 |

## 如何复现

仓库根目录先运行 `npm ci`，然后运行 `npm test`、`npm run test:live` 和 `npm run demo`。联网测试使用固定检索词和 PMID 作参照，若排序变化，应先看实际返回的文献，不要直接删除断言。

下列 PowerShell 命令在临时目录搭建单独的 DSH 环境。需要 Node.js 24.22.3 或以上兼容版本及 pnpm。测试只使用模拟模型和公开文献，不需要真实模型密钥。运行结束后可在输出路径查看测试文件。

```powershell
$testRoot = Join-Path $env:TEMP ("ward2paper-" + [guid]::NewGuid().ToString("N"))
npm install --prefix $testRoot @deepseek-ai/dsh@0.3.0-rc.3
$env:DSH_BIN = Join-Path $testRoot 'node_modules/@deepseek-ai/dsh/lib/bin.js'
$env:DSH_HOME = Join-Path $testRoot 'test-profile'
node $env:DSH_BIN plugin --profile headless add ./release/dsh-ward2paper-1.0.0.tgz
node test/host.mjs
```

## 测试发现和调整

- XML 解析时曾错误地链式注册事件，改为单独注册。新增实体、嵌套标签、分段和撤稿样例。
- 宿主参数校验器拒绝显式的 required=false，已改为省略可选参数的必填标记。
- PubMed 返回过短语未命中警告。精简演示检索同义词，记录每次检索警告，并用两篇研究的真实摘要逐段核对示例摘录。

## 验证边界

模拟模型不能证明真实模型每次都能正确拆分 PICO、选择合适研究或准确解读证据。数值检查只覆盖结果字段中的数字是否出现在对应摘要内，不能保证组别、方向、单位和统计显著性的解释正确。身份标记检测只是一道辅助检查。真人试用、临床效用和系统综述召回率均未评估。
