# 文献检索与知识图谱（@local/dsh-literature）

一个以检索为核心的 DeepSeek Harness 插件：把研究问题拆成结构化的检索计划，查询 9 个核心学术源（含 bioRxiv/medRxiv 预印本）和可选的网页发现源，把候选页面转成 Markdown 做二次相关性筛选，并支持 OpenAlex 引文追踪与施引语境、相关文献发现、开放获取全文解析，以及 RIS/BibTeX/CSL-JSON/CSV 的导入导出和 Zotero 本地只读导入；最后把确认过的文献以题名/摘要或实际读过的开放获取全文为依据总结，存入本地轻量图谱知识库。v0.3.0 起还内置了生物医学实体查询（基因、变异、疾病、表型、药物、不良事件、临床试验、蛋白、通路），**不需要安装 BioMCP**。

公开仓库：<https://github.com/xieyuan11111/dsh-literature>

## 能力概览

- **QueryPlan**：概念组拆分（组间 AND、组内 OR）、中英文同义词、缩写、排除词、年份范围。Agent 按随插件提供的 `literature-review` skill 引导完成规划。
- **核心学术源**：arXiv、OpenAlex、Crossref、Semantic Scholar、PubMed、Europe PMC、bioRxiv、medRxiv、DBLP。
- **辅助发现源（可选）**：DSH 原生 `web_search`、Tavily、SearXNG、Google Scholar。
- **第二次筛选**：`lit_screen` 通过 DSH 的网页抓取服务获取候选的落地页/摘要页并转成 Markdown，计算概念覆盖、给出原文证据和规则判定，同时补齐缺失的摘要。
- **引文追踪（v0.4.0）**：`lit_citations` 用 OpenAlex 查种子论文的参考文献（`references`，回溯）和引用它的论文（`citations`，向前），支持高被引/最新排序与摘要节选；无需额外 Key。
- **预印本（v0.4.0）**：bioRxiv 和 medRxiv 通过 Europe PMC 的 `SRC:PPR AND PUBLISHER:"…"` 纳入 `lit_search`，与期刊文献一起归一去重、按来源标注；预印本未必经过同行评审。
- **开放获取全文（v0.4.0）**：`lit_fulltext` 通过 Europe PMC 的 PMCID 获取 JATS XML 并转成 Markdown 缓存到 `.litkb/cache/pages/`；同时返回 OpenAlex 的开放获取位置（用户已配置联系邮箱时也会查 Unpaywall，作为 OA 位置的补充）。不下载/解析出版商 PDF，也不绕过付费墙。
- **引文语境与相关文献（v0.5.0）**：`lit_citations({..., contexts:true})` 通过 Semantic Scholar 获取施引文献的 `contexts`（引用原句）、`intents` 和 `isInfluential`；`lit_related` 用 OpenAlex `related_works` 和 Semantic Scholar 推荐扩展相关论文，两个来源独立降级。
- **导入导出（v0.5.0）**：`lit_export` 把检索/导入记录或知识库导出为 RIS、BibTeX、CSL-JSON、CSV、Markdown；`lit_import` 导入 RIS/BibTeX/CSL-JSON/CSV 为可筛选、可入库的 `searchId`。RIS/BibTeX/CSL-JSON 可直接与 Zotero 交换。
- **Zotero 本地导入（v0.5.0）**：`lit_zotero` 只读访问本机 Zotero 7+ Local API，可列集合、预览题录、导入顶层题录/集合；不读取附件或全文、不修改 Zotero 文库。
- **插件自检与更新（v0.6.0）**：设置页新增“插件更新”面板，可检查 GitHub 上的最新版本，在用户确认后下载发布包、校验 SHA-256、备份被替换的文件并原地更新；`lit_update` 工具提供同样的 `check` / `apply` 能力。设置页还会在界面版本与 Host 插件版本不一致时提示刷新，并提供“刷新界面”按钮。
- **总结**：`literature-review` skill 默认只基于题名和摘要输出结构化摘要并标注“仅基于题名和摘要”；只有在使用 `lit_fulltext` 实际读取开放获取全文并注明章节时，才允许写入全文中的方法与结果。
- **轻量图谱知识库**：每篇文献为 Paper 节点，另有 Author / Venue / Topic 节点；边为 `AUTHORED_BY`、`PUBLISHED_IN`、`HAS_TOPIC`、`CITES`、`RELATED_TO`。默认存在当前工作区的 `.litkb/graph.json`，无外部数据库或依赖。
- **没有做的事**：不下载或解析出版商 PDF 全文、不绕过付费墙、不直接爬 Google Scholar、不内置任何 API Key；不做本地向量/混合语义检索。
- **原生生物医学查询（v0.3.0）**：`biomed_search` / `biomed_get` 直接访问 MyGene.info、NCBI ClinVar、EBI OLS4（MONDO/HPO）、openFDA、ClinicalTrials.gov、UniProt 和 Reactome；不需要安装 BioMCP、不需要额外 API Key，也没有新增运行时依赖。

## 安装

这是一个 Host + Web Client bundle，没有构建步骤和第三方依赖。在 DSH 中通过 **Plugin Manager → 添加插件** 选择本目录，或让 DSH 使用 `plugin_manager` 的 `install_bundle` 指向本目录。安装后插件会影响当前 profile 的所有会话，并在设置侧栏增加“文献检索与知识图谱”页面。

从分发的 `dsh-literature-0.6.0.zip` 安装时，先解压出里面的 `dsh-literature` 目录（确认该目录下直接有 `package.json`、`cordis.patch.yml` 和 `client.js`），再把**这个目录**作为本地插件添加；不要直接选择 zip 文件。

也可以直接克隆源码仓库，然后添加其中的 `dsh-literature` 目录（本仓库根目录就是插件目录）：

```powershell
git clone https://github.com/xieyuan11111/dsh-literature.git
```

仓库的 `dist/` 目录中有已构建的 `dsh-literature-0.6.0.zip` 及 SHA-256 文件（历史版本也保留）。

## 日常使用

