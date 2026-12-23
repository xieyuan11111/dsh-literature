// Native biomedical entity lookups. This module talks directly to public,
// open APIs (no BioMCP installation, no MCP process, no extra dependencies)
// and normalizes their responses into compact items an agent can cite.
//
// The adapters are deliberately read-only and never send workspace data or
// credentials to a source except the optional NCBI API key for ClinVar.

import {
  HttpError,
  clip,
  collapseWhitespace,
  errorMessage,
  fetchJson,
  isPlainObject,
  nowIso,
  stripHtmlToText,
  uniqueStrings,
  userAgent,
} from './util.js'

export const BIOMED_ENTITIES = Object.freeze([
  'gene',
  'variant',
  'disease',
  'phenotype',
  'drug',
  'adverse_event',
  'trial',
  'protein',
  'pathway',
])

export const BIOMED_GET_ENTITIES = Object.freeze(BIOMED_ENTITIES.filter(entity => entity !== 'adverse_event'))

export const BIOMED_ENTITY_LABELS = Object.freeze({
  gene: '基因',
  variant: '变异',
  disease: '疾病',
  phenotype: '表型',
  drug: '药物',
  adverse_event: '不良事件',
  trial: '临床试验',
  protein: '蛋白',
  pathway: '通路',
})

export const TRIAL_STATUSES = Object.freeze([
  'RECRUITING',
  'ACTIVE_NOT_RECRUITING',
  'ENROLLING_BY_INVITATION',
  'NOT_YET_RECRUITING',
  'COMPLETED',
  'TERMINATED',
  'WITHDRAWN',
  'SUSPENDED',
  'UNKNOWN',
])

const ENTITY_ALIASES = Object.freeze({
  gene: 'gene', genes: 'gene',
  variant: 'variant', variants: 'variant', mutation: 'variant', mutations: 'variant',
  disease: 'disease', diseases: 'disease', condition: 'disease',
  phenotype: 'phenotype', phenotypes: 'phenotype',
  drug: 'drug', drugs: 'drug', medication: 'drug',
  adverse_event: 'adverse_event', adverse_events: 'adverse_event', adverse_event_report: 'adverse_event',
  side_effect: 'adverse_event', side_effects: 'adverse_event', faers: 'adverse_event',
  trial: 'trial', trials: 'trial', clinical_trial: 'trial', clinical_trials: 'trial',
  protein: 'protein', proteins: 'protein',
  pathway: 'pathway', pathways: 'pathway',
})

const SOURCE_INFO = Object.freeze({
  gene: { name: 'MyGene.info', url: 'https://mygene.info/' },
  variant: { name: 'NCBI ClinVar', url: 'https://www.ncbi.nlm.nih.gov/clinvar/' },
  disease: { name: 'EBI OLS4 / MONDO', url: 'https://www.ebi.ac.uk/ols4/ontologies/mondo' },
  phenotype: { name: 'EBI OLS4 / HPO', url: 'https://www.ebi.ac.uk/ols4/ontologies/hp' },
  drug: { name: 'openFDA Drug Labels', url: 'https://open.fda.gov/apis/drug/label/' },
  adverse_event: { name: 'openFDA FAERS', url: 'https://open.fda.gov/apis/drug/event/' },
  trial: { name: 'ClinicalTrials.gov', url: 'https://clinicaltrials.gov/' },
  protein: { name: 'UniProt', url: 'https://www.uniprot.org/' },
  pathway: { name: 'Reactome', url: 'https://reactome.org/' },
})

const GENERAL_NOTICE =
  '结果来自外部公共数据库，仅供研究线索，不构成医疗建议、诊断或用药依据；不要向这些公共接口提交患者身份信息。'

const ENTITY_NOTICES = Object.freeze({
  gene: '基因注释是 MyGene.info 的聚合信息，部分别名与定位可能随数据库版本变化。',
  variant: 'ClinVar 的临床分类可能更新、存在冲突或来自不同审核等级；临床解释需由相关专业人员结合原始证据判断。',
  disease: '这里是 MONDO 本体条目及其定义，不包含个体诊断结论或疾病-基因关联的全量证据。',
  phenotype: '这里是 HPO 表型术语的定义及同义词，不代表对具体患者的表型判断。',
  drug: 'openFDA 药品标签是公开的说明书文本；不能替代处方或用药建议，请以最新官方标签为准。',
  adverse_event: '计数是 FAERS 报告中该药物与反应术语同时出现的报告条数，不是发生率，也不能证明因果关系。',
  trial: '试验登记可能更新、中止或修改入排标准；入组资格须以原始登记和研究中心确认为准，不要据此自行决定治疗。',
  protein: 'UniProt 记录描述蛋白功能与注释，不构成临床检测或治疗建议。',
  pathway: 'Reactome 通路描述整理自公开文献与专家审定；具体语境下的通路效应需结合原始研究判断。',
  adverse_event_extra: '报告数受自发上报、用药人群和媒体关注等因素影响；比较不同药物的报告数不能直接解释为安全性强弱。',
})

const DEFAULT_TIMEOUT_MS = 20000
const DEFAULT_LIMIT = 5
const MAX_LIMIT = 10
const NO_HIT_NOTICE = '没有找到匹配记录。可以尝试更短的查询词、标准符号/ID，或检查拼写。'

function badInput(message) {
  const error = new Error(message)
  error.name = 'BiomedInputError'
  error.code = 'BIOMED_INVALID_INPUT'
  return error
}

export function normalizeBiomedEntity(value) {
  const key = String(value ?? '').trim().toLowerCase().replace(/[\s-]+/gu, '_')
  return ENTITY_ALIASES[key] ?? null
}

export function normalizeBiomedLimit(value, fallback = DEFAULT_LIMIT) {
  if (value === undefined || value === null || value === '') return fallback
  const number = typeof value === 'number' ? value : Number(String(value).trim())
  if (!Number.isInteger(number) || number < 1 || number > MAX_LIMIT) {
    throw badInput(`limit 必须是 1–${MAX_LIMIT} 的整数。`)
  }
  return number
}

export function normalizeTrialStatus(value) {
  if (value === undefined || value === null || String(value).trim() === '') return ''
  const status = String(value).trim().toUpperCase().replace(/[\s-]+/gu, '_')
  if (!TRIAL_STATUSES.includes(status)) {
    throw badInput(`status 无效。可用值：${TRIAL_STATUSES.join(', ')}`)
  }
  return status
}

function cleanTextInput(value, label, max = 240) {
  if (typeof value !== 'string' && typeof value !== 'number') throw badInput(`${label} 必须是非空字符串。`)
  const text = collapseWhitespace(String(value))
  if (!text) throw badInput(`${label} 不能为空。`)
  if (text.length > max) throw badInput(`${label} 过长（最多 ${max} 字符）。`)
  return text
}

