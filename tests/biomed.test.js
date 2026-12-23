import test from 'node:test'
import assert from 'node:assert/strict'
import { internals } from '../index.js'
import {
  BIOMED_ENTITIES,
  biomedInternals,
  convertOneLetterProteinChange,
  getBiomed,
  normalizeBiomedEntity,
  normalizeBiomedLimit,
  normalizeTrialStatus,
  searchBiomed,
} from '../src/biomed.js'
import { HttpError } from '../src/util.js'

test('biomed entity/limit/status normalization and protein variant conversion', () => {
  assert.equal(normalizeBiomedEntity('clinical-trials'), 'trial')
  assert.equal(normalizeBiomedEntity('FAERS'), 'adverse_event')
  assert.equal(normalizeBiomedEntity('unknown'), null)
  assert.equal(normalizeBiomedLimit('3'), 3)
  assert.throws(() => normalizeBiomedLimit(11), /1–10/)
  assert.equal(normalizeTrialStatus('active not recruiting'), 'ACTIVE_NOT_RECRUITING')
  assert.throws(() => normalizeTrialStatus('bogus'), /status 无效/)
  assert.equal(convertOneLetterProteinChange('V600E'), 'Val600Glu')
  assert.equal(convertOneLetterProteinChange('604'), '')
  assert.equal(BIOMED_ENTITIES.length, 9)
})

test('gene search normalizes MyGene hits and only links numeric Entrez ids to NCBI', async () => {
  let captured = ''
  const request = async (url) => {
    captured = url
    return {
      data: {
        total: 2,
        hits: [
          {
            _id: '3845', entrezgene: '3845', symbol: 'KRAS', name: 'KRas proto-oncogene, GTPase',
            summary: 'Signal transducer in the Ras-MAPK pathway.', alias: ['KRAS2', 'K-Ras'],
            genomic_pos: { chr: '12', start: 25205246, end: 25326473 }, type_of_gene: 'protein-coding',
            ensembl: { gene: 'ENSG00000133703' }, uniprot: { 'Swiss-Prot': 'P01116' },
          },
          {
            _id: 'ENSG00000220635', symbol: 'KRASP1', name: 'KRAS pseudogene',
            genomic_pos: { chr: '6', start: 54770583, end: 54771134 }, type_of_gene: 'pseudo',
          },
        ],
      },
    }
  }
  const result = await searchBiomed({ entity: 'gene', query: 'KRAS', limit: 2 }, { request })
  const url = new URL(captured)
  assert.equal(url.origin + url.pathname, 'https://mygene.info/v3/query')
  assert.equal(url.searchParams.get('q'), 'KRAS')
  assert.equal(url.searchParams.get('species'), 'human')
  assert.equal(url.searchParams.get('size'), '2')
  assert.equal(result.ok, true)
  assert.equal(result.entity, 'gene')
  assert.equal(result.source, 'MyGene.info')
  assert.equal(result.total, 2)
  assert.equal(result.items.length, 2)
  assert.equal(result.items[0].id, '3845')
  assert.equal(result.items[0].url, 'https://www.ncbi.nlm.nih.gov/gene/3845')
  assert.ok(result.items[0].facts.some(fact => fact.includes('UniProt：P01116')))
  assert.ok(result.items[0].facts.some(fact => fact.includes('Ensembl：ENSG00000133703')))
  assert.equal(result.items[1].url, 'https://www.ensembl.org/id/ENSG00000220635')
  assert.ok(result.notices.some(notice => notice.includes('MyGene.info')))
})