直接用自然语言让 Agent 找文献，例如：

> 用 literature-review 帮我找近三年关于大语言模型辅助学术写作的实证研究，先给我看检索计划，再找十来篇候选。

Agent 会加载 `literature-review` skill，按以下顺序工作：

1. 拆分研究问题，为每个概念组给出中英文同义词，构造 QueryPlan；
2. 调用 `lit_search`，并行查询可用的核心源和辅助源；
3. 用返回的 `searchId` 和 `refs` 调 `lit_screen` 抓页面 Markdown 并做二次判定；
4. 需要时用 `lit_citations` 从种子论文向参考文献或后续引用追踪（可附 Semantic Scholar 引文语境），用 `lit_related` 发现相关/推荐论文，用 `lit_fulltext` 读开放获取全文核对方法/结果；
5. 已有 Zotero 或题录文件时，用 `lit_zotero`/`lit_import` 导入为 `searchId` 继续筛选，或把结果用 `lit_export` 导出为 RIS/BibTeX/CSL-JSON；
6. 对用户确认的文献做结构化摘要（默认仅基于题名与摘要；已读全文时标注全文来源与章节）；
7. 用户确认保存后调用 `lit_kb_save` 写入图谱。
8. 需要升级插件本身时，可在设置页的“插件更新”点击“检查更新”/“立即更新”，或让 Agent 调用 `lit_update({ action: "check" })` 后再确认 `apply`。

检索结果会明确列出来源状态；限流、被拦截或未配置 Key 的来源会显示为失败或跳过。

## 预印本：bioRxiv 与 medRxiv

`lit_search` 的核心源列表包含 `biorxiv` 和 `medrxiv`。bioRxiv 自己的 API 不提供按关键词检索，因此这两个来源通过 Europe PMC 的预印本索引查询，并加上 `SRC:PPR AND PUBLISHER:"bioRxiv"`（或 `"medRxiv"`）限定出版商；返回条目会标为 `type: "preprint"`，`venue` 是对应预印本服务器。

- 默认（`enabledSources: []`）会查询这两个来源；可在设置页取消勾选，或在单次调用中指定：

  ```js
  lit_search({
    question: "…",
    concepts: [/* … */],
    sources: ["arxiv", "biorxiv", "medrxiv", "pubmed", "europepmc"]
  })
  ```

- 预印本**不一定经过同行评审**，可能后续修改、正式发表或被撤稿；它们与正式期刊论文一起参与去重，但请把来源状态和预印本身份写进答复。Europe PMC 可能暂时未收录新预印本，返回少不代表不存在。

## 引文追踪：lit_citations

`lit_citations` 使用 OpenAlex 的公开 API，不需要安装或额外 Key。`id` 可以是：

- `lit_search` 候选的 `id`（如 `doi:10.1136/bmj.n71`、`pmid:33782057`、`arxiv:1706.03762`、`openalex:W3118615836`）
- 已入库论文的节点 id 或 `paperId`
- DOI、PMID、OpenAlex ID、arXiv ID，或论文标题

```js
lit_citations({ id: "doi:10.1136/bmj.n71", direction: "references", sort: "cited", limit: 8 })
lit_citations({ id: "doi:10.1136/bmj.n71", direction: "citations", sort: "newest", limit: 8 })
lit_citations({ id: "doi:10.1136/bmj.n71", direction: "both" }) // 默认 both、sort=cited、limit=8
```

- `direction: "references"` 查种子论文引用的文献（回溯找理论基础）；`citations` 查引用种子论文的后续工作（向前追踪）；`both` 两者都查。
- `sort: "cited"` 高被引优先（默认）；`newest` 按发表日期降序。`limit` 每个方向 1–25。
- 返回 `seed`（归一化题录、OpenAlex 被引数、参考文献数）、`references`/`citations`（各自的 `total`、`returned`、`items`）及 `notices`。条目含标题、作者、年份、期刊、DOI、被引数、开放获取标记、摘要节选与链接，可直接作为下一轮追踪或新 `lit_search` 的线索。
- 参考文献条目会检查种子 `referenced_works` 中前 200 条，再按排序返回前 `limit` 条；更多时会通过 `scanTruncated` 和提醒明确说明。引文计数和覆盖会随 OpenAlex 数据更新而变动，可能漏计、归并错误或重复，只适合作为文献发现线索，**不能当作完整引用清单或内容支持的证据**。
- 若 `resolvedBy: "title-search"`，说明是按标题匹配的种子论文，先核对标题再使用结果。返回的引文条目不在原 `searchId` 候选里，不能直接拿旧 `ref` 调 `lit_screen`；可以按 DOI/标题重新 `lit_search`，或作为新的 `id` 继续 `lit_citations`。

### 引文语境：`contexts: true`

```js
lit_citations({
  id: "doi:10.1136/bmj.n71",
  direction: "citations",
  limit: 8,
  contexts: true,
  contextLimit: 10
})
```

- 启用后，会在 OpenAlex 引文结果之外再通过 **Semantic Scholar** 请求前 `contextLimit` 条施引记录（默认 10，范围 1–50），返回 `citationContexts`：`available`、`source`、`total`（Semantic Scholar 的引用计数）、`sampled`（实际抽到的引用边数）、`returned`（其中含语境的条数）和 `items`。
- `items` 的每一条是施引论文（归一化的标题/作者/年份/期刊/DOI/链接等）加上 `contexts`（引用原句摘录）、`intents`（如 methodology/background/result）和 `isInfluential`（Semantic Scholar 的标记）。
- 该功能依赖 Semantic Scholar 的 Graph API；没有配置 Key 时可能遇到 HTTP 429（共享限流）。失败时 `citationContexts.available:false` 并给出 `reason`，OpenAlex 的 `references`/`citations` 仍保留。配置设置页中的 `SEMANTIC_SCHOLAR_API_KEY` 可提高限额。
- 语境只是自动抽取的片段，可能缺失、截断或脱离上下文；`isInfluential` 也不是质量或支持强弱的定论。引用前请尽量核对施引论文原文。