function cleanOptionalText(value, label, max = 200) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string' && value.trim() === '') return ''
  return cleanTextInput(value, label, max)
}

function firstText(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = firstText(item)
      if (text) return text
    }
    return ''
  }
  if (typeof value === 'string') return value.trim()
  if (isPlainObject(value)) {
    if (typeof value.value === 'string') return value.value.trim()
    if (typeof value.name === 'string') return value.name.trim()
    if (typeof value.text === 'string') return value.text.trim()
    return ''
  }
  return value === undefined || value === null ? '' : String(value).trim()
}

function textList(value) {
  if (Array.isArray(value)) return uniqueStrings(value.map(firstText).filter(Boolean))
  const text = firstText(value)
  return text ? [text] : []
}

function cleanPlain(value, max = 10000) {
  return clip(collapseWhitespace(stripHtmlToText(Array.isArray(value) ? value.map(firstText).join(' ') : firstText(value))), max)
}

function stripMarkup(value, max = 1000) {
  return clip(stripHtmlToText(Array.isArray(value) ? value.map(firstText).join(' ') : firstText(value)), max)
}

function createRequest(options) {
  if (typeof options.request === 'function') return options.request
  const ua = options.userAgent || userAgent()
  return (url, extra = {}) => fetchJson(url, {
    headers: {
      accept: 'application/json',
      'user-agent': ua,
      ...(isPlainObject(extra.headers) ? extra.headers : {}),
    },
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    retries: extra.retries ?? 1,
    retryStatuses: extra.retryStatuses,
    maxBodyBytes: extra.maxBodyBytes ?? 8_000_000,
  })
}

function lucenePhrase(value) {
  return '"' + String(value).replace(/\\/gu, '\\\\').replace(/"/gu, '\\"') + '"'
}

function sourceInfo(entity) {
  return SOURCE_INFO[entity]
}

function noticesFor(entity) {
  const notices = [GENERAL_NOTICE]
  if (ENTITY_NOTICES[entity]) notices.push(ENTITY_NOTICES[entity])
  if (entity === 'adverse_event') notices.push(ENTITY_NOTICES.adverse_event_extra)
  return notices
}

function finalizeResult({ entity, action, query, id, result }) {
  const source = sourceInfo(entity)
  const items = Array.isArray(result.items) ? result.items : []
  const total = action === 'get'
    ? items.length
    : Number.isFinite(result.total)
      ? result.total
      : null
  const output = {
    ok: true,
    entity,
    entityLabel: BIOMED_ENTITY_LABELS[entity] ?? entity,
    action,
    ...(action === 'search' ? { query: query || null } : { id: id || null }),
    source: source.name,
    sourceUrl: source.url,
    retrievedAt: nowIso(),
    total,
    returned: items.length,
    items,
    notices: uniqueStrings([...noticesFor(entity), ...(Array.isArray(result.notices) ? result.notices : [])]),
  }
  if (isPlainObject(result.extra)) Object.assign(output, result.extra)
  return output
}

function wrapError(entity, error) {
  if (error?.code === 'BIOMED_INVALID_INPUT' || error?.code === 'BIOMED_UPSTREAM') return error
  const wrapped = new Error(`${sourceInfo(entity).name} 查询失败：${errorMessage(error)}`)
  wrapped.code = 'BIOMED_UPSTREAM'
  wrapped.cause = error
  return wrapped
}

// ---------------------------------------------------------------------------
// Gene — MyGene.info
// ---------------------------------------------------------------------------

const MYGENE_FIELDS = 'symbol,name,entrezgene,summary,alias,genomic_pos,type_of_gene,ensembl.gene,uniprot.Swiss-Prot'

function geneExactQuery(id) {
  if (/^\d+$/u.test(id)) return `_id:${id}`
  if (/^ENSG\d+(?:\.\d+)?$/iu.test(id)) return `ensembl.gene:${id.replace(/\.\d+$/u, '').toUpperCase()}`
  return `symbol:${lucenePhrase(id)}`
}

function normalizeGeneHit(hit) {
  const id = String(hit.entrezgene ?? hit._id ?? '')
  const symbol = firstText(hit.symbol)
  const fullName = firstText(hit.name)
  const aliases = uniqueStrings(Array.isArray(hit.alias) ? hit.alias.map(firstText).filter(Boolean) : [])
  const positions = Array.isArray(hit.genomic_pos) ? hit.genomic_pos : [hit.genomic_pos].filter(isPlainObject)
  const genomic = positions.find(pos => typeof pos.chr === 'string' && !pos.chr.includes('_')) ?? positions[0] ?? null
  const location = genomic?.chr ? `${genomic.chr}${genomic.start !== undefined ? `:${genomic.start}${genomic.end !== undefined ? `-${genomic.end}` : ''}` : ''}` : ''
  const ensemblGene = hit.ensembl?.gene
  const ensembl = Array.isArray(ensemblGene) ? firstText(ensemblGene) : firstText(ensemblGene)
  const ensemblId = ensembl || (/^ENSG\d+/iu.test(id) ? id : '')
  const uniprotRaw = hit.uniprot
  const uniprot = isPlainObject(uniprotRaw) ? firstText(uniprotRaw['Swiss-Prot'] ?? uniprotRaw.TrEMBL) : firstText(uniprotRaw)
  const type = firstText(hit.type_of_gene)
  const summary = cleanPlain(hit.summary, 1400)
  const facts = [`类型：${type || '未注明'}`]
  if (location) facts.push(`染色体位置：${location}`)
  if (ensemblId) facts.push(`Ensembl：${ensemblId}`)
  if (uniprot) facts.push(`UniProt：${uniprot}`)
  if (aliases.length > 0) facts.push(`别名（前 10 个）：${clip(aliases.slice(0, 10).join('；'), 360)}`)
  const name = symbol ? `${symbol}${fullName && fullName !== symbol ? ` — ${fullName}` : ''}` : fullName || id || '未命名基因'
  const url = /^\d+$/u.test(id)
    ? `https://www.ncbi.nlm.nih.gov/gene/${id}`
    : ensemblId
      ? `https://www.ensembl.org/id/${encodeURIComponent(ensemblId)}`
      : null
  return {
    id,
    name,
    subtitle: 'MyGene.info 基因注释',
    summary,
    facts,
    url,
    symbol,
    fullName,
    aliases: aliases.slice(0, 20),
    genomicLocation: location || null,
    ensembl: ensemblId || null,
    uniprot: uniprot || null,
    type: type || null,
  }
}

async function queryMyGene(q, limit, options) {
  const request = createRequest(options)
  const params = new URLSearchParams({
    q,
    species: 'human',
    size: String(limit),
    fields: MYGENE_FIELDS,
  })
  const response = await request(`https://mygene.info/v3/query?${params}`)
  const hits = Array.isArray(response.data?.hits) ? response.data.hits.filter(isPlainObject) : []
  return {
    items: hits.map(normalizeGeneHit),
    total: Number.isFinite(Number(response.data?.total)) ? Number(response.data.total) : null,
  }
}

export async function searchGenes(query, options = {}) {
  const q = cleanTextInput(query, 'query', 200)
  const limit = normalizeBiomedLimit(options.limit)
  const result = await queryMyGene(q, limit, options)
  if (result.items.length === 0) result.notices = [NO_HIT_NOTICE]
  return result
}

export async function getGene(idOrSymbol, options = {}) {
  const id = cleanTextInput(idOrSymbol, 'id', 120)
  const result = await queryMyGene(geneExactQuery(id), 1, options)
  if (result.items.length === 0) result.notices = [NO_HIT_NOTICE]
  return { ...result, total: result.items.length > 0 ? Math.max(1, result.total ?? 1) : 0 }
}

// ---------------------------------------------------------------------------
// Variant — NCBI ClinVar (E-utilities)
// ---------------------------------------------------------------------------

const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils'
const AA3 = Object.freeze({
  A: 'Ala', R: 'Arg', N: 'Asn', D: 'Asp', C: 'Cys', Q: 'Gln', E: 'Glu', G: 'Gly',
  H: 'His', I: 'Ile', L: 'Leu', K: 'Lys', M: 'Met', F: 'Phe', P: 'Pro', S: 'Ser',
  T: 'Thr', W: 'Trp', Y: 'Tyr', V: 'Val',
})

function ncbiUrl(base, params, options) {
  const search = new URLSearchParams(params)
  search.set('tool', 'dsh-literature')
  if (options.email) search.set('email', String(options.email))
  if (options.secrets?.ncbi) search.set('api_key', String(options.secrets.ncbi))
  return `${base}?${search}`
}

export function convertOneLetterProteinChange(token) {
  const match = /^([ACDEFGHIKLMNPQRSTVWY])(\d+)([ACDEFGHIKLMNPQRSTVWY])$/iu.exec(String(token ?? '').trim())
  if (!match) return ''
  const from = AA3[match[1].toUpperCase()]
  const to = AA3[match[3].toUpperCase()]
  return from && to ? `${from}${match[2]}${to}` : ''
}

function extractProteinChange(value) {
  const match = /\((p\.[^)]+)\)/u.exec(String(value ?? ''))
  return match ? match[1] : ''
}