test('variant search ranks the matching protein change first and never leaks the NCBI key', async () => {
  const requests = []
  const summaryDocs = {
    111: {
      title: 'NM_004333.6(BRAF):c.1799T>G (p.Val600Gly)', genes: [{ symbol: 'BRAF' }],
      molecular_consequence_list: ['missense variant'], protein_change: 'V600G',
      germline_classification: { description: 'Pathogenic', review_status: 'reviewed by expert panel', last_evaluated: '2020/06/25 00:00', trait_set: [{ trait_name: 'RASopathy' }] },
      variation_set: [{ variation_name: 'NM_004333.6(BRAF):c.1799T>G (p.Val600Gly)', variation_xrefs: [{ db_source: 'dbSNP', db_id: '113488022' }] }],
    },
    222: {
      title: 'NM_004333.6(BRAF):c.1799T>A (p.Val600Glu)', genes: [{ symbol: 'BRAF' }],
      molecular_consequence_list: ['missense variant'], protein_change: 'V600E',
      germline_classification: { description: 'Conflicting classifications of pathogenicity', review_status: 'criteria provided, conflicting classifications', last_evaluated: '2026/03/11 00:00', trait_set: [{ trait_name: 'Vascular malformation' }, { trait_name: 'not provided' }] },
      variation_set: [{ variation_name: 'NM_004333.6(BRAF):c.1799T>A (p.Val600Glu)', variation_loc: [{ assembly_name: 'GRCh38', chr: '7', band: '7q34', start: '140753336' }], variation_xrefs: [{ db_source: 'dbSNP', db_id: '113488022' }] }],
    },
    333: {
      title: 'NM_004333.6(BRAF):c.1794_1796dup (p.Thr599dup)', genes: [{ symbol: 'BRAF' }],
      germline_classification: { description: 'Pathogenic', trait_set: [] },
      variation_set: [{ variation_name: 'NM_004333.6(BRAF):c.1794_1796dup (p.Thr599dup)' }],
    },
  }
  const request = async (url) => {
    requests.push(url)
    if (url.includes('/esearch.fcgi')) {
      return { data: { esearchresult: { count: '3', idlist: ['111', '222', '333'] } } }
    }
    if (url.includes('/esummary.fcgi')) return { data: { result: { uids: ['111', '222', '333'], ...summaryDocs } } }
    throw new Error(`unexpected url ${url}`)
  }
  const result = await searchBiomed(
    { entity: 'variant', query: 'BRAF V600E', limit: 3 },
    { request, secrets: { ncbi: 'test-secret-key' }, email: 'test@example.org' },
  )
  assert.equal(result.source, 'NCBI ClinVar')
  assert.equal(result.total, 3)
  assert.equal(result.items[0].id, '222')
  assert.equal(result.items[0].proteinChange, 'p.Val600Glu')
  assert.ok(result.items[0].facts.includes('临床分类：Conflicting classifications of pathogenicity'))
  assert.ok(result.items[0].facts.includes('dbSNP：113488022'))
  assert.ok(!result.items[0].facts.join(' ').includes('not provided'))
  assert.equal(result.items[1].id, '111')
  assert.match(requests[0], /api_key=test-secret-key/u)
  assert.ok(!JSON.stringify(result).includes('test-secret-key'))
  const direct = await getBiomed({ entity: 'variant', id: '222' }, { request })
  assert.equal(direct.action, 'get')
  assert.equal(direct.returned, 1)
  assert.equal(direct.total, 1)
})