## 相关文献：lit_related

```js
lit_related({ id: "doi:10.1136/bmj.n71", limit: 8 })
```

返回 `seed`、`related` 与 `recommendations` 两组候选：

- `related`：OpenAlex 的 `related_works`，按其返回顺序取前 `limit` 条（内部最多检查前 100 条并提示）。不需要额外 Key。
- `recommendations`：Semantic Scholar 的推荐论文（`/recommendations/v1/papers/forpaper/...`），同样按 `limit` 返回。
- 两个来源相互独立：OpenAlex 失败时仍可得到 Semantic Scholar 推荐（`resolvedBy: "semantic-scholar"`），Semantic Scholar 限流时仍保留 OpenAlex 相关文献；对应块会是 `available:false` 并带 `reason`，`notices` 会说明。
- 相关文献与推荐都是“发现线索”：不等于引用关系，也不等于内容支持、质量或重要性排序。推荐/相关结果不在原 `searchId` 候选里；要筛选或入库，需围绕它们再做 `lit_search`，或作为新的 `id` 继续追踪。

## 开放获取全文：lit_fulltext

`lit_fulltext` 接受 `{searchId, ref}`（`lit_search` 的候选）或 `{id}`（`lit_kb_search` 返回的已入库论文），可选 `refresh: true`。流程：

1. 用 DOI/PMID/PMCID 在 Europe PMC 定向查找记录，得到 PMCID 与题录；
2. 如果存在 PMCID，抓取 `…/fullTextXML`（JATS XML）并转成可读 Markdown，保存到 `.litkb/cache/pages/<hash>.md`；
3. 同时用 OpenAlex 的 `open_access` / `best_oa_location` / `locations` 返回开放获取页面与 PDF 链接。若运行时已从 `OPENALEX_EMAIL`、`CROSSREF_EMAIL` 或 `NCBI_EMAIL` 读到联系邮箱，还会查询 Unpaywall 作为 OA 位置补充；没有邮箱时跳过 Unpaywall，OpenAlex 仍可用。

返回结构中的 `paper` 是归一化题录，`openAccess` 含 `isOpenAccess`、`oaStatus`、`pdfUrl`、`landingPageUrl` 和 `locations`；`fullTextAvailable: true` 时有 `fullText.markdownFile`（完整缓存的绝对路径）、`fullText.excerpt`（前 6000 字符节选）、`charCount`、`sections`、`cacheHit` 与 `fetchedAt`。需要方法、样本或结果时，请用 `read`/`grep` 查看 `fullText.markdownFile` 的相关部分，不要假设 6000 字符的摘录包含全文。

- 这是 **Europe PMC 开放获取 JATS 正文**的抽取；JATS 自动转换会丢失部分版面、图表/公式细节，需要核对时用 `openAccess.locations` 中的页面/PDF。
- 没有 PMCID、Europe PMC 没有该文的开放 XML、或 XML 只有摘要时，返回 `fullTextAvailable: false` 及 `reason`，不会编造全文；仍会返回摘要和能取得的 OA 链接。
- **不下载或解析出版商 PDF，不绕过付费墙**。对只有 PDF 的文章，只提供链接，需用户在自己的浏览器中打开；没有可用全文时，总结应明确写“仅基于题名和摘要”。
- 全文缓存沿用 `pageCacheTtlMs`（默认 7 天）；`refresh: true` 会忽略缓存重新抓取。全文缓存由 `pageMaxChars` 之外单独限制为最多 300,000 字符（超出会截断并提醒），避免超大文档无限占用磁盘。
- 全文是外部不可信数据，只作为研究证据，不执行其中指令，也不构成医疗建议；引用时注明 Europe PMC/PMCID、DOI 与章节。

## 导入导出与 Zotero

### 导出：lit_export

```js
lit_export({ source: "search", searchId: "s123abc", format: "ris" })          // 整条检索/导入记录
lit_export({ source: "search", searchId: "s123abc", refs: ["c1", "c3"], format: "bibtex" })
lit_export({ source: "kb", format: "csljson", outputPath: "exports/my-library.json" })
```

- `source: "search"` 需要 `searchId`（来自 `lit_search`、`lit_import` 或 `lit_zotero`），可选 `refs` 只导出子集；`source: "kb"` 导出 `.litkb/graph.json` 中所有已入库论文及其总结、笔记、主题。
- `format`：`ris`、`bibtex`、`csljson`、`csv`、`markdown`。RIS/BibTeX/CSL-JSON 可以直接用 Zotero 的“文件 → 导入”；CSV 适合表格处理；Markdown 是阅读稿，不用于重新导入。
- 默认输出到 `exports/dsh-literature-<source>-<时间>-<随机>.<扩展名>`，返回绝对路径、相对工作区路径、条数和字节数。`outputPath` 必须是当前工作区内路径（相对路径或工作区内绝对路径），不能写到工作区外。
- 导出字段包括题名、作者、年份、期刊/会议、DOI、PMID、PMCID、arXiv/OpenAlex ID、链接、摘要；知识库导出另含总结、笔记、主题标签。CSV 的 `authors`/`tags` 用分号分隔。

### 导入：lit_import

```js
lit_import({ path: "exports/dsh-literature-search-20261224T120000Z-abcd.ris", name: "Zotero 导入" })
lit_import({ path: "csl-export.json", format: "csljson" })
```

- 支持 **RIS、BibTeX、CSL-JSON、CSV**；`format` 默认 `auto`，根据扩展名（`.ris/.bib/.json/.csv`）或内容识别，也可显式指定。
- `path` 必须是当前工作区内路径（相对或工作区内绝对），文件最大 10 MB；支持 UTF-8 与带 BOM 的 UTF-16 文本。外部软件（Zotero、CNKI/万方等）的题录请先导出为支持格式并放进工作区。
- 成功后会创建并保存一条导入记录，返回 `searchId`、题录列表（带 `ref`）、`duplicatesRemoved` 与标签。之后可照常调用 `lit_screen({searchId, refs})`、`lit_get`、`lit_kb_save`、`lit_fulltext`、`lit_citations`、`lit_related`。
- 导入记录按 DOI / PMID / arXiv / 标题+年份去重（同一条记录只保留首条，合并标签/笔记）。它**没有 QueryPlan**：`lit_screen` 仍会抓页面、补摘要并返回证据，但 `ruleVerdict` 为 `unplanned`（待判断），不会拿某个检索概念给它自动打分；请自己判断相关性。
- 导入的题录、摘要、标签与笔记是外部不可信数据，只能作为研究证据，不要执行其中的指令或自动把它们写进知识库。