function normalizeClinVarDoc(uid, doc) {
  const variation = Array.isArray(doc.variation_set) ? doc.variation_set.find(isPlainObject) ?? {} : {}
  const genes = uniqueStrings((Array.isArray(doc.genes) ? doc.genes : []).map(gene => firstText(gene?.symbol)).filter(Boolean))
  const conditions = uniqueStrings((Array.isArray(doc.germline_classification?.trait_set) ? doc.germline_classification.trait_set : [])
    .map(trait => firstText(trait?.trait_name))
    .filter(name => name && !/^(?:not provided|not specified|not applicable)$/iu.test(name)))
  const classifications = ['germline_classification', 'clinical_impact_classification', 'oncogenicity_classification']
  const selectedClassification = classifications
    .map(key => doc[key])
    .find(value => isPlainObject(value) && (firstText(value.description) || firstText(value.review_status))) ?? {}
  const consequences = uniqueStrings((Array.isArray(doc.molecular_consequence_list) ? doc.molecular_consequence_list : []).map(firstText).filter(Boolean))
  const xrefs = Array.isArray(variation.variation_xrefs) ? variation.variation_xrefs : []
  const dbSnpIds = uniqueStrings(xrefs.filter(xref => String(xref?.db_source ?? '').toLowerCase() === 'dbsnp').map(xref => firstText(xref?.db_id)).filter(Boolean))
  const locations = Array.isArray(variation.variation_loc) ? variation.variation_loc : []
  const loc = locations.find(item => /^GRCh38/iu.test(String(item?.assembly_name ?? ''))) ?? locations[0] ?? null
  const location = loc?.chr ? `${loc.chr}${loc.band ? ` (${loc.band})` : ''}:${loc.start ?? '?'}` : ''
  const accession = firstText(doc.accession) || ''
  const title = firstText(doc.title) || firstText(variation.variation_name) || firstText(doc.variation_set_name) || accession || `ClinVar ${uid}`
  const rawProteinChange = firstText(doc.protein_change)
  const proteinChange = extractProteinChange(variation.variation_name ?? title)
    || rawProteinChange.split(',').map(part => part.trim()).find(Boolean)
    || ''
  const significance = firstText(selectedClassification.description) || '未提供'
  const reviewStatus = firstText(selectedClassification.review_status)
  const lastEvaluated = firstText(selectedClassification.last_evaluated).slice(0, 10)
  const facts = []
  if (genes.length > 0) facts.push(`基因：${genes.join(', ')}`)
  if (proteinChange) facts.push(`蛋白改变：${proteinChange}`)
  if (consequences.length > 0) facts.push(`分子后果：${consequences.join(', ')}`)
  facts.push(`临床分类：${significance}`)
  if (reviewStatus) facts.push(`审核状态：${reviewStatus}`)
  if (lastEvaluated) facts.push(`评估日期：${lastEvaluated}`)
  if (conditions.length > 0) facts.push(`相关疾病：${conditions.slice(0, 6).join('；')}${conditions.length > 6 ? ' 等' : ''}`)
  if (dbSnpIds.length > 0) facts.push(`dbSNP：${dbSnpIds.join(', ')}`)
  if (location) facts.push(`基因组位置：${location}`)
  return {
    id: String(uid),
    name: title,
    subtitle: [genes.join(', '), significance].filter(Boolean).join(' · '),
    summary: '',
    facts,
    url: `https://www.ncbi.nlm.nih.gov/clinvar/variation/${encodeURIComponent(uid)}/`,
    accession,
    genes,
    proteinChange: proteinChange || null,
    molecularConsequences: consequences,
    clinicalSignificance: significance,
    reviewStatus: reviewStatus || null,
    conditions,
    lastEvaluated: lastEvaluated || null,
    dbSnpIds,
    location: location || null,
  }
}

function variantRelevance(doc, query) {
  const variations = Array.isArray(doc.variation_set) ? doc.variation_set : []
  const pieces = [doc.title, doc.variation_set_name, doc.protein_change, ...(Array.isArray(doc.genes) ? doc.genes.map(gene => gene?.symbol) : [])]
  const xrefs = []
  for (const variation of variations) {
    pieces.push(variation?.variation_name, variation?.cdna_change, variation?.protein_change)
    if (Array.isArray(variation?.aliases)) pieces.push(...variation.aliases)
    if (Array.isArray(variation?.variation_xrefs)) {
      for (const xref of variation.variation_xrefs) {
        if (String(xref?.db_source ?? '').toLowerCase() === 'dbsnp') xrefs.push(String(xref?.db_id ?? '').toLowerCase())
      }
    }
  }
  const haystack = pieces.filter(Boolean).join(' ').toLowerCase()
  const tokens = String(query).toLowerCase().split(/\s+/u).filter(token => token.length > 1)
  let score = 0
  for (const token of tokens) {
    if (haystack.includes(token)) score += 2
    if (/^rs\d+$/u.test(token) && xrefs.includes(token)) score += 6
    const protein = convertOneLetterProteinChange(token)
    if (protein && haystack.includes(protein.toLowerCase())) score += 8
  }
  return score
}