test('OLS4 disease and phenotype searches normalize ontology terms and use the right ontology', async () => {
  const calls = []
  const request = async (url) => {
    calls.push(url)
    if (url.includes('/search?')) {
      return {
        data: {
          response: {
            numFound: 12,
            docs: [{
              iri: 'http://purl.obolibrary.org/obo/MONDO_0005105', label: 'melanoma', obo_id: 'MONDO:0005105',
              ontology_name: 'mondo', ontology_prefix: 'MONDO', exact_synonyms: ['malignant melanoma'],
              description: ['A malignant tumor arising from melanocytes.'],
            }],
          },
        },
      }
    }
    if (url.includes('/ontologies/hp/terms')) {
      return {
        data: {
          _embedded: {
            terms: [{
              iri: 'http://purl.obolibrary.org/obo/HP_0001250', label: 'Seizure', obo_id: 'HP:0001250',
              ontology_name: 'hp', ontology_prefix: 'HP', synonyms: ['Epilepsy', 'Seizures'], description: ['A seizure is a transient event.'],
            }],
          },
        },
      }
    }
    throw new Error(`unexpected url ${url}`)
  }
  const disease = await searchBiomed({ entity: 'disease', query: 'melanoma', limit: 2 }, { request })
  const searchUrl = new URL(calls[0])
  assert.equal(searchUrl.searchParams.get('ontology'), 'mondo')
  assert.equal(searchUrl.searchParams.get('rows'), '2')
  assert.equal(disease.items[0].id, 'MONDO:0005105')
  assert.equal(disease.items[0].url, 'https://purl.obolibrary.org/obo/MONDO_0005105')
  assert.equal(disease.total, 12)
  const phenotype = await getBiomed({ entity: 'phenotype', id: 'HP:0001250' }, { request })
  const getUrl = new URL(calls[1])
  assert.equal(getUrl.pathname, '/ols4/api/ontologies/hp/terms')
  assert.equal(getUrl.searchParams.get('obo_id'), 'HP:0001250')
  assert.equal(phenotype.items[0].name, 'Seizure')
  assert.ok(phenotype.items[0].facts.some(fact => fact.includes('Epilepsy')))
})

test('openFDA drug labels are summarized with warnings and 404 is an empty result', async () => {
  let calledUrl = ''
  const record = {
    id: 'label-uuid-1',
    openfda: {
      generic_name: ['WARFARIN SODIUM'], brand_name: ['Warfarin Sodium'], manufacturer_name: ['Teva'],
      route: ['ORAL'], spl_set_id: ['set-uuid-1'],
    },
    boxed_warning: ['WARNING: BLEEDING RISK. Warfarin can cause major bleeding.'],
    indications_and_usage: ['Used for the prophylaxis and treatment of venous thrombosis.'],
    dosage_and_administration: ['Individualize dosing based on INR.'],
  }
  const request = async (url) => {
    calledUrl = url
    return { data: { meta: { results: { total: 78 } }, results: [record] } }
  }
  const result = await searchBiomed({ entity: 'drug', query: 'warfarin', limit: 1 }, { request })
  const search = new URL(calledUrl).searchParams.get('search')
  assert.equal(search, 'openfda.generic_name:"warfarin" OR openfda.brand_name:"warfarin"')
  assert.equal(result.total, 78)
  assert.equal(result.items[0].id, 'WARFARIN SODIUM')
  assert.equal(result.items[0].name, 'Warfarin Sodium')
  assert.ok(result.items[0].sections.some(section => section.label.includes('黑框警告') && section.text.includes('BLEEDING RISK')))
  assert.ok(result.items[0].summary.includes('适应症'))
  assert.match(result.items[0].url, /^https:\/\/dailymed\.nlm\.nih\.gov\//u)
  const empty = await searchBiomed({ entity: 'drug', query: 'nothing-here' }, {
    request: async () => { throw new HttpError(404, 'Not Found') },
  })
  assert.equal(empty.returned, 0)
  assert.equal(empty.total, 0)
  assert.ok(empty.notices.some(notice => notice.includes('没有找到')))
})

test('FAERS adverse-event search reports counts with a non-incidence warning', async () => {
  let called = ''
  const request = async (url) => {
    called = url
    return { data: { results: [{ term: 'NAUSEA', count: 6098 }, { term: 'DYSPNOEA', count: 8604 }] } }
  }
  const result = await searchBiomed({ entity: 'adverse_event', query: 'warfarin', limit: 1 }, { request })
  const query = new URL(called).searchParams
  assert.equal(query.get('count'), 'patient.reaction.reactionmeddrapt.exact')
  assert.match(query.get('search'), /generic_name:"warfarin"/u)
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].name, 'NAUSEA')
  assert.equal(result.items[0].count, 6098)
  assert.ok(result.notices.some(notice => notice.includes('不是发生率')))
  await assert.rejects(() => getBiomed({ entity: 'adverse_event', id: 'NAUSEA' }, { request }), /不支持 get/u)
})

