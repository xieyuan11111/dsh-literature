// @local/dsh-literature — browser half.
//
// Settings → Literature search & knowledge graph: edit source toggles,
// retrieval defaults and API-key credentials. The page talks to the plugin's
// same-origin Host route; it never imports a Harness Client package and never
// receives an API-key value back from the Host.

window.__ModuleLoader__.load({
  id: '@local/dsh-literature',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'dsh-literature.settings'
    const ROUTE = 'dsh-literature/settings'
    const UPDATE_CHECK_ROUTE = 'dsh-literature/update/check'
    const UPDATE_APPLY_ROUTE = 'dsh-literature/update/apply'
    const CLIENT_VERSION = '0.6.0'
    const SOURCE_KEY = {
      arxiv: 'sourceArxiv',
      openalex: 'sourceOpenalex',
      crossref: 'sourceCrossref',
      semanticscholar: 'sourceSemanticscholar',
      pubmed: 'sourcePubmed',
      europepmc: 'sourceEuropepmc',
      biorxiv: 'sourceBiorxiv',
      medrxiv: 'sourceMedrxiv',
      dblp: 'sourceDblp',
      dsh: 'sourceDsh',
      tavily: 'sourceTavily',
      searxng: 'sourceSearxng',
      google_scholar: 'sourceGoogleScholar',
    }
    const CRED_DESC = {
      tavily: 'credTavilyDesc',
      ncbi: 'credNcbiDesc',
      serpapi: 'credSerpapiDesc',
      semanticScholar: 'credSemanticScholarDesc',
      openalex: 'credOpenalexDesc',
    }

    const EN = {
      title: 'Literature search & knowledge graph',
      description: 'Configure sources, retrieval defaults and API keys for the literature plugin.',
      biomedHint: 'Biomedical entity lookup (genes, variants, trials, drugs and more) queries public databases directly — no extra install, API key, or source switch needed.',
      toolsHint: 'Citation contexts, related papers, import/export and Zotero local import work independently of the source toggles. Zotero must be running with its local API enabled; this plugin only reads Zotero metadata.',
      updateTitle: 'Plugin updates',
      updateHint: 'Checks the public GitHub repository. Updates are downloaded only after you choose Update now, verified with SHA-256, and the replaced files are backed up first.',
      currentVersion: 'Current version: v{version}',
      checkUpdate: 'Check for updates',
      checkingUpdate: 'Checking…',
      upToDate: 'You are up to date (v{version}).',
      updateAvailable: 'Version {version} is available (you have {current}).',
      updateNotesLabel: 'Release notes',
      updateNow: 'Update now',
      updating: 'Downloading and verifying…',
      updateAppliedReloading: 'Updated to v{version}. Refreshing the interface…',
      updateAppliedRestart: 'Updated to v{version}. Restart DSH to finish loading the new version.',
      updateFailed: 'Update failed: {message}',
      refreshUi: 'Reload interface',
      uiVersionMismatch: 'This settings interface is v{client}, but the plugin is v{host}. Reload the interface to see the latest settings.',
      updateSourceTag: 'GitHub tag artifact',
      updateSourceRelease: 'GitHub Release',
      updateNoNotes: 'No release notes were published for this version.',
      updateBackupNote: 'Replaced files are backed up outside the plugin directory.',
      updateUnsaved: 'Save or discard your unsaved settings changes before updating.',
      versionLabel: 'Version {version}',
      loading: 'Loading settings…',
      loadError: 'Could not load settings: {message}',
      retry: 'Retry',
      save: 'Save settings',
      saving: 'Saving…',
      saved: 'Settings saved. New searches use them immediately.',
      saveFailed: 'Could not save: {message}',
      reset: 'Restore defaults',
      resetHint: 'Defaults were filled into the form only. Choose Save settings to persist them. API keys are not changed.',
      sourcesTitle: 'Sources',
      sourcesHint: 'All sources are enabled by default; turn off what you do not need (keep at least one). Core sources provide structured metadata and discovery sources add web leads.',
      coreSources: 'Core academic sources',
      auxSources: 'Discovery sources',
      sourcesRequired: 'Keep at least one source enabled.',
      keysTitle: 'API keys',
      keysHint: 'Keys are stored in the DSH credential store and are never shown again. Leave a field blank to keep an existing key. Status reflects DSH credentials; workspace .env files are read separately at search time.',
      keyConfigured: 'Configured',
      keyMissing: 'Not configured',
      keyPlaceholderNew: 'Enter a new key',
      keyPlaceholderKeep: 'Configured — leave blank to keep',
      keyClear: 'Clear',
      keyUndoClear: 'Undo',
      keyClearAria: 'Clear the {name} API key',
      keyUndoClearAria: 'Undo clearing the {name} API key',
      keyWillClear: 'Will clear on save',
      keyRef: 'Ref: {ref}',
      credTavilyDesc: 'Tavily — optional web discovery source.',
      credNcbiDesc: 'NCBI E-utilities key for PubMed / ClinVar (optional).',
      credSerpapiDesc: 'SerpAPI key for Google Scholar (optional).',
      credSemanticScholarDesc: 'Semantic Scholar API key — raises rate limits.',
      credOpenalexDesc: 'OpenAlex API key (optional).',
      paramsTitle: 'Retrieval parameters',
      paramsHint: 'These defaults apply to new lit_search calls. Per-call arguments can override them.',
      dataDirLabel: 'Knowledge base folder',
      dataDirHint: 'Relative to the current workspace (default .litkb), or an absolute path to share one library.',
      limitLabel: 'Candidate limit',
      limitHint: 'Final candidates returned by lit_search (1–30).',
      perSourceLabel: 'Per-source limit',
      perSourceHint: 'Results fetched from each core source (1–20).',
      auxQueryLabel: 'Queries per discovery source',
      auxQueryHint: 'Up to 4 queries per optional source (default 2).',
      timeoutLabel: 'Request timeout (ms)',
      timeoutHint: 'Single HTTP request timeout, 3000–120000.',
      pageMaxCharsLabel: 'Page Markdown cap (chars)',
      pageMaxCharsHint: 'Maximum Markdown characters kept per fetched page, 2000–200000.',
      searxngLabel: 'SearXNG instance URL',
      searxngPlaceholder: 'Public or self-hosted instance URL',
      searxngHint: 'Accepts a public or self-hosted instance, e.g. https://searx.example. Leave blank to use SEARXNG_URL. Public instances may disable the JSON API or rate-limit.',
      searxngScholarLabel: 'Use SearXNG Google Scholar engine',
      searxngScholarHint: 'Only results actually returned by the Google Scholar engine are kept.',
      readEnvLabel: 'Read API keys from workspace .env',
      readEnvHint: 'When enabled, lit_* tools also read the recognised key names from <workspace>/.env.',
      readonlyConfig: 'Plugin configuration cannot be edited in this profile (configEditor is unavailable).',
      readonlyCredentials: 'The DSH credential store is unavailable; API keys cannot be edited here.',
      invalidNumber: '{field}: enter an integer from {min} to {max}.',
      invalidUrl: 'SearXNG URL must start with http:// or https://.',
      invalidDataDir: 'Knowledge base folder cannot be longer than 240 characters.',
      invalidKey: 'API keys cannot contain line breaks.',
      dirty: 'Unsaved changes',
      savedReloadFailed: 'Settings were saved, but re-reading them failed: {message}. Try reloading the page.',
      sourceArxiv: 'arXiv', sourceOpenalex: 'OpenAlex', sourceCrossref: 'Crossref',
      sourceSemanticscholar: 'Semantic Scholar', sourcePubmed: 'PubMed', sourceEuropepmc: 'Europe PMC',
      sourceBiorxiv: 'bioRxiv', sourceMedrxiv: 'medRxiv',
      sourceDblp: 'DBLP', sourceDsh: 'DSH web search', sourceTavily: 'Tavily',
      sourceSearxng: 'SearXNG', sourceGoogleScholar: 'Google Scholar',
    }

    const ZH = {
      title: '文献检索与知识图谱',
      description: '配置文献插件的数据源、检索参数和 API Key。',
      biomedHint: '生物医学实体查询（基因、变异、临床试验、药物等）直接查询公开数据库，无需额外安装或 API Key，也不受上方文献来源开关影响。',
      toolsHint: '引文语境、相关文献、导入导出与 Zotero 本地导入不受上方来源开关影响。使用 Zotero 集成前请打开 Zotero 并启用本地 API；本插件只读取 Zotero 题录元数据，不修改文库。',
      updateTitle: '插件更新',
      updateHint: '从公开 GitHub 仓库检查新版本。只有点击“立即更新”才会下载；更新包会先通过 SHA-256 校验，并先备份将被替换的文件。',
      currentVersion: '当前版本：v{version}',
      checkUpdate: '检查更新',
      checkingUpdate: '正在检查…',
      upToDate: '当前已是最新版本（v{version}）。',
      updateAvailable: '发现新版本 v{version}（当前 v{current}）。',
      updateNotesLabel: '更新说明',
      updateNow: '立即更新',
      updating: '正在下载并校验…',
      updateAppliedReloading: '已更新到 v{version}，正在刷新界面…',
      updateAppliedRestart: '已更新到 v{version}，请重启 DSH 完成加载。',
      updateFailed: '更新失败：{message}',
      refreshUi: '刷新界面',
      uiVersionMismatch: '设置界面版本为 v{client}，但插件当前为 v{host}。请刷新界面以显示最新设置。',
      updateSourceTag: 'GitHub 标签发布产物',
      updateSourceRelease: 'GitHub Release',
      updateNoNotes: '该版本没有发布说明。',
      updateBackupNote: '被替换的文件已备份到插件目录之外。',
      updateUnsaved: '请先保存或放弃未保存的设置更改，再执行更新。',
      versionLabel: '版本 {version}',
      loading: '正在读取设置…',
      loadError: '读取设置失败：{message}',
      retry: '重试',
      save: '保存设置',
      saving: '保存中…',
      saved: '设置已保存，新的检索会立即使用这些设置。',
      saveFailed: '保存失败：{message}',
      reset: '恢复默认值',
      resetHint: '默认值只填入了表单；点击“保存设置”后才会生效。不会改动 API Key。',
      sourcesTitle: '数据源',
      sourcesHint: '数据源默认全部启用；可以关闭不需要的源（至少保留一个）。核心学术源提供结构化题录，辅助发现源补充网页线索。',
      coreSources: '核心学术源',
      auxSources: '辅助发现源',
      sourcesRequired: '至少启用一个来源。',
      keysTitle: 'API Key',
      keysHint: 'Key 会存入 DSH 凭据库，保存后不再回显。要保留已有 Key，请把输入框留空。此状态只反映 DSH 凭据；各工作区的 .env 在检索时另行读取。',
      keyConfigured: '已配置',
      keyMissing: '未配置',
      keyPlaceholderNew: '输入新的 Key',
      keyPlaceholderKeep: '已配置——留空则保持不变',
      keyClear: '清除',
      keyUndoClear: '撤销',
      keyClearAria: '清除 {name} API Key',
      keyUndoClearAria: '撤销清除 {name} API Key',
      keyWillClear: '保存时清除',
      keyRef: '引用名：{ref}',
      credTavilyDesc: 'Tavily——可选的网页发现源。',
      credNcbiDesc: 'PubMed / ClinVar 的 NCBI E-utilities Key（可选）。',
      credSerpapiDesc: 'Google Scholar 的 SerpAPI Key（可选）。',
      credSemanticScholarDesc: 'Semantic Scholar API Key——提高调用限额。',
      credOpenalexDesc: 'OpenAlex API Key（可选）。',
      paramsTitle: '检索参数',
      paramsHint: '这些默认值用于之后新的 lit_search 调用；单次调用可以用参数覆盖。',
      dataDirLabel: '知识库目录',
      dataDirHint: '相对当前工作区（默认 .litkb），也可填绝对路径共享同一个库。',
      limitLabel: '候选数量上限',
      limitHint: 'lit_search 最终返回的候选数（1–30）。',
      perSourceLabel: '每个来源的条数',
      perSourceHint: '每个核心源最多取的条数（1–20）。',
      auxQueryLabel: '每个辅助源的查询数',
      auxQueryHint: '每个可选来源最多执行的查询数（默认 2，最大 4）。',
      timeoutLabel: '请求超时（毫秒）',
      timeoutHint: '单个 HTTP 请求的超时，3000–120000。',
      pageMaxCharsLabel: '页面 Markdown 上限（字符）',
      pageMaxCharsHint: '每张抓取页面保留的 Markdown 字符上限，2000–200000。',
      searxngLabel: 'SearXNG 实例地址',
      searxngPlaceholder: '公共实例或自建实例的 URL',
      searxngHint: '支持公共实例或自建实例，例如 https://searx.example——留空则使用 SEARXNG_URL。公共实例可能关闭 JSON API 或限流。',
      searxngScholarLabel: '使用 SearXNG 的 Google Scholar 引擎',
      searxngScholarHint: '只保留确实由 Google Scholar 引擎返回的结果。',
      readEnvLabel: '从工作区 .env 读取 API Key',
      readEnvHint: '开启时，lit_* 工具还会读取 <workspace>/.env 中已识别的 Key 名称。',
      readonlyConfig: '当前 profile 无法编辑插件配置（configEditor 不可用）。',
      readonlyCredentials: 'DSH 凭据服务不可用；这里无法编辑 API Key。',
      invalidNumber: '{field}：请输入 {min}–{max} 的整数。',
      invalidUrl: 'SearXNG 地址必须以 http:// 或 https:// 开头。',
      invalidDataDir: '知识库目录不能超过 240 个字符。',
      invalidKey: 'API Key 不能包含换行。',
      dirty: '有未保存的更改',
      savedReloadFailed: '设置已保存，但重新读取失败：{message}。请刷新页面或重试。',
      sourceArxiv: 'arXiv', sourceOpenalex: 'OpenAlex', sourceCrossref: 'Crossref',
      sourceSemanticscholar: 'Semantic Scholar', sourcePubmed: 'PubMed', sourceEuropepmc: 'Europe PMC',
      sourceBiorxiv: 'bioRxiv', sourceMedrxiv: 'medRxiv',
      sourceDblp: 'DBLP', sourceDsh: 'DSH 网页搜索', sourceTavily: 'Tavily',
      sourceSearxng: 'SearXNG', sourceGoogleScholar: 'Google Scholar',
    }

    const CSS = `
.dsl-settings {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  max-width: 760px;
  padding: 16px 18px 24px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.5;
}
.dsl-settings *, .dsl-settings *::before, .dsl-settings *::after { box-sizing: border-box; }
.dsl-header { display: flex; flex-direction: column; gap: 4px; }
.dsl-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dsl-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsl-version { border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; padding: 1px 8px; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.dsl-desc, .dsl-hint { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsl-form { display: flex; flex-direction: column; gap: 14px; }
.dsl-card { display: flex; flex-direction: column; gap: 10px; padding: 14px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
.dsl-card-title { margin: 0; font-size: 13px; line-height: 18px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsl-group-title { margin: 4px 0 0; font-size: 11.5px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.dsl-source-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 16px; }
.dsl-check { display: flex; align-items: center; gap: 7px; min-height: 24px; color: var(--dsw-alias-label-primary); cursor: pointer; }
.dsl-check input { accent-color: var(--dsw-alias-brand-primary); width: 14px; height: 14px; margin: 0; }
.dsl-check:has(input:disabled) { opacity: .65; cursor: default; }
.dsl-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 16px; }
.dsl-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dsl-field-wide { grid-column: 1 / -1; }
.dsl-label { font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsl-input { width: 100%; height: 32px; padding: 0 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 7px; outline: none; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 13px; }
.dsl-input:focus { border-color: var(--dsw-alias-brand-primary); }
.dsl-input:disabled { opacity: .6; cursor: default; }
.dsl-input::placeholder { color: var(--dsw-alias-label-secondary); opacity: .7; }
.dsl-key-row { display: flex; flex-direction: column; gap: 5px; padding-top: 10px; border-top: 1px solid var(--dsw-alias-border-l1); }
.dsl-key-row:first-of-type { padding-top: 0; border-top: none; }
.dsl-key-head { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
.dsl-key-name { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsl-chip { display: inline-flex; align-items: center; border: 1px solid currentColor; border-radius: 999px; padding: 1px 7px; font-size: 10.5px; line-height: 16px; }
.dsl-chip-ok { color: var(--dsw-alias-state-success-primary); }
.dsl-chip-missing { color: var(--dsw-alias-state-idle-primary); }
.dsl-chip-warn { color: var(--dsw-alias-state-warn-primary); }
.dsl-key-controls { display: flex; align-items: center; gap: 8px; }
.dsl-key-controls .dsl-input { flex: 1 1 auto; min-width: 0; }
.dsl-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.dsl-dirty { font-size: 12px; color: var(--dsw-alias-state-warn-primary); }
.dsl-btn { display: inline-flex; align-items: center; justify-content: center; height: 32px; padding: 0 14px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: transparent; color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 13px; font-weight: 500; line-height: 1; cursor: pointer; }
.dsl-btn:hover { opacity: .88; }
.dsl-btn:disabled { opacity: .5; cursor: default; }
.dsl-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsl-btn-primary { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); }
.dsl-btn-subtle { height: 24px; padding: 0 8px; border-color: var(--dsw-alias-border-l2); font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.dsl-notice { display: flex; gap: 8px; padding: 9px 11px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; font-size: 12px; line-height: 18px; }
.dsl-notice-ok { border-color: var(--dsw-alias-state-success-primary); color: var(--dsw-alias-state-success-primary); }
.dsl-notice-error { border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }
.dsl-notice-info { color: var(--dsw-alias-label-secondary); }
.dsl-card-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.dsl-update-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dsl-update-meta { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsl-update-notes { margin: 0; padding: 8px 10px; max-height: 140px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dsl-update-link { color: var(--dsw-alias-brand-primary); text-decoration: none; }
.dsl-update-link:hover { text-decoration: underline; }
.dsl-empty { color: var(--dsw-alias-label-secondary); }
@media (max-width: 640px) {
  .dsl-grid, .dsl-source-grid { grid-template-columns: 1fr; }
}
`

    function isObject(value) {
      return typeof value === 'object' && value !== null && !Array.isArray(value)
    }

    function text(value) {
      return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value)
    }

    function intOr(value, fallback) {
      const number = Number(value)
      return Number.isInteger(number) ? number : fallback
    }

    function normalizeState(raw) {
      const source = isObject(raw) ? raw : {}
      const cfg = isObject(source.config) ? source.config : {}
      const defaults = isObject(source.defaults) ? source.defaults : cfg
      const config = {
        enabledSources: Array.isArray(cfg.enabledSources) ? cfg.enabledSources.filter(id => typeof id === 'string') : [],
        dataDir: text(cfg.dataDir),
        searxngUrl: text(cfg.searxngUrl),
        searxngGoogleScholar: cfg.searxngGoogleScholar === true,
        limit: intOr(cfg.limit, 12),
        perSourceLimit: intOr(cfg.perSourceLimit, 8),
        auxQueryLimit: intOr(cfg.auxQueryLimit, 2),
        requestTimeoutMs: intOr(cfg.requestTimeoutMs, 20000),
        pageMaxChars: intOr(cfg.pageMaxChars, 50000),
        readWorkspaceEnv: cfg.readWorkspaceEnv !== false,
      }
      const defaultConfig = {
        enabledSources: Array.isArray(defaults.enabledSources) ? defaults.enabledSources.filter(id => typeof id === 'string') : [],
        dataDir: text(defaults.dataDir) || '.litkb',
        searxngUrl: text(defaults.searxngUrl),
        searxngGoogleScholar: defaults.searxngGoogleScholar === true,
        limit: intOr(defaults.limit, 12),
        perSourceLimit: intOr(defaults.perSourceLimit, 8),
        auxQueryLimit: intOr(defaults.auxQueryLimit, 2),
        requestTimeoutMs: intOr(defaults.requestTimeoutMs, 20000),
        pageMaxChars: intOr(defaults.pageMaxChars, 50000),
        readWorkspaceEnv: defaults.readWorkspaceEnv !== false,
      }
      const sources = Array.isArray(source.sources)
        ? source.sources.filter(item => isObject(item) && typeof item.id === 'string').map(item => ({
            id: item.id,
            kind: item.kind === 'aux' ? 'aux' : 'core',
          }))
        : []
      const credentials = Array.isArray(source.credentials)
        ? source.credentials.filter(item => isObject(item) && typeof item.id === 'string').map(item => ({
            id: item.id,
            label: text(item.label),
            refs: Array.isArray(item.refs) ? item.refs.filter(ref => typeof ref === 'string') : [],
            configured: item.configured === true,
            source: typeof item.source === 'string' ? item.source : null,
            writable: item.writable === true,
          }))
        : []
      return {
        version: text(source.version) || '',
        config,
        defaults: defaultConfig,
        sources,
        credentials,
        canEditConfig: source.canEditConfig === true,
        canEditCredentials: source.canEditCredentials === true,
      }
    }

    function cloneConfig(config) {
      return Object.assign({}, config, { enabledSources: Array.isArray(config.enabledSources) ? [...config.enabledSources] : [] })
    }

    function normalizeUpdateInfo(raw) {
      const source = isObject(raw) ? raw : {}
      const latest = isObject(source.latest) ? source.latest : {}
      const asset = isObject(source.asset) ? source.asset : {}
      return {
        currentVersion: text(source.currentVersion),
        latestVersion: text(source.latestVersion) || text(latest.version),
        updateAvailable: source.updateAvailable === true,
        source: text(source.source),
        checkedAt: text(source.checkedAt),
        latest: {
          version: text(latest.version) || text(source.latestVersion),
          tag: text(latest.tag),
          name: text(latest.name),
          publishedAt: text(latest.publishedAt),
          notes: text(latest.notes),
          htmlUrl: text(latest.htmlUrl),
        },
        asset: {
          name: text(asset.name),
          size: Number.isFinite(Number(asset.size)) ? Number(asset.size) : null,
        },
      }
    }

    async function requestJson(path, init) {
      const options = isObject(init) ? init : {}
      const headers = Object.assign({ accept: 'application/json' }, isObject(options.headers) ? options.headers : {})
      const response = await fetch(path, Object.assign({ cache: 'no-store', credentials: 'same-origin' }, options, { headers }))
      let payload = null
      try { payload = await response.json() } catch { payload = null }
      if (!response.ok) {
        const message = isObject(payload) && text(payload.message) !== '' ? text(payload.message) : 'HTTP ' + String(response.status)
        const failure = new Error(message)
        failure.code = isObject(payload) ? text(payload.code) : ''
        throw failure
      }
      return payload
    }

    const inject = ['slots', 'locale']

    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(() => {
        const disposeEn = ctx.locale.register(NS, 'en', EN)
        const disposeZh = ctx.locale.register(NS, 'zh', ZH)
        return () => { disposeZh(); disposeEn() }
      }, `${NS}: dictionaries`)

      function sourceLabel(id, translate) {
        return translate(SOURCE_KEY[id] || id)
      }

      function SettingsPage(props) {
        const translate = props && typeof props.t === 'function' ? props.t : t
        const alive = React.useRef(true)
        const [state, setState] = React.useState(null)
        const [draft, setDraft] = React.useState(null)
        const [keyDrafts, setKeyDrafts] = React.useState({})
        const [clearKeys, setClearKeys] = React.useState({})
        const [loading, setLoading] = React.useState(true)
        const [loadError, setLoadError] = React.useState('')
        const [saving, setSaving] = React.useState(false)
        const [notice, setNotice] = React.useState(null)
        const [touched, setTouched] = React.useState(false)
        const [updateInfo, setUpdateInfo] = React.useState(null)
        const [updateBusy, setUpdateBusy] = React.useState(false)
        const [updateApplying, setUpdateApplying] = React.useState(false)
        const [updateError, setUpdateError] = React.useState('')
        const [updateNotice, setUpdateNotice] = React.useState('')

        React.useEffect(() => {
          alive.current = true
          return () => { alive.current = false }
        }, [])

        const adopt = (payload) => {
          const next = normalizeState(payload)
          setState(next)
          setDraft(cloneConfig(next.config))
          setKeyDrafts({})
          setClearKeys({})
          setTouched(false)
        }

        const load = () => {
          setLoading(true)
          setLoadError('')
          return requestJson(ROUTE, { method: 'GET' })
            .then((payload) => {
              if (!alive.current) return
              adopt(payload)
            })
            .catch((error) => {
              if (!alive.current) return
              setLoadError(error && error.message ? error.message : String(error))
            })
            .then(() => { if (alive.current) setLoading(false) })
        }

        React.useEffect(() => { void load() }, [])

        const checkForUpdates = () => {
          if (updateBusy || updateApplying) return
          setUpdateBusy(true)
          setUpdateError('')
          setUpdateNotice('')
          requestJson(UPDATE_CHECK_ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          }).then((payload) => {
            if (!alive.current) return
            const next = normalizeUpdateInfo(payload)
            setUpdateInfo(next)
            if (!next.updateAvailable) {
              setUpdateNotice(translate('upToDate', { version: next.latestVersion || next.currentVersion || state.version }))
            }
          }).catch((error) => {
            if (!alive.current) return
            setUpdateError(translate('updateFailed', { message: error && error.message ? error.message : String(error) }))
          }).then(() => {
            if (alive.current) setUpdateBusy(false)
          })
        }

        const applyUpdate = () => {
          if (updateBusy || updateApplying) return
          setUpdateApplying(true)
          setUpdateError('')
          setUpdateNotice('')
          requestJson(UPDATE_APPLY_ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          }).then((payload) => {
            if (!alive.current) return
            if (payload && payload.updated === false) {
              const current = text(payload.currentVersion) || state.version
              const latest = text(payload.latestVersion) || current
              setUpdateInfo(prev => prev ? Object.assign({}, prev, { updateAvailable: false, currentVersion: current, latestVersion: latest }) : prev)
              setUpdateNotice(translate('upToDate', { version: latest }))
              return
            }
            const version = text(payload && payload.version) || '?'
            setUpdateInfo(prev => prev ? Object.assign({}, prev, { updateAvailable: false, currentVersion: version, latestVersion: version }) : prev)
            setState(prev => prev ? Object.assign({}, prev, { version }) : prev)
            setUpdateNotice(payload && payload.reloadScheduled === true
              ? translate('updateAppliedReloading', { version })
              : translate('updateAppliedRestart', { version }))
            if (payload && payload.reloadScheduled === true) {
              window.setTimeout(() => {
                try { window.location.reload() } catch { /* The user can reload manually. */ }
              }, 1800)
            }
          }).catch((error) => {
            if (!alive.current) return
            setUpdateError(translate('updateFailed', { message: error && error.message ? error.message : String(error) }))
          }).then(() => {
            if (alive.current) setUpdateApplying(false)
          })
        }

        const reloadInterface = () => {
          try { window.location.reload() } catch { /* Ignore unavailable reload. */ }
        }

        const fieldValue = (key, value) => {
          setDraft((prev) => isObject(prev) ? Object.assign({}, prev, { [key]: value }) : prev)
          setTouched(true)
          setNotice(null)
        }

        const toggleSource = (id) => {
          setDraft((prev) => {
            if (!isObject(prev)) return prev
            const exists = prev.enabledSources.includes(id)
            const next = exists ? prev.enabledSources.filter(item => item !== id) : [...prev.enabledSources, id]
            return Object.assign({}, prev, { enabledSources: next })
          })
          setTouched(true)
          setNotice(null)
        }

        const toggleSourceValue = (key) => {
          setDraft((prev) => isObject(prev) ? Object.assign({}, prev, { [key]: !prev[key] }) : prev)
          setTouched(true)
          setNotice(null)
        }

        const setKeyDraft = (id, value) => {
          setKeyDrafts((prev) => Object.assign({}, prev, { [id]: value }))
          setTouched(true)
          setNotice(null)
          setClearKeys((prev) => {
            if (!prev[id]) return prev
            const next = Object.assign({}, prev)
            delete next[id]
            return next
          })
        }

        const stageClear = (id) => {
          setClearKeys((prev) => Object.assign({}, prev, { [id]: true }))
          setKeyDrafts((prev) => Object.assign({}, prev, { [id]: '' }))
          setTouched(true)
          setNotice(null)
        }

        const undoClear = (id) => {
          setClearKeys((prev) => {
            const next = Object.assign({}, prev)
            delete next[id]
            return next
          })
          setTouched(true)
          setNotice(null)
        }

        const validateAndBuild = () => {
          if (!state || !draft) return { error: 'settings are not loaded' }
          const errors = []
          let configPayload
          if (state.canEditConfig) {
            configPayload = {
              enabledSources: [...draft.enabledSources],
              dataDir: text(draft.dataDir).trim(),
              searxngUrl: text(draft.searxngUrl).trim(),
              searxngGoogleScholar: draft.searxngGoogleScholar === true,
              limit: Number(draft.limit),
              perSourceLimit: Number(draft.perSourceLimit),
              auxQueryLimit: Number(draft.auxQueryLimit),
              requestTimeoutMs: Number(draft.requestTimeoutMs),
              pageMaxChars: Number(draft.pageMaxChars),
              readWorkspaceEnv: draft.readWorkspaceEnv === true,
            }
            if (configPayload.enabledSources.length === 0) errors.push(translate('sourcesRequired'))
            const numeric = [
              ['limit', 'limitLabel', 1, 30],
              ['perSourceLimit', 'perSourceLabel', 1, 20],
              ['auxQueryLimit', 'auxQueryLabel', 1, 4],
              ['requestTimeoutMs', 'timeoutLabel', 3000, 120000],
              ['pageMaxChars', 'pageMaxCharsLabel', 2000, 200000],
            ]
            for (const [key, labelKey, min, max] of numeric) {
              const value = configPayload[key]
              if (!Number.isInteger(value) || value < min || value > max) {
                errors.push(translate('invalidNumber', { field: translate(labelKey), min, max }))
              }
            }
            if (configPayload.dataDir.length > 240) errors.push(translate('invalidDataDir'))
            if (configPayload.searxngUrl !== '' && !/^https?:\/\//i.test(configPayload.searxngUrl)) errors.push(translate('invalidUrl'))
          }
          let keys
          if (state.canEditCredentials) {
            keys = {}
            for (const credential of state.credentials) {
              const value = text(keyDrafts[credential.id])
              if (clearKeys[credential.id] === true) {
                keys[credential.id] = { action: 'clear' }
              } else if (value.trim() !== '') {
                if (/[\r\n]/.test(value)) { errors.push(translate('invalidKey')); break }
                keys[credential.id] = { action: 'set', value: value.trim() }
              }
            }
          }
          return { error: errors.length > 0 ? errors.join(' ') : '', config: configPayload, keys }
        }

        const save = async () => {
          if (saving || !state) return
          const built = validateAndBuild()
          if (built.error) {
            setNotice({ kind: 'error', text: built.error })
            return
          }
          const payload = {}
          if (state.canEditConfig) payload.config = built.config
          if (state.canEditCredentials) payload.keys = built.keys
          if (payload.config === undefined && payload.keys === undefined) {
            setNotice({ kind: 'error', text: translate('readonlyConfig') })
            return
          }
          setSaving(true)
          setNotice(null)
          try {
            await requestJson(ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(payload),
            })
            // Saving config restarts the Host plugin. Re-read after that
            // reconciliation so the form shows the effective new state.
            let fresh
            try {
              fresh = await requestJson(ROUTE, { method: 'GET' })
            } catch (readError) {
              if (!alive.current) return
              setNotice({ kind: 'ok', text: translate('savedReloadFailed', { message: readError && readError.message ? readError.message : String(readError) }) })
              return
            }
            if (!alive.current) return
            adopt(fresh)
            setNotice({ kind: 'ok', text: translate('saved') })
          } catch (error) {
            if (!alive.current) return
            setNotice({ kind: 'error', text: translate('saveFailed', { message: error && error.message ? error.message : String(error) }) })
          } finally {
            if (alive.current) setSaving(false)
          }
        }

        const restoreDefaults = () => {
          if (!state || !draft) return
          setDraft(cloneConfig(state.defaults))
          setTouched(true)
          setNotice({ kind: 'info', text: translate('resetHint') })
        }

        if (loading && !state) {
          return h('div', { className: 'dsl-settings' },
            h('style', { key: 'style' }, CSS),
            h('div', { className: 'dsl-header' },
              h('h2', { className: 'dsl-title' }, translate('title')),
              h('p', { className: 'dsl-desc' }, translate('description')),
            ),
            h('div', { className: 'dsl-empty' }, translate('loading')),
          )
        }

        if (!state || !draft) {
          return h('div', { className: 'dsl-settings' },
            h('style', { key: 'style' }, CSS),
            h('div', { className: 'dsl-header' },
              h('h2', { className: 'dsl-title' }, translate('title')),
              h('p', { className: 'dsl-desc' }, translate('description')),
            ),
            h('div', { className: 'dsl-notice dsl-notice-error', role: 'status' }, translate('loadError', { message: loadError || 'unknown error' })),
            h('div', null, h('button', {
              type: 'button', className: 'dsl-btn', disabled: loading, onClick: () => { void load() },
            }, translate('retry'))),
          )
        }

        const configDisabled = saving || !state.canEditConfig
        const credentialDisabled = saving || !state.canEditCredentials
        const noticeElement = notice === null ? null : h('div', {
          className: 'dsl-notice dsl-notice-' + (notice.kind === 'error' ? 'error' : notice.kind === 'ok' ? 'ok' : 'info'),
          role: 'status', 'aria-live': 'polite',
        }, notice.text)

        const coreSources = state.sources.filter(source => source.kind !== 'aux')
        const auxSources = state.sources.filter(source => source.kind === 'aux')

        const sourceCheck = (source) => {
          const checked = draft.enabledSources.includes(source.id)
          return h('label', { className: 'dsl-check', key: source.id, htmlFor: 'dsl-source-' + source.id },
            h('input', {
              id: 'dsl-source-' + source.id,
              type: 'checkbox',
              checked,
              disabled: configDisabled,
              onChange: () => toggleSource(source.id),
            }),
            h('span', null, sourceLabel(source.id, translate)),
          )
        }

        const sourceSection = h('section', { className: 'dsl-card', key: 'sources' },
          h('h3', { className: 'dsl-card-title' }, translate('sourcesTitle')),
          h('p', { className: 'dsl-hint' }, translate('sourcesHint')),
          coreSources.length > 0 ? h('div', { key: 'core-group' },
            h('div', { className: 'dsl-group-title' }, translate('coreSources')),
            h('div', { className: 'dsl-source-grid' }, coreSources.map(sourceCheck)),
          ) : null,
          auxSources.length > 0 ? h('div', { key: 'aux-group' },
            h('div', { className: 'dsl-group-title' }, translate('auxSources')),
            h('div', { className: 'dsl-source-grid' }, auxSources.map(sourceCheck)),
          ) : null,
          state.canEditConfig ? null : h('p', { className: 'dsl-hint' }, translate('readonlyConfig')),
        )

        const keyRows = state.credentials.map((credential) => {
          const willClear = clearKeys[credential.id] === true
          const inputValue = text(keyDrafts[credential.id])
          const descKey = CRED_DESC[credential.id]
          const desc = descKey ? translate(descKey) : ''
          const chipClass = willClear
            ? 'dsl-chip dsl-chip-warn'
            : credential.configured ? 'dsl-chip dsl-chip-ok' : 'dsl-chip dsl-chip-missing'
          const chipText = willClear ? translate('keyWillClear') : credential.configured ? translate('keyConfigured') : translate('keyMissing')
          const controls = willClear
            ? [
                h('span', { key: 'will-clear', className: 'dsl-hint' }, translate('keyWillClear')),
                h('button', {
                  key: 'undo', type: 'button', className: 'dsl-btn dsl-btn-subtle',
                  'aria-label': translate('keyUndoClearAria', { name: credential.label }),
                  disabled: credentialDisabled,
                  onClick: () => undoClear(credential.id),
                }, translate('keyUndoClear')),
              ]
            : [
                h('input', {
                  key: 'input', id: 'dsl-key-' + credential.id, type: 'password', className: 'dsl-input',
                  autoComplete: 'new-password', spellCheck: false,
                  disabled: credentialDisabled,
                  placeholder: translate(credential.configured ? 'keyPlaceholderKeep' : 'keyPlaceholderNew'),
                  value: inputValue,
                  onChange: event => setKeyDraft(credential.id, event.target.value),
                }),
                credential.configured
                  ? h('button', {
                      key: 'clear', type: 'button', className: 'dsl-btn dsl-btn-subtle',
                      'aria-label': translate('keyClearAria', { name: credential.label }),
                      disabled: credentialDisabled,
                      onClick: () => stageClear(credential.id),
                    }, translate('keyClear'))
                  : null,
              ]
          return h('div', { className: 'dsl-key-row', key: credential.id },
            h('div', { className: 'dsl-key-head' },
              willClear
                ? h('span', { className: 'dsl-key-name' }, credential.label)
                : h('label', { className: 'dsl-key-name', htmlFor: 'dsl-key-' + credential.id }, credential.label),
              h('span', { className: chipClass }, chipText),
            ),
            h('p', { className: 'dsl-hint' }, desc + (desc ? ' ' : '') + translate('keyRef', { ref: credential.refs.join(' / ') })),
            h('div', { className: 'dsl-key-controls' }, controls),
          )
        })

        const keysSection = h('section', { className: 'dsl-card', key: 'keys' },
          h('h3', { className: 'dsl-card-title' }, translate('keysTitle')),
          h('p', { className: 'dsl-hint' }, translate('keysHint')),
          ...keyRows,
          state.canEditCredentials ? null : h('p', { className: 'dsl-hint' }, translate('readonlyCredentials')),
        )

        const numberField = (key, labelKey, hintKey, min, max) => h('div', { className: 'dsl-field', key },
          h('label', { className: 'dsl-label', htmlFor: 'dsl-' + key }, translate(labelKey)),
          h('input', {
            id: 'dsl-' + key, type: 'number', className: 'dsl-input', min, max, step: 1,
            disabled: configDisabled,
            value: draft[key],
            onChange: event => fieldValue(key, event.target.value),
          }),
          h('p', { className: 'dsl-hint' }, translate(hintKey)),
        )

        const textField = (key, labelKey, hintKey, placeholder) => h('div', { className: 'dsl-field dsl-field-wide', key },
          h('label', { className: 'dsl-label', htmlFor: 'dsl-' + key }, translate(labelKey)),
          h('input', {
            id: 'dsl-' + key, type: 'text', className: 'dsl-input', spellCheck: false,
            disabled: configDisabled,
            placeholder: placeholder || '',
            value: text(draft[key]),
            onChange: event => fieldValue(key, event.target.value),
          }),
          h('p', { className: 'dsl-hint' }, translate(hintKey)),
        )

        const checkField = (key, labelKey, hintKey) => h('div', { className: 'dsl-field dsl-field-wide', key },
          h('label', { className: 'dsl-check', htmlFor: 'dsl-' + key },
            h('input', {
              id: 'dsl-' + key, type: 'checkbox',
              checked: draft[key] === true,
              disabled: configDisabled,
              onChange: () => toggleSourceValue(key),
            }),
            h('span', null, translate(labelKey)),
          ),
          h('p', { className: 'dsl-hint' }, translate(hintKey)),
        )

        const paramsSection = h('section', { className: 'dsl-card', key: 'params' },
          h('h3', { className: 'dsl-card-title' }, translate('paramsTitle')),
          h('p', { className: 'dsl-hint' }, translate('paramsHint')),
          h('div', { className: 'dsl-grid' },
            textField('dataDir', 'dataDirLabel', 'dataDirHint', '.litkb'),
            textField('searxngUrl', 'searxngLabel', 'searxngHint', translate('searxngPlaceholder')),
            numberField('limit', 'limitLabel', 'limitHint', 1, 30),
            numberField('perSourceLimit', 'perSourceLabel', 'perSourceHint', 1, 20),
            numberField('auxQueryLimit', 'auxQueryLabel', 'auxQueryHint', 1, 4),
            numberField('requestTimeoutMs', 'timeoutLabel', 'timeoutHint', 3000, 120000),
            numberField('pageMaxChars', 'pageMaxCharsLabel', 'pageMaxCharsHint', 2000, 200000),
            checkField('searxngGoogleScholar', 'searxngScholarLabel', 'searxngScholarHint'),
            checkField('readWorkspaceEnv', 'readEnvLabel', 'readEnvHint'),
          ),
        )

        const interfaceMismatch = Boolean(state.version && CLIENT_VERSION !== state.version)
        const updateLink = updateInfo && updateInfo.latest && /^https?:\/\//i.test(updateInfo.latest.htmlUrl) ? updateInfo.latest.htmlUrl : ''
        const updateNotes = updateInfo && updateInfo.latest && updateInfo.latest.notes.trim() !== ''
          ? updateInfo.latest.notes.trim()
          : translate('updateNoNotes')
        const updateSection = h('section', { className: 'dsl-card', key: 'update' },
          h('div', { className: 'dsl-card-head' },
            h('h3', { className: 'dsl-card-title' }, translate('updateTitle')),
            state.version ? h('span', { className: 'dsl-version' }, translate('currentVersion', { version: state.version })) : null,
          ),
          h('p', { className: 'dsl-hint' }, translate('updateHint')),
          interfaceMismatch ? h('div', { className: 'dsl-notice dsl-notice-error', role: 'status' },
            translate('uiVersionMismatch', { client: CLIENT_VERSION, host: state.version }),
            h('button', { type: 'button', className: 'dsl-btn dsl-btn-subtle', onClick: reloadInterface }, translate('refreshUi')),
          ) : null,
          h('div', { className: 'dsl-update-actions' },
            h('button', {
              type: 'button', className: 'dsl-btn',
              disabled: updateBusy || updateApplying || saving,
              onClick: () => { void checkForUpdates() },
            }, updateBusy ? translate('checkingUpdate') : translate('checkUpdate')),
            updateInfo && updateInfo.updateAvailable ? h('button', {
              type: 'button', className: 'dsl-btn dsl-btn-primary',
              disabled: updateBusy || updateApplying || saving || touched,
              onClick: () => { void applyUpdate() },
            }, updateApplying ? translate('updating') : translate('updateNow')) : null,
          ),
          updateError !== '' ? h('div', { className: 'dsl-notice dsl-notice-error', role: 'status' }, updateError) : null,
          updateNotice !== '' ? h('div', { className: 'dsl-notice dsl-notice-ok', role: 'status' }, updateNotice) : null,
          touched ? h('p', { className: 'dsl-hint' }, translate('updateUnsaved')) : null,
          updateInfo && updateInfo.updateAvailable ? h('div', { className: 'dsl-form' },
            h('p', { className: 'dsl-update-meta' }, translate('updateAvailable', { version: updateInfo.latestVersion, current: updateInfo.currentVersion || state.version })),
            h('p', { className: 'dsl-hint' }, (updateInfo.source === 'release' ? translate('updateSourceRelease') : translate('updateSourceTag')) + ' · ' + translate('updateBackupNote')),
            h('p', { className: 'dsl-label' }, translate('updateNotesLabel')),
            h('div', { className: 'dsl-update-notes' }, updateNotes),
            updateLink !== '' ? h('a', { className: 'dsl-update-link', href: updateLink, target: '_blank', rel: 'noreferrer' }, updateLink) : null,
          ) : null,
        )

        const actions = h('div', { className: 'dsl-actions', key: 'actions' },
          touched ? h('span', { className: 'dsl-dirty' }, translate('dirty')) : null,
          h('button', {
            type: 'submit', className: 'dsl-btn dsl-btn-primary',
            disabled: saving || (!state.canEditConfig && !state.canEditCredentials),
          }, saving ? translate('saving') : translate('save')),
          h('button', { type: 'button', className: 'dsl-btn', disabled: saving || !state.canEditConfig, onClick: restoreDefaults }, translate('reset')),
        )

        return h('div', { className: 'dsl-settings' },
          h('style', { key: 'style' }, CSS),
          h('div', { className: 'dsl-header', key: 'header' },
            h('div', { className: 'dsl-title-row' },
              h('h2', { className: 'dsl-title' }, translate('title')),
              state.version ? h('span', { className: 'dsl-version' }, translate('versionLabel', { version: state.version })) : null,
            ),
            h('p', { className: 'dsl-desc' }, translate('description')),
          ),
          h('p', { className: 'dsl-hint', key: 'biomed-hint' }, translate('biomedHint')),
          h('p', { className: 'dsl-hint', key: 'tools-hint' }, translate('toolsHint')),
          updateSection,
          loadError !== '' ? h('div', { className: 'dsl-notice dsl-notice-error', role: 'status', key: 'load-error' },
            translate('loadError', { message: loadError }),
            h('button', { type: 'button', className: 'dsl-btn dsl-btn-subtle', onClick: () => { void load() } }, translate('retry')),
          ) : null,
          h('form', { className: 'dsl-form', key: 'form', onSubmit: (event) => { event.preventDefault(); void save() } },
            sourceSection,
            keysSection,
            paramsSection,
            noticeElement,
            actions,
          ),
        )
      }

      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'dsh-literature',
        order: 19,
        label: () => t('title'),
        locale: NS,
      }, SettingsPage))
    }

    return { inject, apply }
  },
})