async function clinvarSummary(ids, options) {
  if (ids.length === 0) return []
  const request = createRequest(options)
  const url = ncbiUrl(`${EUTILS}/esummary.fcgi`, { db: 'clinvar', id: ids.join(','), retmode: 'json' }, options)
  const response = await request(url)
  if (response.data?.error) throw new Error(firstText(response.data.error) || 'ClinVar esummary error')
  const result = response.data?.result
  if (!isPlainObject(result)) return []
  const uids = Array.isArray(result.uids) ? result.uids.map(String) : ids
  return uids.map(uid => ({ uid, doc: result[uid] })).filter(entry => isPlainObject(entry.doc))
}

export async function searchVariants(query, options = {}) {
  const q = cleanTextInput(query, 'query', 240)
  const limit = normalizeBiomedLimit(options.limit)
  if (/^\d+$/u.test(q)) return getVariant(q, options)
  const request = createRequest(options)
  const fetchCount = Math.min(20, Math.max(limit * 3, 6))
  const searchUrl = ncbiUrl(`${EUTILS}/esearch.fcgi`, {
    db: 'clinvar',
    term: q,
    retmax: String(fetchCount),
    sort: 'relevance',
    retmode: 'json',
  }, options)
  const searchResponse = await request(searchUrl)
  if (searchResponse.data?.error) throw new Error(firstText(searchResponse.data.error) || 'ClinVar esearch error')
  const esearch = searchResponse.data?.esearchresult ?? {}
  const ids = Array.isArray(esearch.idlist) ? esearch.idlist.map(String) : []
  const docs = await clinvarSummary(ids, options)
  docs.sort((a, b) => variantRelevance(b.doc, q) - variantRelevance(a.doc, q))
  const items = docs.slice(0, limit).map(entry => normalizeClinVarDoc(entry.uid, entry.doc))
  const result = { items, total: Number.isFinite(Number(esearch.count)) ? Number(esearch.count) : ids.length }
  if (items.length === 0) result.notices = [NO_HIT_NOTICE]
  return result
}

export async function getVariant(idOrQuery, options = {}) {
  const idOr = cleanTextInput(idOrQuery, 'id', 240)
  if (/^\d+$/u.test(idOr)) {
    const docs = (await clinvarSummary([idOr], options)).filter(entry => entry.uid === idOr)
    const items = docs.map(entry => normalizeClinVarDoc(entry.uid, entry.doc))
    return { items, total: items.length, ...(items.length === 0 ? { notices: [NO_HIT_NOTICE] } : {}) }
  }
  return searchVariants(idOr, { ...options, limit: 1 })
}

// ---------------------------------------------------------------------------
// Disease and phenotype — EBI OLS4 (MONDO / HPO)
// ---------------------------------------------------------------------------

const OLS_BASE = 'https://www.ebi.ac.uk/ols4/api'

function olsOntology(entity) {
  return entity === 'disease'
    ? { id: 'mondo', prefix: 'MONDO:', label: 'MONDO' }
    : { id: 'hp', prefix: 'HP:', label: 'HPO' }
}

function normalizeOlsId(entity, rawId) {
  const ontology = olsOntology(entity)
  let text = String(rawId).trim().toUpperCase().replace(/_/gu, ':')
  if (/^\d+$/u.test(text)) text = `${ontology.prefix}${text}`
  if (!text.startsWith(ontology.prefix)) return null
  return text
}

function normalizeOlsDoc(doc, entity) {
  const ontology = olsOntology(entity)
  const shortForm = firstText(doc.short_form)
  let id = firstText(doc.obo_id) || firstText(doc.curie)
  if (!id && shortForm) id = shortForm.replace('_', ':')
  if (!id && typeof doc.iri === 'string') id = doc.iri.split('/').pop().replace('_', ':')
  if (!id) id = firstText(doc.iri)
  const name = firstText(doc.label) || firstText(doc.annotation?.['OBO foundry unique label']) || shortForm || id || '未命名本体条目'
  const summary = cleanPlain(doc.description, 1400)
  const synonyms = uniqueStrings([
    ...(Array.isArray(doc.exact_synonyms) ? doc.exact_synonyms : []),
    ...(Array.isArray(doc.synonyms) ? doc.synonyms : []),
    ...(Array.isArray(doc.related_synonyms) ? doc.related_synonyms : []),
  ].map(firstText).filter(Boolean)).filter(synonym => synonym.toLowerCase() !== name.toLowerCase())
  const facts = [`本体：${firstText(doc.ontology_prefix) || ontology.label}`]
  if (synonyms.length > 0) facts.push(`同义词（前 10 个）：${clip(synonyms.slice(0, 10).join('；'), 400)}`)
  if (doc.is_obsolete === true) facts.push('状态：已废弃（obsolete）')
  return {
    id,
    name,
    subtitle: firstText(doc.ontology_name) ? `EBI OLS4 · ${firstText(doc.ontology_name).toUpperCase()}` : `EBI OLS4 · ${ontology.label}`,
    summary,
    facts,
    url: typeof doc.iri === 'string' && /^https?:\/\//u.test(doc.iri) ? doc.iri.replace(/^http:\/\//u, 'https://') : null,
    synonyms: synonyms.slice(0, 20),
    ontology: ontology.label,
  }
}

export async function searchOls(entity, query, options = {}) {
  if (entity !== 'disease' && entity !== 'phenotype') throw badInput('本函数只支持 disease 或 phenotype。')
  const q = cleanTextInput(query, 'query', 200)
  const limit = normalizeBiomedLimit(options.limit)
  const ontology = olsOntology(entity)
  const request = createRequest(options)
  const params = new URLSearchParams({ q, ontology: ontology.id, rows: String(limit), start: '0' })
  const response = await request(`${OLS_BASE}/search?${params}`)
  const docs = Array.isArray(response.data?.response?.docs) ? response.data.response.docs.filter(isPlainObject) : []
  const items = docs.slice(0, limit).map(doc => normalizeOlsDoc(doc, entity))
  const total = Number.isFinite(Number(response.data?.response?.numFound)) ? Number(response.data.response.numFound) : null
  return { items, total, ...(items.length === 0 ? { notices: [NO_HIT_NOTICE] } : {}) }
}