test('ClinicalTrials.gov search filters and detail view preserve trial data without contact info', async () => {
  const calls = []
  const protocol = {
    identificationModule: { nctId: 'NCT06774989', briefTitle: 'A melanoma study', officialTitle: 'Official melanoma study title' },
    statusModule: {
      overallStatus: 'RECRUITING', startDateStruct: { date: '2025-01-02' },
      primaryCompletionDateStruct: { date: '2028-01' }, lastUpdatePostDateStruct: { date: '2025-03-18' },
    },
    sponsorCollaboratorsModule: { leadSponsor: { name: 'AP-HP' } },
    descriptionModule: { briefSummary: 'A study summary for melanoma.' },
    conditionsModule: { conditions: ['Melanoma'] },
    designModule: { studyType: 'OBSERVATIONAL', phases: ['PHASE2'], enrollmentInfo: { count: 66, type: 'ESTIMATED' } },
    armsInterventionsModule: { interventions: [{ type: 'DRUG', name: 'Encorafenib' }] },
    eligibilityModule: { eligibilityCriteria: 'Adults with BRAF-mutant melanoma.' },
    outcomesModule: { primaryOutcomes: [{ measure: 'Progression-free survival', timeFrame: '12 months' }] },
    contactsLocationsModule: {
      locations: [{ facility: 'Hospital A', city: 'Paris', country: 'France', contacts: [{ name: 'Dr Contact', email: 'private-contact@example.org' }] }],
    },
  }
  const request = async (url) => {
    calls.push(url)
    if (url.includes('/studies/NCT06774989')) return { data: { protocolSection: protocol } }
    if (url.startsWith('https://clinicaltrials.gov/api/v2/studies?')) {
      return { data: { totalCount: 20, studies: [{ protocolSection: protocol }] } }
    }
    throw new Error(`unexpected url ${url}`)
  }
  const search = await searchBiomed({
    entity: 'trial', condition: 'melanoma', intervention: 'BRAF', status: 'recruiting', limit: 2,
  }, { request })
  const searchParams = new URL(calls[0]).searchParams
  assert.equal(searchParams.get('query.cond'), 'melanoma')
  assert.equal(searchParams.get('query.intr'), 'BRAF')
  assert.equal(searchParams.get('filter.overallStatus'), 'RECRUITING')
  assert.equal(searchParams.get('countTotal'), 'true')
  assert.equal(searchParams.get('fields').includes('StudyType'), true)
  assert.equal(search.total, 20)
  assert.equal(search.filters.status, 'RECRUITING')
  assert.equal(search.items[0].id, 'NCT06774989')
  assert.ok(search.items[0].facts.includes('研究类型：OBSERVATIONAL · Phase 2'))
  assert.equal(search.items[0].sections.length, 0)
  const detail = await getBiomed({ entity: 'trial', id: 'nct06774989' }, { request })
  assert.equal(detail.total, 1)
  assert.ok(detail.items[0].sections.some(section => section.label === '入组标准（登记原文节选）'))
  assert.ok(detail.items[0].sections.some(section => section.label === '主要结局指标'))
  assert.ok(!JSON.stringify(detail).includes('private-contact@example.org'))
  assert.equal(detail.items[0].countries[0].country, 'France')
  await assert.rejects(() => getBiomed({ entity: 'trial', id: 'bad' }, { request }), /NCT01234567/u)
})

