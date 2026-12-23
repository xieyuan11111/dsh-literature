# 文献检索与知识图谱（@local/dsh-literature）

一个以检索为核心的 DeepSeek Harness 插件：把研究问题拆成结构化的检索计划，查询 7 个核心学术源和可选的网页发现源，把候选页面转成 Markdown 做二次相关性筛选，最后把确认过的文献以仅基于题名和摘要的方式总结并存入本地轻量图谱知识库。v0.3.0 起还内置了生物医学实体查询（基因、变异、疾病、表型、药物、不良事件、临床试验、蛋白、通路），**不需要安装 BioMCP**。

公开仓库：<https://github.com/xieyuan11111/dsh-literature>

## 能力概览

- **QueryPlan**：概念组拆分（组间 AND、组内 OR）、中英文同义词、缩写、排除词、年份范围。Agent 按随插件提供的 `literature-review` skill 引导完成规划。
- **核心学术源**：arXiv、OpenAlex、Crossref、Semantic Scholar、PubMed、Europe PMC、DBLP。
- **辅助发现源（可选）**：DSH 原生 `web_search`、Tavily、SearXNG、Google Scholar。
- **第二次筛选**：`lit_screen` 通过 DSH 的网页抓取服务获取候选的落地页/摘要页并转成 Markdown，计算概念覆盖、给出原文证据和规则判定，同时补齐缺失的摘要。
- **总结**：`literature-review` skill 规定只基于题名和摘要输出结构化摘要，并标注“仅基于题名和摘要”。
- **轻量图谱知识库**：每篇文献为 Paper 节点，另有 Author / Venue / Topic 节点；边为 `AUTHORED_BY`、`PUBLISHED_IN`、`HAS_TOPIC`、`CITES`、`RELATED_TO`。默认存在当前工作区的 `.litkb/graph.json`，无外部数据库或依赖。
- **没有做的事**：不解析 PDF 全文、不直接爬 Google Scholar、不内置任何 API Key。
- **原生生物医学查询（v0.3.0）**：`biomed_search` / `biomed_get` 直接访问 MyGene.info、NCBI ClinVar、EBI OLS4（MONDO/HPO）、openFDA、ClinicalTrials.gov、UniProt 和 Reactome；不需要安装 BioMCP、不需要额外 API Key，也没有新增运行时依赖。

## 安装

这是一个 Host + Web Client bundle，没有构建步骤和第三方依赖。在 DSH 中通过 **Plugin Manager → 添加插件** 选择本目录，或让 DSH 使用 `plugin_manager` 的 `install_bundle` 指向本目录。安装后插件会影响当前 profile 的所有会话，并在设置侧栏增加“文献检索与知识图谱”页面。

从分发的 `dsh-literature-0.3.0.zip` 安装时，先解压出里面的 `dsh-literature` 目录（确认该目录下直接有 `package.json`、`cordis.patch.yml` 和 `client.js`），再把**这个目录**作为本地插件添加；不要直接选择 zip 文件。

也可以直接克隆源码仓库，然后添加其中的 `dsh-literature` 目录（本仓库根目录就是插件目录）：

```powershell
git clone https://github.com/xieyuan11111/dsh-literature.git
```

仓库的 `dist/` 目录中有已构建的 `dsh-literature-0.3.0.zip` 及 SHA-256 文件（历史版本也保留）。

## 日常使用

直接用自然语言让 Agent 找文献，例如：

> 用 literature-review 帮我找近三年关于大语言模型辅助学术写作的实证研究，先给我看检索计划，再找十来篇候选。

Agent 会加载 `literature-review` skill，按以下顺序工作：

1. 拆分研究问题，为每个概念组给出中英文同义词，构造 QueryPlan；
2. 调用 `lit_search`，并行查询可用的核心源和辅助源；
3. 用返回的 `searchId` 和 `refs` 调 `lit_screen` 抓页面 Markdown 并做二次判定；
4. 对用户确认的文献做结构化摘要（仅基于题名与摘要）；
5. 用户确认保存后调用 `lit_kb_save` 写入图谱。

检索结果会明确列出来源状态；限流、被拦截或未配置 Key 的来源会显示为失败或跳过。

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

打开 DSH 的 **设置 → 文献检索与知识图谱**。页面分三块：

1. **数据源**：勾选启用的核心学术源和辅助发现源（至少一个）。全部勾选等价于默认的“全部来源”；取消某项后只查选中的来源。
2. **API Key**：Tavily、PubMed / NCBI、SerpAPI（Google Scholar）、Semantic Scholar、OpenAlex。输入新 Key 并保存后，它写入 DSH 凭据存储，不会回显；留空保持原值，点“清除”后保存可删除。这里的“已配置/未配置”只反映 DSH 凭据服务，工作区 `.env` 中的 Key 仍然会在检索时由运行时读取。
3. **检索参数**：知识库目录、SearXNG 实例地址（公共实例或自建实例均可，例如 `https://searx.example`）、候选数、每源条数、辅助源查询数、请求超时、页面 Markdown 上限、SearXNG Scholar 开关和 `.env` 读取开关。公共实例需要允许 JSON 输出并可能限流。

生物医学查询直接使用公开 API，不需要额外安装或 API Key，也不受这里的数据源开关影响（页面顶部有说明）。