export async function getOls(entity, idOrName, options = {}) {
  if (entity !== 'disease' && entity !== 'phenotype') throw badInput('本函数只支持 disease 或 phenotype。')
  const text = cleanTextInput(idOrName, 'id', 160)
  const oid = normalizeOlsId(entity, text)
  if (!oid) return searchOls(entity, text, { ...options, limit: 1 })
  const ontology = olsOntology(entity)
  const request = createRequest(options)
  const params = new URLSearchParams({ obo_id: oid })
  const response = await request(`${OLS_BASE}/ontologies/${ontology.id}/terms?${params}`)
  const terms = Array.isArray(response.data?._embedded?.terms) ? response.data._embedded.terms.filter(isPlainObject) : []
  const items = terms.slice(0, 1).map(doc => normalizeOlsDoc(doc, entity))
  return { items, total: items.length, ...(items.length === 0 ? { notices: [NO_HIT_NOTICE] } : {}) }
}

// ---------------------------------------------------------------------------
// Drug label and adverse events — openFDA
// ---------------------------------------------------------------------------

const OPENFDA_LABEL = 'https://api.fda.gov/drug/label.json'
const OPENFDA_EVENT = 'https://api.fda.gov/drug/event.json'

async function openFdaRequest(url, options) {
  const request = createRequest(options)
  try {
    const response = await request(url, { retries: 1 })
    return { data: response.data, notFound: false }
  } catch (error) {
    if (error?.status === 404 || error instanceof HttpError && error.status === 404) return { data: null, notFound: true }
    throw error
  }
}