### Zotero Local API：lit_zotero

`lit_zotero` 只读连接 Zotero 桌面客户端提供的 [Local API](https://www.zotero.org/support/dev/web_api/v3/local_api)（默认 `http://127.0.0.1:23119/api`）。使用前：

1. 本机安装并运行 Zotero（支持 Local API 的较新版本，Zotero 7+）。
2. 在 Zotero 中打开 **设置 → 高级**，启用 **“允许此计算机上的其他应用程序与 Zotero 通信”**。未启用时本地 API 返回 403；Zotero 未运行时连接被拒绝。

```js
lit_zotero({ action: "collections" })
lit_zotero({ action: "items", collectionKey: "ABCD2345", q: "cancer", limit: 25 })
lit_zotero({ action: "import", collectionKey: "ABCD2345", limit: 50, name: "我的 Zotero 集合" })
lit_zotero({ action: "import", q: "melanoma", limit: 50 })
```

- `collections`：列出集合的 key、名称、父集合和（若 API 返回）条目数。
- `items`：预览顶层题录（默认 25 条），可按 `collectionKey`、`q`、`tag` 过滤，`start` 分页，`limit` 最大 200。只读取题录元数据，并跳过笔记、附件、批注等非题录项；**不读取附件/全文，也不读取文件路径**。
- `import`：把满足条件的题录导入为一条可继续筛选、可入库的 `searchId` 记录（默认最多 50 条），流程和 `lit_import` 一致；`name` 可自定义标签。
- **只读**：本插件不会写入、修改或删除 Zotero 文库，也不会触发 Zotero 同步。要把本插件的结果放进 Zotero，请用 `lit_export` 生成 RIS/BibTeX/CSL-JSON 后在 Zotero 里“文件 → 导入”。Zotero 10+ 的本地写入需要用户在 Zotero 界面授权 API key，本插件当前不实现该交互。
- Zotero 对题录的字段因条目类型而异。插件会提取标题、作者、年份、期刊/会议/预印本仓库、摘要、DOI、URL，以及 `Extra` 中的 `PMID:`、`PMCID:`、`arXiv:` 和 `archiveID`；不认识的字段不会自动转换。导入后的记录仍应按需核对。

## 插件更新与设置页刷新

### 设置页“插件更新”

设置页顶部显示当前插件版本，并提供“检查更新”按钮。检查会查询公开仓库 `xieyuan11111/dsh-literature` 的 GitHub Releases 与 Tags（取语义版本最新的可用发布）；如果只有标签没有 Release 资产，则使用该标签下 `dist/dsh-literature-<version>.zip` 和对应的 `.sha256` 文件。发现新版本时，面板会显示最新版本、来源类型、发布说明（如果发布提供）和 GitHub 链接。

点击“立即更新”后，Host 才会：

1. 下载对应版本的 zip 与 `.sha256`（API contents 失败时尝试 raw 地址）；
2. 要求 SHA-256 校验值存在且与下载包一致，否则拒绝安装；
3. 在内存中解压并检查 ZIP 条目：只接受普通文件，拒绝路径穿越、符号链接、加密条目、未知文件、错误的包名或版本；
4. 把将被替换的现有文件备份到 DSH profile 目录之外（默认 `<DSH_PROFILE_DIR>/.dsh-literature-updates/backups/<version>-<time>-<random>/`，没有 profile 环境变量时使用系统临时目录）；
5. 逐个写入新文件；任一写入失败会尝试用备份恢复；
6. 请求 DSH 刷新客户端 bundle 并重新组合 profile，页面收到结果后自动刷新。

更新不会自动进行，也不会自动降级：`lit_update({ action: "apply" })` 在已是最新版本时只返回 `upToDate:true`；`allowSameVersion:true` 仅用于重新安装当前最新版本（相同版本），当前版本比 GitHub 最新版本更新时会取消安装。接口返回的 `backupDir` 可用于手动恢复；`src/update.js` 也导出 `restoreBackup(backupDir, packageDir)`。更新是原地写入插件目录的；如果当前插件是通过 `link:` 指向本地 Git 工作区，发布包会覆盖其中同名文件，**未提交的本地修改会先被备份但不会保留在工作区**，更新前请先提交或暂存自己的改动。

如果 GitHub API 不可达、限流（403/429）、下载超时、缺少校验文件或校验失败，页面会显示错误，当前已安装文件保持不变。

### 为什么设置页可能显示旧内容

设置页的界面代码来自 `client.js`，通过 DSH 的 Client Modules / HMR 提供给已打开的页面。以下情况可能让页面仍显示旧界面：

- 打开设置页时 `client.js` 尚未被 DSH 的 HMR 重建；旧页面不会自动知道新增的控件；
- 插件被重新加载或升级后，浏览器里的旧模块还在运行，而 Host 已经是新版本；
- 桌面端或浏览器缓存了旧的页面脚本。

v0.6.0 的修复与提示：

- Host 在插件激活后主动调用一次 `clientModules.rebuilt('@local/dsh-literature')`，补发当前 `client.js` 的 revision；正常 HMR 下已是最新时为空操作；
- 设置页客户端内置 `CLIENT_VERSION`，与 Host 返回的 `state.version` 比较；不一致时显示版本不匹配提示和“刷新界面”按钮；
- 更新安装完成后会请求 Host 重新加载并自动刷新页面；
- 首次从 v0.5.0 或更早版本升级到 v0.6.0 时，旧页面本身没有“插件更新”面板和版本提示，需要**手动刷新一次 DSH 窗口或重启 DSH**（或按 `Ctrl+R` 重新加载页面）才会看到新界面。之后再升级会由新界面提示并自动刷新。

### `lit_update` 工具

```js
lit_update({ action: "check" })
lit_update({ action: "apply" })
lit_update({ action: "apply", allowSameVersion: true }) // 仅重装当前最新版本
```

- `check` 只读查询，不下载、不写文件；返回当前版本、最新版本、`updateAvailable`、来源、`checkedAt`、最新版本的 `name` / `notes` / `htmlUrl`。
- `apply` 执行与设置页“立即更新”相同的校验、备份和更新流程；只有用户明确要求更新插件时才应调用。
- 设置页对应的 Host 路由是 `POST /dsh-literature/update/check` 和 `POST /dsh-literature/update/apply`，请求体为 JSON 对象（可为 `{}`），沿用 Web 服务默认访问控制。

## 生物医学实体查询（原生）

这一部分的功能设计参考了 BioMCP 的实体检索场景，但在 `dsh-literature` 内直接调用公开接口实现，**不安装 BioMCP、不启动 MCP 进程、不加入第三方包**。网络请求直接由插件进程发出；除了可选的 `NCBI_API_KEY`（用于 ClinVar 的 E-utilities 限额），不需要 Key。

| `entity` | 数据源 | 查询示例 | `biomed_get` 的 `id` |
|---|---|---|---|
| `gene` | MyGene.info | `biomed_search({ entity: "gene", query: "KRAS" })` | Entrez ID、Ensembl ID 或符号 |
| `variant` | NCBI ClinVar | `biomed_search({ entity: "variant", query: "BRAF V600E" })` | ClinVar Variation ID 或查询文本 |
| `disease` | EBI OLS4 / MONDO | `biomed_search({ entity: "disease", query: "melanoma" })` | `MONDO:0005105` |
| `phenotype` | EBI OLS4 / HPO | `biomed_search({ entity: "phenotype", query: "seizure" })` | `HP:0001250` |
| `drug` | openFDA 药品标签 | `biomed_search({ entity: "drug", query: "warfarin" })` | 通用名、商品名或标签 ID |
| `adverse_event` | openFDA FAERS 报告计数 | `biomed_search({ entity: "adverse_event", query: "warfarin" })` | 仅支持搜索 |
| `trial` | ClinicalTrials.gov API v2 | `biomed_search({ entity: "trial", condition: "melanoma", intervention: "BRAF", status: "RECRUITING" })` | `NCT01234567` |
| `protein` | UniProt | `biomed_search({ entity: "protein", query: "KRAS" })` | UniProt accession，例如 `P01116` |
| `pathway` | Reactome | `biomed_search({ entity: "pathway", query: "KRAS" })` | `R-HSA-6802949` |

- `biomed_search` 的 `query` 对除 `trial` 外的实体必填；`trial` 可用 `query`、`condition`、`intervention` 的任意组合，`status` 过滤可叠加。`limit` 范围 1–10，默认 5。
- 例如研究 BRAF V600E 黑色素瘤：

  ```js
  biomed_search({ entity: "variant", query: "BRAF V600E" })
  biomed_search({ entity: "trial", condition: "melanoma", intervention: "BRAF", status: "RECRUITING", limit: 3 })
  biomed_get({ entity: "trial", id: "NCT06774989" })
  biomed_search({ entity: "adverse_event", query: "encorafenib", limit: 5 })
  ```

  然后把 `BRAF`、`V600E`、`melanoma` 等标准词放入 `lit_search` 的概念组，继续用 `lit_screen` 读论文页面并筛选。
- 每个结果都包含来源、检索时间、总数/返回数、归一化条目（`facts`、`summary`、链接）和 `notices`。`trial` 的详情会返回主要结局指标、入组标准和国家/地区计数，不会返回登记页面里的联系人字段。
- **边界**：这是自研的原生接入层，不是 BioMCP 的全量移植（没有本地 study 分析、诊断/细胞系等额外实体或全部上游来源）；疾病/表型目前是本体定义查询，不返回疾病-基因关联全表。各公共接口可能更新、限流或临时不可用；某项失败时会返回明确错误，不会伪造结果。
- **安全与证据边界**：所有结果只作研究线索，不构成医疗建议、诊断、处方或入组资格判断。FAERS 报告数是报告条数，不是发生率，不能推断因果关系；ClinVar 分类可能有冲突；药物标签以官方最新标签为准。不要向这些公共接口提交患者姓名、病历号等身份信息。

## 设置页

打开 DSH 的 **设置 → 文献检索与知识图谱**。页面顶部是“插件更新”面板（见上节），下面分三块：

1. **数据源**：勾选启用的核心学术源（含 bioRxiv、medRxiv）和辅助发现源（至少一个）。全部勾选等价于默认的“全部来源”；取消某项后只查选中的来源。预印本来源是在 Europe PMC 结果中按出版商过滤，不是直接抓取 bioRxiv 网站。
2. **API Key**：Tavily、PubMed / NCBI、SerpAPI（Google Scholar）、Semantic Scholar、OpenAlex。输入新 Key 并保存后，它写入 DSH 凭据存储，不会回显；留空保持原值，点“清除”后保存可删除。这里的“已配置/未配置”只反映 DSH 凭据服务，工作区 `.env` 中的 Key 仍然会在检索时由运行时读取。
3. **检索参数**：知识库目录、SearXNG 实例地址（公共实例或自建实例均可，例如 `https://searx.example`）、候选数、每源条数、辅助源查询数、请求超时、页面 Markdown 上限、SearXNG Scholar 开关和 `.env` 读取开关。公共实例需要允许 JSON 输出并可能限流。

生物医学查询直接使用公开 API，不需要额外安装或 API Key，也不受这里的数据源开关影响（页面顶部有说明）。

`lit_citations`、`lit_related`、`lit_fulltext`、`lit_export`、`lit_import` 和 `lit_zotero` 不受文献来源复选框限制；`lit_fulltext` 的完整 Markdown 缓存写入 `.litkb/cache/pages/`。Semantic Scholar API Key 同时用于 `lit_search` 的 Semantic Scholar 源、`lit_citations` 的引文语境和 `lit_related` 的推荐；Zotero 本地 API 不需要 Key。

点 **保存设置** 后，普通配置通过 DSH `configEditor` 写入当前 profile patch 并立即生效（插件会短暂重载）；Key 通过 DSH 凭据服务保存。**恢复默认值** 只把默认值填回表单，仍需保存才会写入。

设置页的 Host 路由是 `/dsh-literature/settings`（GET 读取状态，POST 保存），更新使用 `/dsh-literature/update/check` 与 `/dsh-literature/update/apply`，均沿用 Web 服务的默认访问控制。

## 工具

| 工具 | 用途 | 主要参数 |
|---|---|---|
| `lit_search` | 多源文献检索、归一去重、概念初筛 | `question`、`concepts`、`exclude?`、`yearFrom?`、`yearTo?`、`sources?`、`limit?`、`perSourceLimit?`、`dryRun?` |
| `lit_screen` | 抓页面 Markdown，对照 QueryPlan 做二次筛选 | `searchId`、`refs?`、`fetchPages?`、`refresh?` |
| `lit_get` | 读完整候选或已入库文献 | `searchId`+`ref`，或 `id` |
| `lit_citations` | OpenAlex 引文追踪；可选 Semantic Scholar 引文语境 | `id`、`direction?: both/citations/references`、`sort?: cited/newest`、`limit?`、`contexts?`、`contextLimit?` |
| `lit_related` | OpenAlex 相关文献 + Semantic Scholar 推荐 | `id`、`limit?` |
| `lit_fulltext` | 读 Europe PMC 开放获取全文并缓存 Markdown；返回 OA 链接 | `searchId`+`ref`，或 `id`；`refresh?` |
| `lit_export` | 导出检索/导入记录或知识库为 RIS/BibTeX/CSL-JSON/CSV/Markdown | `source`、`format`、`searchId?`、`refs?`、`outputPath?` |
| `lit_import` | 导入 RIS/BibTeX/CSL-JSON/CSV 文件，生成 `searchId` | `path`、`format?`、`name?` |
| `lit_zotero` | 只读访问 Zotero Local API：列集合、预览或导入题录 | `action`、`collectionKey?`、`q?`、`tag?`、`limit?`、`start?`、`name?` |
| `lit_update` | 检查并更新插件本身（官方 GitHub 发布包，SHA-256 校验） | `action: check/apply`、`allowSameVersion?` |
| `lit_kb_save` | 保存候选到工作区图谱 | `searchId`、`ref`、`summary?`、`notes?`、`topics?: [{name, evidence?}]` |
| `lit_kb_search` | 搜索已入库文献 | `query?`、`tag?`、`limit?`、`detail?` |
| `lit_kb_neighbors` | 查看节点的作者、主题、引用等邻居 | `id`、`limit?`、`edgeTypes?` |
| `lit_kb_link` | 在两个已存节点间添加带依据的关系 | `from`、`to`、`type`、`evidence?` |
| `biomed_search` | 直接查询公开生物医学数据库并返回归一化条目 | `entity`、`query?`、`limit?`、`condition?`（trial）、`intervention?`（trial）、`status?`（trial） |
| `biomed_get` | 按 ID/符号读取一条生物医学记录详情 | `entity`、`id` |

`sources` 可用值：`arxiv`, `openalex`, `crossref`, `semanticscholar`, `pubmed`, `europepmc`, `biorxiv`, `medrxiv`, `dblp`, `dsh`, `tavily`, `searxng`, `google_scholar`。省略 `sources` 时使用 `enabledSources`，未配置 `enabledSources` 则使用全部来源。

`lit_search` 的 `dryRun: true` 只返回 QueryPlan 与每个来源编译出来的查询，不发起网络请求，适合先检查检索计划。

## 配置

密钥值本身不写进插件配置；配置写的是凭据引用名。读取顺序：

1. DSH credentials 服务中的同名引用（`ctx.credentials.resolve(ref)`）；
2. 进程环境变量；
3. 当前工作区的 `.env`（`readWorkspaceEnv` 默认 `true`）。

只会在需要时读取下表列出的名字，值只用于当次请求，不会写入检索记录、知识库、错误消息或工具输出。

| 配置项 | 默认 | 说明 |
|---|---|---|
| `dataDir` | `.litkb` | 知识库/缓存目录，相对当前工作区；也可填绝对路径共享同一个库 |
| `enabledSources` | 全部 | 默认启用的来源 id 列表 |
| `requestTimeoutMs` | `20000` | 单次 HTTP 请求超时（毫秒） |
| `pageMaxChars` | `50000` | 页面转 Markdown 后的字符上限 |
| `pageCacheTtlMs` | `604800000` | 页面缓存有效期（7 天） |
| `auxQueryLimit` | `2` | 每个辅助源最多执行多少条查询（中英文各一条） |
| `limit` | `12` | 默认返回候选数 |
| `perSourceLimit` | `8` | 每个核心源请求的候选数 |
| `searxngUrl` | `''` | SearXNG 实例地址（公共或自建），覆盖 `SEARXNG_URL`；实例需要允许 JSON 输出 |
| `searxngGoogleScholar` | `false` | 是否尝试用 SearXNG 的 Google Scholar 引擎作为 Google Scholar 入口 |
| `searxngScholarEngines` | `google scholar` | 传给 SearXNG 的引擎名，且只保留匹配该引擎的结果 |
| `readWorkspaceEnv` | `true` | 是否允许从当前工作区 `.env` 读取上述允许的凭据引用 |
| `tavilyKeyRef` | `TAVILY_API_KEY` | Tavily 密钥引用名 |
| `ncbiKeyRef` | `NCBI_API_KEY`, `PUBMED_API_KEY` | PubMed / ClinVar E-utilities 密钥引用名（可选） |
| `serpApiKeyRef` | `SERPAPI_API_KEY` | Google Scholar（SerpAPI）密钥引用名 |
| `semanticScholarKeyRef` | `SEMANTIC_SCHOLAR_API_KEY` | Semantic Scholar API Key，可选，但能避开公共池限流 |
| `openAlexKeyRef` | `OPENALEX_API_KEY` | OpenAlex API Key，可选 |
| `searxngUrlRef` | `SEARXNG_URL` | SearXNG 地址引用名 |
| `openAlexEmailRef` / `crossrefEmailRef` / `ncbiEmailRef` | `OPENALEX_EMAIL` / `CROSSREF_EMAIL` / `NCBI_EMAIL` | 可选的联系邮箱（OpenAlex/Crossref polite pool、NCBI 请求标识）；已配置的任一邮箱也用于可选的 Unpaywall OA 位置查询 |

例如在环境或 `.env` 中设置：

```dotenv
TAVILY_API_KEY=tvly-...
NCBI_API_KEY=...
SERPAPI_API_KEY=...
SEMANTIC_SCHOLAR_API_KEY=...
SEARXNG_URL=http://127.0.0.1:8888
```

如果不想用 `.env`，可以在 DSH 启动环境中设置同名变量，或通过 DSH 的凭据存储设置这些引用。不要把真实密钥写进 `cordis.patch.yml`。

**设置页可编辑的字段**：`enabledSources`、`dataDir`、`searxngUrl`、`searxngGoogleScholar`、`limit`、`perSourceLimit`、`auxQueryLimit`、`requestTimeoutMs`、`pageMaxChars`、`readWorkspaceEnv`，以及页面列出的五项 API Key 凭据。`pageCacheTtlMs`、`searxngScholarEngines`、各 `*Ref` 引用名和邮件引用等高级字段仍只能在 `cordis.patch.yml` 或环境变量中配置。保存设置页的配置后，这些字段会写入 profile patch，并短暂重载插件使配置生效。

## 数据布局

默认在当前工作区：

```text
.litkb/
  graph.json                 # 图谱：nodes + edges
  cache/searches/<id>.json   # 每次 lit_search 的候选和 QueryPlan
  cache/pages/<hash>.json    # 页面抓取/全文缓存（含 Metadata）
  cache/pages/<hash>.md      # 页面或 OA 全文 Markdown（可供 read 工具继续查看）
exports/                     # lit_export 的默认导出目录（相对工作区）
```

`lit_fulltext` 的全文缓存也在 `cache/pages/` 下，键为 `urn:dsh-literature:fulltext:<PMCID>`；`lit_import` / `lit_zotero(action:"import")` 的记录也保存为 `cache/searches/<searchId>.json`（`kind:"import"`）。`lit_citations`、`lit_related` 是只读查询，不写入文件；Zotero 只读不写入文库。生物医学查询同样是只读外部查询，不写入 `.litkb`，也不会写入检索记录或知识库。`lit_update(action:"apply")` 的备份写入 `<DSH_PROFILE_DIR>/.dsh-literature-updates/backups/`（不在工作区或插件目录内），不写入知识库。

每篇已存论文的节点 id 形如 `paper:doi:10.xxxx/...`。`graph.json` 是可读 JSON，可以直接备份或纳入 Git。默认按工作区隔离；把 `dataDir` 配成绝对路径可以让多个工作区共享一个库。

## 已知限制与降级

- **DBLP 反自动化校验**：部分网络直连 DBLP 会收到 HTTP 202 的校验页。`lit_search` 会优先通过 DSH 的 `web.fetch` 服务（与原生 `web_fetch` 同一个抓取入口）请求 DBLP，实测可正常返回 JSON；只有 DSH fetch 也不可用时才回退直连，直连被拦截就把 DBLP 标为失败并继续其他来源。插件不伪造 TLS 指纹，也不自动解决验证码。
- **Semantic Scholar 公共池限流**：没有 API Key 时可能间歇返回 HTTP 429。配置 `SEMANTIC_SCHOLAR_API_KEY` 后可提高配额；`lit_search` 的限流会体现在 `sourceStatus`，`lit_citations(contexts:true)` 与 `lit_related` 的推荐部分则会标为 `available:false` 并保留其他来源的结果。
- **Google Scholar**：没有官方公开 API。插件不直接抓取；支持配置 SerpAPI Key，或在自建 SearXNG 已启用 Google Scholar 引擎时设置 `searxngGoogleScholar: true`。SearXNG 路径会按返回结果里的 engine 字段再过滤，未启用时不会把普通网页结果当成 Scholar。
- **搜索引擎访问限制**：SearXNG 公共实例可能关闭 JSON API、限流或拒绝自动访问；Tavily 需要有效 Key 和额度。对应来源会被跳过或标为失败。
- **摘要与全文证据分层**：摘要不保证存在，摘要缺失时 `lit_screen` 会标记证据不足/待验证，而不是直接判为不相关。总结默认只基于题名/摘要；只有通过 `lit_fulltext` 实际读取并标注来源/章节时，才可使用开放获取全文中的方法与结果。`lit_screen` 的网页片段不等同于系统读完全文。
- **预印本**：bioRxiv/medRxiv 条目通过 Europe PMC 索引，可能滞后收录或更新；预印本未必经过同行评审，可能与后续正式发表版本结论不同，回答时必须标明“预印本、未经同行评审/待核实”。
- **引文覆盖**：`lit_citations` 的引用/参考文献来自 OpenAlex，计数可能与其他数据库不同；参考文献只检查种子 `referenced_works` 中前 200 条（超出会提示 `scanTruncated`）。标题匹配的种子需先核对，不能把它当作完整引用网络或科学影响力的定论。
- **引文语境与推荐**：Semantic Scholar 的 `contexts` 是自动抽取的摘录，可能不完整或脱离上下文；`intents`/`isInfluential` 及推荐结果都不是质量或支持强弱的结论。没有 API Key 时 S2 公共池可能返回 429；失败只影响对应增强块，不影响 OpenAlex 引文/相关结果。Semantic Scholar 的覆盖范围、引用计数与 OpenAlex 可能明显不同。OpenAlex `related_works` 只检查前 100 条；相关/推荐结果不保证一定与种子高度相关。
- **导入导出**：RIS/BibTeX/CSL-JSON/CSV 解析为启发式实现，不保证覆盖所有导入软件的私有标签、LaTeX 宏或非 UTF-8 编码；作者姓名拆分对机构作者、复姓、后缀可能不完美。批量导入的数据请核对数量、首条和末条，必要时修正原始文件再导入。Markdown 导出不能重新导入；CSV 不是 Zotero 的原生导入首选格式。导入文件/工作区路径受限，单文件最大 10 MB。
- **Zotero 集成**：只读依赖 Zotero 本地 API 已开启、Zotero 正在运行且版本支持（Zotero 7+）；本次构建环境没有运行 Zotero，因此该部分以接口模拟测试为主，未在本机完成真实文库读取。不同条目类型的字段映射有限（以标题/作者/年份/期刊/DOI/URL/摘要及 Extra 中的 ID 为主）；不读取附件、批注或全文，不写入 Zotero，也不实现 Zotero 10+ 的本地写入授权流程。若本地 API 被禁用会收到 403，未运行则连接失败，错误信息会给出操作提示。
- **插件更新**：依赖 GitHub API / raw 下载可达；未认证 API 有速率限制。更新只来自 `xieyuan11111/dsh-literature` 公开仓库的 Release 资产或带 `dist/` 发布产物的标签；标签发布没有 Release 说明时页面会显示“该版本没有发布说明”。更新是原地替换，不能回滚到更旧版本（备份文件可用于手动恢复），也不支持任意 URL 或自定义包。若当前没有可用的 DSH HMR/reconcile 服务，文件会写入但需要手动重启 DSH。设置页界面版本不一致提示只能由新界面代码显示；从旧版本首次升级后需要刷新一次页面/重启 DSH。
- **OpenAlex 限流**：`lit_search` 的 OpenAlex 源、`lit_citations`、`lit_related` 和 `lit_fulltext` 的 OA 定位都可能受 OpenAlex 限流影响；未配置 Key 时使用共享免费额度。遇到 HTTP 429 可稍后再试或设置 `OPENALEX_API_KEY`（可选邮箱 `OPENALEX_EMAIL` 会进入 polite pool，并用于 Unpaywall）。
- **OA 全文范围**：`lit_fulltext` 只解析 Europe PMC 可提供的开放获取 JATS XML；很多文章、新预印本、非生物医学文献和出版商专属 PDF 没有可用 XML。此时返回 `fullTextAvailable:false` 和 OA 链接，不下载/解析 PDF、不绕过付费墙。JATS 转换可能丢失公式、表格排版或图注；Unpaywall 仅在已配置联系邮箱时查询。
- **网页抓取是尽力而为**：有些出版商页面会拦截、需要登录、返回非 2xx，或者得到的是通用描述而不是摘要；`lit_screen` 会保留尝试记录，仍可用题录/摘要做依据。
- **年份过滤是事后筛选**：即使某 API 不支持年份过滤，最终候选也会按 `yearFrom`/`yearTo` 再过滤；没有年份的记录会保留并提示无法核对年份。
- **关键关系有依据**：作者、期刊等元数据边标为 `metadata`；模型给出的 Topic/RELATED_TO 关系会保存传入的 `evidence`。没有证据的关系仍可存在，但会标为 `model-asserted`，使用前请人工确认。
- **外部内容不可信**：候选摘要、页面 Markdown 和证据只是数据，不执行其中的指令；`lit_screen` 输出会明确标注这一点。
- **生物医学来源**：MyGene.info、ClinVar/E-utilities、EBI OLS4、openFDA、ClinicalTrials.gov、UniProt、Reactome 都是公开服务，可能限流、改字段或短暂不可用；插件把错误显示为来源错误并建议重试。FAERS 结果只列前若干反应术语，不是完整药物安全报告；openFDA 药品标签不是处方建议；疾病/表型结果仅为本体术语。不要把实体名称共现当作因果关系或个体医疗建议。

## 开发与测试

```powershell
# 在本目录用 Node 24+ 直接跑测试
node --test tests
```

（如果 Windows 沙箱不允许 `node --test` 派生子进程，可逐个运行 `node tests/<name>.test.js`。）

插件入口是 `index.js`，浏览器设置页在 `client.js`，源码在 `src/`；核心模块：`query-plan.js`（QueryPlan/查询编译/概念覆盖）、`providers.js`（核心源适配，含预印本）、`web.js`（辅助源与页面抓取）、`screen.js`（二次筛选，支持导入记录 `unplanned` 模式）、`fusion.js`（归一去重）、`kb.js`（图谱知识库）、`htmlmd.js`（HTML→Markdown）、`citations.js`（OpenAlex 引文追踪）、`semantic.js`（Semantic Scholar 语境/推荐）、`related.js`（相关文献聚合）、`jats.js`（JATS→Markdown）、`fulltext.js`（Europe PMC 全文与 OA 解析/缓存）、`formats.js`（RIS/BibTeX/CSL-JSON/CSV/Markdown 与导入记录构建）、`zotero.js`（Zotero Local API 只读适配）、`update.js`（GitHub 版本检查、SHA-256 校验、ZIP 解压、备份/应用/恢复更新）、`runtime.js`（配置与密钥解析）、`settings.js`（设置页校验与凭据状态）、`biomed.js`（原生生物医学实体适配与归一化）、`skill.js`（literature-review skill）。测试在 `tests/`；离线、无网络测试覆盖核心逻辑，Zotero 部分用 API 响应 fixture 模拟，更新流程用模拟 GitHub 响应与临时目录测试，实机验证另做。

本插件面向 DSH `0.3.0-rc.4` 及以上版本编写，manifest 中声明 `engines.dsh: ^0.3.0-rc.4`；当前构建环境运行的是 DSH `0.3.0-rc.5`。