点 **保存设置** 后，普通配置通过 DSH `configEditor` 写入当前 profile patch 并立即生效（插件会短暂重载）；Key 通过 DSH 凭据服务保存。**恢复默认值** 只把默认值填回表单，仍需保存才会写入。

设置页的 Host 路由是 `/dsh-literature/settings`（GET 读取状态，POST 保存），沿用了 Web 服务的默认访问控制。

## 工具

| 工具 | 用途 | 主要参数 |
|---|---|---|
| `lit_search` | 多源文献检索、归一去重、概念初筛 | `question`、`concepts`、`exclude?`、`yearFrom?`、`yearTo?`、`sources?`、`limit?`、`perSourceLimit?`、`dryRun?` |
| `lit_screen` | 抓页面 Markdown，对照 QueryPlan 做二次筛选 | `searchId`、`refs?`、`fetchPages?`、`refresh?` |
| `lit_get` | 读完整候选或已入库文献 | `searchId`+`ref`，或 `id` |
| `lit_kb_save` | 保存候选到工作区图谱 | `searchId`、`ref`、`summary?`、`notes?`、`topics?: [{name, evidence?}]` |
| `lit_kb_search` | 搜索已入库文献 | `query?`、`tag?`、`limit?`、`detail?` |
| `lit_kb_neighbors` | 查看节点的作者、主题、引用等邻居 | `id`、`limit?`、`edgeTypes?` |
| `lit_kb_link` | 在两个已存节点间添加带依据的关系 | `from`、`to`、`type`、`evidence?` |
| `biomed_search` | 直接查询公开生物医学数据库并返回归一化条目 | `entity`、`query?`、`limit?`、`condition?`（trial）、`intervention?`（trial）、`status?`（trial） |
| `biomed_get` | 按 ID/符号读取一条生物医学记录详情 | `entity`、`id` |

`sources` 可用值：`arxiv`, `openalex`, `crossref`, `semanticscholar`, `pubmed`, `europepmc`, `dblp`, `dsh`, `tavily`, `searxng`, `google_scholar`。省略 `sources` 时使用 `enabledSources`，未配置 `enabledSources` 则使用全部来源。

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
| `openAlexEmailRef` / `crossrefEmailRef` / `ncbiEmailRef` | `OPENALEX_EMAIL` / `CROSSREF_EMAIL` / `NCBI_EMAIL` | 可选的联系邮箱（OpenAlex/Crossref polite pool、NCBI 请求标识） |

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
  cache/pages/<hash>.json    # 页面抓取缓存（含 Metadata）
  cache/pages/<hash>.md      # 页面 Markdown（可供 read 工具继续查看）
```

生物医学查询是只读外部查询，不写入 `.litkb`，也不会写入检索记录或知识库。

每篇已存论文的节点 id 形如 `paper:doi:10.xxxx/...`。`graph.json` 是可读 JSON，可以直接备份或纳入 Git。默认按工作区隔离；把 `dataDir` 配成绝对路径可以让多个工作区共享一个库。

## 已知限制与降级

- **DBLP 反自动化校验**：部分网络直连 DBLP 会收到 HTTP 202 的校验页。`lit_search` 会优先通过 DSH 的 `web.fetch` 服务（与原生 `web_fetch` 同一个抓取入口）请求 DBLP，实测可正常返回 JSON；只有 DSH fetch 也不可用时才回退直连，直连被拦截就把 DBLP 标为失败并继续其他来源。插件不伪造 TLS 指纹，也不自动解决验证码。
- **Semantic Scholar 公共池限流**：没有 API Key 时可能持续返回 HTTP 429。配置 `SEMANTIC_SCHOLAR_API_KEY` 后可提高配额；限流会体现在 `sourceStatus`。
- **Google Scholar**：没有官方公开 API。插件不直接抓取；支持配置 SerpAPI Key，或在自建 SearXNG 已启用 Google Scholar 引擎时设置 `searxngGoogleScholar: true`。SearXNG 路径会按返回结果里的 engine 字段再过滤，未启用时不会把普通网页结果当成 Scholar。
- **搜索引擎访问限制**：SearXNG 公共实例可能关闭 JSON API、限流或拒绝自动访问；Tavily 需要有效 Key 和额度。对应来源会被跳过或标为失败。
- **只看题名和摘要**：不解析 PDF，不保证摘要存在；摘要缺失时 `lit_screen` 会标记证据不足/待验证，而不是直接判为不相关。总结不得写成读过全文。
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

插件入口是 `index.js`，浏览器设置页在 `client.js`，源码在 `src/`；核心模块：`query-plan.js`（QueryPlan/查询编译/概念覆盖）、`providers.js`（核心源适配）、`web.js`（辅助源与页面抓取）、`screen.js`（二次筛选）、`fusion.js`（归一去重）、`kb.js`（图谱知识库）、`htmlmd.js`（HTML→Markdown）、`runtime.js`（配置与密钥解析）、`settings.js`（设置页校验与凭据状态）、`biomed.js`（原生生物医学实体适配与归一化）、`skill.js`（literature-review skill）。新增测试在 `tests/biomed.test.js`。

本插件面向当前运行中的 DSH `0.3.0-rc.4` 编写，manifest 中声明 `engines.dsh: ^0.3.0-rc.4`。