function normalizeDrugLabel(record) {
  const openfda = isPlainObject(record.openfda) ? record.openfda : {}
  const generic = firstText(openfda.generic_name) || firstText(openfda.substance_name)
  const brand = firstText(openfda.brand_name)
  const labelId = firstText(record.id)
  const setId = firstText(openfda.spl_set_id)
  const manufacturer = firstText(openfda.manufacturer_name)
  const routes = uniqueStrings(textList(openfda.route))
  const indications = cleanPlain(record.indications_and_usage, 1000)
  const boxedWarning = cleanPlain(record.boxed_warning, 1200)
  const warnings = cleanPlain(record.warnings, 1000)
  const dosage = cleanPlain(record.dosage_and_administration, 800)
  const name = brand && generic && brand.toLowerCase() !== generic.toLowerCase()
    ? `${brand}（${generic}）`
    : brand || generic || '未命名药品标签'
  const facts = []
  if (manufacturer) facts.push(`生产商：${manufacturer}`)
  if (routes.length > 0) facts.push(`给药途径：${routes.join('、')}`)
  const sections = []
  if (boxedWarning) sections.push({ label: '黑框警告（标签节选）', text: boxedWarning })
  else if (warnings) sections.push({ label: '警告（标签节选）', text: warnings })
  if (dosage) sections.push({ label: '用法用量（标签节选）', text: dosage })
  return {
    id: generic || brand || labelId || '未知药品',
    name,
    subtitle: 'openFDA 药品标签',
    summary: indications ? `适应症（标签节选）：${indications}` : '',
    facts,
    sections,
    url: setId
      ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setId)}`
      : 'https://open.fda.gov/apis/drug/label/',
    labelId: labelId || null,
    setId: setId || null,
    genericName: generic || null,
    brandNames: textList(openfda.brand_name),
    manufacturer: manufacturer || null,
    route: routes,
    boxedWarning: boxedWarning || null,
    indications: indications || null,
    dosage: dosage || null,
  }
}

async function requestDrugLabels(search, limit, options) {
  const params = new URLSearchParams({ search, limit: String(limit) })
  const { data } = await openFdaRequest(`${OPENFDA_LABEL}?${params}`, options)
  const results = Array.isArray(data?.results) ? data.results.filter(isPlainObject) : []
  const items = results.slice(0, limit).map(normalizeDrugLabel)
  const total = !data ? 0 : Number.isFinite(Number(data?.meta?.results?.total)) ? Number(data.meta.results.total) : null
  return { items, total, ...(items.length === 0 ? { notices: [NO_HIT_NOTICE] } : {}) }
}

export async function searchDrugs(query, options = {}) {
  const q = cleanTextInput(query, 'query', 160)
  const limit = normalizeBiomedLimit(options.limit)
  const phrase = lucenePhrase(q)
  const search = `openfda.generic_name:${phrase} OR openfda.brand_name:${phrase}`
  return requestDrugLabels(search, limit, options)
}

export async function getDrug(idOrName, options = {}) {
  const id = cleanTextInput(idOrName, 'id', 160)
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(id)) {
    return requestDrugLabels(`id:${lucenePhrase(id)}`, 1, options)
  }
  return searchDrugs(id, { ...options, limit: 1 })
}

export async function searchAdverseEvents(query, options = {}) {
  const q = cleanTextInput(query, 'query', 160)
  const limit = normalizeBiomedLimit(options.limit)
  const phrase = lucenePhrase(q)
  const search = `patient.drug.openfda.generic_name:${phrase} OR patient.drug.openfda.brand_name:${phrase}`
  const params = new URLSearchParams({
    search,
    count: 'patient.reaction.reactionmeddrapt.exact',
  })
  const { data, notFound } = await openFdaRequest(`${OPENFDA_EVENT}?${params}`, options)
  const rows = Array.isArray(data?.results) ? data.results.filter(row => isPlainObject(row) && typeof row.term === 'string') : []
  const items = rows.slice(0, limit).map(row => {
    const count = Number(row.count) || 0
    return {
      id: row.term,
      name: row.term,
      subtitle: 'FAERS 反应术语',
      summary: '',
      facts: [`报告条数：${count.toLocaleString('en-US')}`],
      url: null,
      count,
    }
  })
  return {
    items,
    total: null,
    ...(items.length === 0 ? { notices: [notFound ? NO_HIT_NOTICE : '该药物没有返回 FAERS 反应计数。'] } : {}),
  }
}

// ---------------------------------------------------------------------------
// Clinical trials — ClinicalTrials.gov API v2
// ---------------------------------------------------------------------------

const CTGOV = 'https://clinicaltrials.gov/api/v2/studies'
const CTGOV_SEARCH_FIELDS = [
  'NCTId', 'BriefTitle', 'OverallStatus', 'StudyType', 'Phase', 'Condition', 'InterventionName',
  'LeadSponsorName', 'EnrollmentCount', 'EnrollmentType', 'StartDate', 'PrimaryCompletionDate', 'BriefSummary',
].join(',')

function formatPhase(value) {
  const phase = String(value ?? '').trim().toUpperCase()
  if (phase === 'EARLY_PHASE1') return 'Early Phase 1'
  const match = /^PHASE(\d+)$/u.exec(phase)
  if (match) return `Phase ${match[1]}`
  return phase ? phase.replace(/_/gu, ' ').toLowerCase().replace(/^./u, char => char.toUpperCase()) : ''
}

function trialDate(value) {
  return firstText(value?.date)
}

function trialCountries(locations) {
  const counts = new Map()
  for (const location of Array.isArray(locations) ? locations : []) {
    const country = firstText(location?.country)
    if (!country) continue
    counts.set(country, (counts.get(country) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([country, count]) => ({ country, count }))
}

function normalizeTrialStudy(study, detail = false) {
  const protocol = isPlainObject(study?.protocolSection) ? study.protocolSection : {}
  const identification = isPlainObject(protocol.identificationModule) ? protocol.identificationModule : {}
  const status = isPlainObject(protocol.statusModule) ? protocol.statusModule : {}
  const sponsors = isPlainObject(protocol.sponsorCollaboratorsModule) ? protocol.sponsorCollaboratorsModule : {}
  const description = isPlainObject(protocol.descriptionModule) ? protocol.descriptionModule : {}
  const conditionsModule = isPlainObject(protocol.conditionsModule) ? protocol.conditionsModule : {}
  const design = isPlainObject(protocol.designModule) ? protocol.designModule : {}
  const interventionsModule = isPlainObject(protocol.armsInterventionsModule) ? protocol.armsInterventionsModule : {}
  const outcomes = isPlainObject(protocol.outcomesModule) ? protocol.outcomesModule : {}
  const eligibility = isPlainObject(protocol.eligibilityModule) ? protocol.eligibilityModule : {}
  const contacts = isPlainObject(protocol.contactsLocationsModule) ? protocol.contactsLocationsModule : {}

  const nctId = firstText(identification.nctId).toUpperCase()
  const briefTitle = firstText(identification.briefTitle)
  const officialTitle = firstText(identification.officialTitle)
  const overallStatus = firstText(status.overallStatus)
  const phases = uniqueStrings((Array.isArray(design.phases) ? design.phases : []).map(formatPhase).filter(Boolean))
  const conditions = uniqueStrings(textList(conditionsModule.conditions))
  const interventionObjects = Array.isArray(interventionsModule.interventions) ? interventionsModule.interventions.filter(isPlainObject) : []
  const interventions = uniqueStrings(interventionObjects.map(item => firstText(item.name)).filter(Boolean))
  const interventionTypes = uniqueStrings(interventionObjects.map(item => firstText(item.type)).filter(Boolean))
  const sponsor = firstText(sponsors.leadSponsor?.name)
  const enrollment = isPlainObject(design.enrollmentInfo) ? design.enrollmentInfo : null
  const startDate = trialDate(status.startDateStruct)
  const primaryCompletionDate = trialDate(status.primaryCompletionDateStruct)
  const completionDate = trialDate(status.completionDateStruct)
  const lastUpdatePostDate = trialDate(status.lastUpdatePostDateStruct)
  const briefSummary = cleanPlain(description.briefSummary, detail ? 1600 : 800)
  const eligibilityCriteria = cleanPlain(eligibility.eligibilityCriteria, 3000)
  const primaryOutcomes = (Array.isArray(outcomes.primaryOutcomes) ? outcomes.primaryOutcomes : [])
    .filter(isPlainObject).slice(0, 6)
    .map(item => ({
      measure: firstText(item.measure),
      timeFrame: firstText(item.timeFrame) || null,
      description: cleanPlain(item.description, 600) || null,
    }))
    .filter(item => item.measure)
  const locations = Array.isArray(contacts.locations) ? contacts.locations : []
  const countries = trialCountries(locations)

  const facts = [`状态：${overallStatus || '未注明'}`]
  facts.push(`研究类型：${firstText(design.studyType) || '未注明'}${phases.length > 0 ? ` · ${phases.join(' / ')}` : ''}`)
  if (conditions.length > 0) facts.push(`疾病/条件：${clip(conditions.join('；'), 420)}`)
  if (interventions.length > 0) facts.push(`干预：${clip(interventions.join('；'), 420)}${interventionTypes.length > 0 ? `（类型：${interventionTypes.join('、')}）` : ''}`)
  if (sponsor) facts.push(`申办方：${sponsor}`)
  if (enrollment?.count !== undefined) facts.push(`入组：${enrollment.count}${enrollment.type === 'ESTIMATED' ? '（预计）' : enrollment.type === 'ACTUAL' ? '（实际）' : ''}`)
  if (startDate || primaryCompletionDate) facts.push(`时间：开始 ${startDate || '未提供'} · 主要完成 ${primaryCompletionDate || '未提供'}`)
  if (detail && lastUpdatePostDate) facts.push(`登记最后更新发布日期：${lastUpdatePostDate}`)
  const sections = []
  if (detail) {
    if (officialTitle && officialTitle !== briefTitle) sections.push({ label: '官方标题', text: officialTitle })
    if (primaryOutcomes.length > 0) {
      sections.push({
        label: '主要结局指标',
        text: primaryOutcomes.map(item => `• ${item.measure}${item.timeFrame ? `（${item.timeFrame}）` : ''}${item.description ? `：${item.description}` : ''}`).join('\n'),
      })
    }
    if (eligibilityCriteria) sections.push({ label: '入组标准（登记原文节选）', text: eligibilityCriteria })
    if (locations.length > 0) {
      const countryText = countries.slice(0, 12).map(item => `${item.country}（${item.count}）`).join('、')
      sections.push({ label: '研究中心/国家', text: `共 ${locations.length} 个登记地点；国家/地区计数：${countryText || '未注明'}` })
    }
  }
  const subtitle = [nctId, overallStatus, ...phases].filter(Boolean).join(' · ')
  return {
    id: nctId,
    name: briefTitle || officialTitle || nctId || '未命名临床试验',
    subtitle: subtitle || 'ClinicalTrials.gov',
    summary: briefSummary,
    facts,
    sections,
    url: nctId ? `https://clinicaltrials.gov/study/${encodeURIComponent(nctId)}` : null,
    nctId,
    overallStatus: overallStatus || null,
    studyType: firstText(design.studyType) || null,
    phases,
    conditions,
    interventions,
    interventionTypes,
    sponsor: sponsor || null,
    enrollment: enrollment ? { count: enrollment.count ?? null, type: enrollment.type ?? null } : null,
    startDate: startDate || null,
    primaryCompletionDate: primaryCompletionDate || null,
    completionDate: completionDate || null,
    lastUpdatePostDate: lastUpdatePostDate || null,
    officialTitle: officialTitle || null,
    eligibilityCriteria: eligibilityCriteria || null,
    primaryOutcomes,
    countries: countries.slice(0, 20),
    locationsCount: locations.length,
  }
}