test('UniProt and Reactome adapters query the right IDs and normalize details', async () => {
  let proteinUrl = ''
  const uniprotEntry = {
    entryType: 'UniProtKB reviewed (Swiss-Prot)', primaryAccession: 'P01116', uniProtkbId: 'RASK_HUMAN',
    organism: { scientificName: 'Homo sapiens' }, genes: [{ geneName: { value: 'KRAS' } }],
    proteinDescription: { recommendedName: { fullName: { value: 'GTPase KRas' } } },
    sequence: { length: 189 },
    comments: [{ commentType: 'FUNCTION', texts: [{ value: 'Signal transducer in the Ras-MAPK pathway.' }] }],
  }
  const protein = await searchBiomed({ entity: 'protein', query: 'KRAS' }, {
    request: async (url) => {
      proteinUrl = url
      return { data: { results: [uniprotEntry] }, headers: new Headers({ 'x-total-results': '1' }) }
    },
  })
  assert.equal(new URL(proteinUrl).searchParams.get('query'), '(gene:KRAS OR protein_name:KRAS) AND organism_id:9606 AND reviewed:true')
  assert.equal(protein.items[0].id, 'P01116')
  assert.equal(protein.items[0].name, 'GTPase KRas')
  assert.equal(protein.items[0].length, 189)
  assert.equal(protein.total, 1)
  const byAccession = await getBiomed({ entity: 'protein', id: 'P01116' }, {
    request: async (url) => {
      proteinUrl = url
      return { data: { results: [uniprotEntry] }, headers: new Headers({ 'x-total-results': '1' }) }
    },
  })
  assert.equal(new URL(proteinUrl).searchParams.get('query'), 'accession:P01116')
  assert.equal(byAccession.returned, 1)
  assert.equal(byAccession.total, 1)

  const reactomeCalls = []
  const pathway = await searchBiomed({ entity: 'pathway', query: 'KRAS', limit: 2 }, {
    request: async (url) => {
      reactomeCalls.push(url)
      return {
        data: {
          rowCount: 2,
          results: [{ entries: [{ stId: 'R-HSA-6802949', name: 'Signaling by RAS mutants', summation: '<span class="highlighting">KRAS</span> signaling', species: ['Homo sapiens'], isDisease: true }] }],
        },
      }
    },
  })
  assert.equal(new URL(reactomeCalls[0]).searchParams.get('types'), 'Pathway')
  assert.equal(pathway.items[0].summary, 'KRAS signaling')
  assert.ok(pathway.items[0].facts.includes('与疾病相关'))
  assert.equal(pathway.items[0].url, 'https://reactome.org/content/detail/R-HSA-6802949')
  const detail = await getBiomed({ entity: 'pathway', id: 'R-HSA-6802949' }, {
    request: async () => ({
      data: {
        stId: 'R-HSA-6802949', displayName: 'Signaling by RAS mutants',
        summation: [{ text: 'A detailed pathway summary.' }], speciesName: 'Homo sapiens', isInDisease: true, releaseDate: '2016-09-19',
      },
    }),
  })
  assert.equal(detail.items[0].summary, 'A detailed pathway summary.')
  assert.ok(detail.items[0].facts.includes('发布日期：2016-09-19'))
})

test('biomed errors are annotated and renderer includes provenance, notices and next steps', async () => {
  await assert.rejects(
    () => searchBiomed({ entity: 'gene', query: 'KRAS' }, { request: async () => { throw new Error('boom') } }),
    /MyGene.info 查询失败：boom/u,
  )
  await assert.rejects(() => searchBiomed({ entity: 'gene', query: '' }), /query 不能为空/u)
  await assert.rejects(() => searchBiomed({ entity: 'gene', query: 'KRAS', status: 'RECRUITING' }), /只用于 trial/u)
  const result = {
    ok: true, action: 'search', entity: 'drug', entityLabel: '药物', query: 'warfarin',
    source: 'openFDA Drug Labels', total: 1,
    items: [{ id: 'WARFARIN SODIUM', name: 'Warfarin Sodium', subtitle: 'openFDA 药品标签', facts: ['生产商：Teva'], summary: '适应症（节选）', url: 'https://example.org/drug' }],
    notices: ['not a medical advice'],
  }
  const rendered = internals.renderBiomedValue(result)[0].text
  assert.match(rendered, /外部公共数据库/u)
  assert.match(rendered, /Warfarin Sodium/u)
  assert.match(rendered, /生产商：Teva/u)
  assert.match(rendered, /https:\/\/example.org\/drug/u)
  assert.match(rendered, /not a medical advice/u)
  assert.match(rendered, /下一步/u)
})