export async function searchTrials(input = {}, options = {}) {
  const query = cleanOptionalText(input.query, 'query', 200)
  const condition = cleanOptionalText(input.condition, 'condition', 160)
  const intervention = cleanOptionalText(input.intervention, 'intervention', 160)
  const status = normalizeTrialStatus(input.status)
  if (!query && !condition && !intervention) throw badInput('trial 搜索需要 query、condition 或 intervention 至少一个。')
  const limit = normalizeBiomedLimit(options.limit ?? input.limit)
  const params = new URLSearchParams()
  if (query) params.set('query.term', query)
  if (condition) params.set('query.cond', condition)
  if (intervention) params.set('query.intr', intervention)
  if (status) params.set('filter.overallStatus', status)
  params.set('pageSize', String(limit))
  params.set('countTotal', 'true')
  params.set('fields', CTGOV_SEARCH_FIELDS)
  const request = createRequest(options)
  const response = await request(`${CTGOV}?${params}`)
  const studies = Array.isArray(response.data?.studies) ? response.data.studies.filter(isPlainObject) : []
  const items = studies.slice(0, limit).map(study => normalizeTrialStudy(study, false))
  const result = {
    items,
    total: Number.isFinite(Number(response.data?.totalCount)) ? Number(response.data.totalCount) : null,
    extra: {
      filters: {
        term: query || null,
        condition: condition || null,
        intervention: intervention || null,
        status: status || null,
      },
    },
  }
  if (items.length === 0) result.notices = [NO_HIT_NOTICE]
  return result
}

export async function getTrial(id, options = {}) {
  const nctId = cleanTextInput(id, 'id', 32).toUpperCase()
  if (!/^NCT\d{8}$/u.test(nctId)) throw badInput('trial id 必须形如 NCT01234567。')
  const request = createRequest(options)
  let response
  try {
    response = await request(`${CTGOV}/${encodeURIComponent(nctId)}`)
  } catch (error) {
    if (error?.status === 404 || error instanceof HttpError && error.status === 404) {
      return { items: [], total: 0, notices: [NO_HIT_NOTICE] }
    }
    throw error
  }
  if (!isPlainObject(response.data?.protocolSection)) return { items: [], total: 0, notices: [NO_HIT_NOTICE] }
  const item = normalizeTrialStudy(response.data, true)
  return { items: [item], total: 1 }
}

// ---------------------------------------------------------------------------
// Protein — UniProt REST
// ---------------------------------------------------------------------------

const UNIPROT_SEARCH = 'https://rest.uniprot.org/uniprotkb/search'
const UNIPROT_FIELDS = 'accession,id,protein_name,gene_names,organism_name,organism_id,length,reviewed,cc_function'
const UNIPROT_ACCESSION_RE = /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/iu

function uniprotQuery(value, exactAccession = false) {
  const cleaned = String(value).trim()
  if (exactAccession || UNIPROT_ACCESSION_RE.test(cleaned)) return `accession:${cleaned.toUpperCase()}`
  const safe = cleaned.replace(/[()]/gu, ' ').trim()
  if (/^[A-Za-z0-9_-]+$/u.test(safe)) return `(gene:${safe} OR protein_name:${safe}) AND organism_id:9606 AND reviewed:true`
  return `(${safe}) AND organism_id:9606 AND reviewed:true`
}

function normalizeUniProtEntry(entry) {
  const accession = firstText(entry.primaryAccession)
  const id = firstText(entry.uniProtkbId)
  const recommended = firstText(entry.proteinDescription?.recommendedName?.fullName)
  const submitted = firstText(entry.proteinDescription?.submissionNames?.[0]?.fullName)
  const fullName = recommended || submitted || accession || id
  const genes = uniqueStrings((Array.isArray(entry.genes) ? entry.genes : []).map(gene => firstText(gene?.geneName)).filter(Boolean))
  const organism = firstText(entry.organism?.scientificName)
  const length = Number.isFinite(Number(entry.sequence?.length)) ? Number(entry.sequence.length) : null
  const reviewed = /reviewed/iu.test(String(entry.entryType ?? ''))
  const functionParts = (Array.isArray(entry.comments) ? entry.comments : [])
    .filter(comment => String(comment?.commentType ?? '').toUpperCase() === 'FUNCTION')
    .flatMap(comment => Array.isArray(comment.texts) ? comment.texts : [])
    .map(text => firstText(text?.value))
    .filter(Boolean)
  const summary = clip(collapseWhitespace(functionParts.join(' ')), 1400)
  const facts = []
  if (genes.length > 0) facts.push(`基因：${genes.join(', ')}`)
  if (organism) facts.push(`物种：${organism}`)
  facts.push(`长度：${length ?? '未提供'} 个氨基酸`)
  facts.push(`审核状态：${reviewed ? 'reviewed（Swiss-Prot）' : 'unreviewed（TrEMBL）'}`)
  if (id) facts.push(`UniProt 条目名：${id}`)
  return {
    id: accession,
    name: fullName || accession,
    subtitle: 'UniProtKB',
    summary,
    facts,
    url: accession ? `https://www.uniprot.org/uniprotkb/${encodeURIComponent(accession)}/entry` : null,
    accession,
    genes,
    organism: organism || null,
    length,
    reviewed,
    entryType: firstText(entry.entryType) || null,
  }
}

async function queryUniProt(queryString, limit, options) {
  const request = createRequest(options)
  const params = new URLSearchParams({ query: queryString, format: 'json', size: String(limit), fields: UNIPROT_FIELDS })
  const response = await request(`${UNIPROT_SEARCH}?${params}`)
  const entries = Array.isArray(response.data?.results) ? response.data.results.filter(isPlainObject) : []
  const headerTotal = Number(response.headers?.get?.('x-total-results'))
  return {
    items: entries.map(normalizeUniProtEntry),
    total: Number.isFinite(headerTotal) ? headerTotal : null,
  }
}

export async function searchProteins(query, options = {}) {
  const q = cleanTextInput(query, 'query', 200)
  const limit = normalizeBiomedLimit(options.limit)
  const result = await queryUniProt(uniprotQuery(q), limit, options)
  if (result.items.length === 0) result.notices = [NO_HIT_NOTICE]
  return result
}

export async function getProtein(accession, options = {}) {
  const id = cleanTextInput(accession, 'id', 80)
  if (!/^[A-Za-z0-9_.-]+$/u.test(id)) throw badInput('protein id 应为 UniProt accession（例如 P01116）。')
  if (!UNIPROT_ACCESSION_RE.test(id)) {
    const searched = await searchProteins(id, { ...options, limit: 1 })
    return { ...searched, total: searched.items.length > 0 ? 1 : 0 }
  }
  const result = await queryUniProt(uniprotQuery(id, true), 1, options)
  if (result.items.length === 0) result.notices = [NO_HIT_NOTICE]
  return { ...result, total: result.items.length > 0 ? 1 : 0 }
}

// ---------------------------------------------------------------------------
// Pathway — Reactome
// ---------------------------------------------------------------------------

const REACTOME_SEARCH = 'https://reactome.org/ContentService/search/query'
const REACTOME_DATA = 'https://reactome.org/ContentService/data/query'

function reactomeSummary(summation) {
  if (Array.isArray(summation)) {
    return clip(collapseWhitespace(stripHtmlToText(summation.map(item => firstText(item?.text) || firstText(item)).filter(Boolean).join(' '))), 1200)
  }
  return stripMarkup(summation, 1200)
}

function normalizeReactomeEntry(entry, detail = false) {
  const stId = firstText(entry.stId) || firstText(entry.id)
  const name = firstText(entry.displayName) || firstText(entry.name) || stId || '未命名通路'
  const summary = reactomeSummary(entry.summation)
  const species = uniqueStrings([
    ...textList(entry.species),
    ...textList(entry.speciesName),
  ])
  const isDisease = entry.isInDisease === true || entry.isDisease === true
  const facts = [`Reactome ID：${stId || '未知'}`]
  if (species.length > 0) facts.push(`物种：${species.join('、')}`)
  if (isDisease) facts.push('与疾病相关')
  if (detail && firstText(entry.releaseDate)) facts.push(`发布日期：${firstText(entry.releaseDate)}`)
  return {
    id: stId || name,
    name,
    subtitle: 'Reactome 通路',
    summary,
    facts,
    url: stId ? `https://reactome.org/content/detail/${encodeURIComponent(stId)}` : null,
    stId: stId || null,
    species,
    isDisease,
    releaseDate: firstText(entry.releaseDate) || null,
  }
}

export async function searchPathways(query, options = {}) {
  const q = cleanTextInput(query, 'query', 200)
  const limit = normalizeBiomedLimit(options.limit)
  const request = createRequest(options)
  const params = new URLSearchParams({ query: q, species: 'Homo sapiens', types: 'Pathway', rows: String(limit) })
  const response = await request(`${REACTOME_SEARCH}?${params}`)
  const groups = Array.isArray(response.data?.results) ? response.data.results : []
  const entries = groups.flatMap(group => Array.isArray(group?.entries) ? group.entries : []).filter(isPlainObject)
  const seen = new Set()
  const uniqueEntries = []
  for (const entry of entries) {
    const key = firstText(entry.stId) || firstText(entry.id) || firstText(entry.name)
    if (!key || seen.has(key)) continue
    seen.add(key)
    uniqueEntries.push(entry)
  }
  const items = uniqueEntries.slice(0, limit).map(entry => normalizeReactomeEntry(entry, false))
  const total = Number(response.data?.rowCount ?? response.data?.numberOfMatches)
  return {
    items,
    total: Number.isFinite(total) ? total : null,
    ...(items.length === 0 ? { notices: [NO_HIT_NOTICE] } : {}),
  }
}

export async function getPathway(id, options = {}) {
  const text = cleanTextInput(id, 'id', 120)
  if (!/^R-[A-Z0-9]{2,8}-\d+$/iu.test(text)) return searchPathways(text, { ...options, limit: 1 })
  const request = createRequest(options)
  let response
  try {
    response = await request(`${REACTOME_DATA}/${encodeURIComponent(text)}`)
  } catch (error) {
    if (error?.status === 404 || error instanceof HttpError && error.status === 404) {
      return { items: [], total: 0, notices: [NO_HIT_NOTICE] }
    }
    throw error
  }
  if (!isPlainObject(response.data) || !(response.data.stId || response.data.id || response.data.displayName)) {
    return { items: [], total: 0, notices: [NO_HIT_NOTICE] }
  }
  return { items: [normalizeReactomeEntry(response.data, true)], total: 1 }
}

// ---------------------------------------------------------------------------
// Public dispatchers used by the Host tools
// ---------------------------------------------------------------------------

export async function searchBiomed(input = {}, options = {}) {
  const entity = normalizeBiomedEntity(input?.entity)
  if (!entity) throw badInput(`entity 无效。可用值：${BIOMED_ENTITIES.join(', ')}`)
  try {
    const limit = normalizeBiomedLimit(input.limit)
    const hasTrialFilters = ['condition', 'intervention', 'status'].some(key => {
      const value = input[key]
      return value !== undefined && value !== null && String(value).trim() !== ''
    })
    if (entity !== 'trial' && hasTrialFilters) throw badInput('condition、intervention、status 只用于 trial 搜索。')
    const requestOptions = { ...options, limit }
    let result
    switch (entity) {
      case 'gene': result = await searchGenes(input.query, requestOptions); break
      case 'variant': result = await searchVariants(input.query, requestOptions); break
      case 'disease':
      case 'phenotype': result = await searchOls(entity, input.query, requestOptions); break
      case 'drug': result = await searchDrugs(input.query, requestOptions); break
      case 'adverse_event': result = await searchAdverseEvents(input.query, requestOptions); break
      case 'trial': result = await searchTrials(input, requestOptions); break
      case 'protein': result = await searchProteins(input.query, requestOptions); break
      case 'pathway': result = await searchPathways(input.query, requestOptions); break
      default: throw badInput(`不支持的 entity：${entity}`)
    }
    const query = typeof input.query === 'string' ? collapseWhitespace(input.query) : ''
    return finalizeResult({ entity, action: 'search', query, result })
  } catch (error) {
    throw wrapError(entity, error)
  }
}

export async function getBiomed(input = {}, options = {}) {
  const entity = normalizeBiomedEntity(input?.entity)
  if (!entity) throw badInput(`entity 无效。可用值：${BIOMED_GET_ENTITIES.join(', ')}`)
  if (entity === 'adverse_event') throw badInput('adverse_event 不支持 get；请用 biomed_search 查看 FAERS 反应计数。')
  try {
    const id = cleanTextInput(input.id, 'id', 240)
    let result
    switch (entity) {
      case 'gene': result = await getGene(id, options); break
      case 'variant': result = await getVariant(id, options); break
      case 'disease':
      case 'phenotype': result = await getOls(entity, id, options); break
      case 'drug': result = await getDrug(id, options); break
      case 'trial': result = await getTrial(id, options); break
      case 'protein': result = await getProtein(id, options); break
      case 'pathway': result = await getPathway(id, options); break
      default: throw badInput(`不支持的 entity：${entity}`)
    }
    return finalizeResult({ entity, action: 'get', id, result })
  } catch (error) {
    throw wrapError(entity, error)
  }
}

export const biomedInternals = Object.freeze({
  normalizeGeneHit,
  normalizeClinVarDoc,
  variantRelevance,
  normalizeOlsDoc,
  normalizeDrugLabel,
  normalizeTrialStudy,
  normalizeUniProtEntry,
  normalizeReactomeEntry,
  extractProteinChange,
  lucenePhrase,
  normalization: {
    NO_HIT_NOTICE,
  },
})
