import { describe, expect, it } from 'vitest'
import { load } from 'cheerio'

import { analyzeSchemaCompleteness } from '../../src/analyzers/schema-completeness.js'
import { getVisibleText, parseJsonLdScripts } from '../../src/analyzers/helpers.js'
import type { AnalysisResult, AuditContext } from '../../src/types.js'

const PAGE_URL = 'https://example.com/faq'
const LONG_ANSWER = 'Yes. We ship to every state in the continental United States, usually within three business days of your order.'
const STRONG_FAQ = {
  type: 'found',
  code: 'schema-completeness.faqpage.strong',
  message: 'FAQPage has 3 Q&A pairs with substantive answers.',
}

function analyze(...jsonLdBlocks: unknown[]): AnalysisResult {
  const scripts = jsonLdBlocks
    .map((block) => `<script type="application/ld+json">${JSON.stringify(block)}</script>`)
    .join('')
  const html = `<!doctype html><html><head><title>FAQ</title>${scripts}</head><body></body></html>`
  const $ = load(html)
  const context: AuditContext = {
    $,
    html,
    url: PAGE_URL,
    headers: {},
    auxiliary: {},
    structuredData: parseJsonLdScripts($),
    textContent: getVisibleText($, html),
    pageTitle: 'FAQ',
  }
  return analyzeSchemaCompleteness(context)
}

function findingsFor(result: AnalysisResult, check: string): AnalysisResult['findings'] {
  return result.findings.filter((finding) => finding.code.startsWith(`schema-completeness.${check}.`))
}

function question(n: number, id = `${PAGE_URL}#q${n}`): Record<string, unknown> {
  return { '@type': 'Question', '@id': id, name: `Question ${n}?`, acceptedAnswer: { '@type': 'Answer', text: LONG_ANSWER } }
}

const ref = (id: string) => ({ '@id': id })

describe('FAQPage questions', () => {
  it('counts questions that mainEntity links by @id, as Yoast writes them', () => {
    const result = analyze({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': ['WebPage', 'FAQPage'], '@id': PAGE_URL, mainEntity: [ref(`${PAGE_URL}#q1`), ref(`${PAGE_URL}#q2`), ref(`${PAGE_URL}#q3`)] },
        question(1),
        question(2),
        question(3),
      ],
    })
    expect(findingsFor(result, 'faqpage')).toEqual([STRONG_FAQ])
  })

  it('follows relative ids into another JSON-LD block', () => {
    const result = analyze(
      { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [ref('#q1'), ref('#q2'), ref('#q3')] },
      { '@context': 'https://schema.org', '@graph': [question(1), question(2), question(3)] },
    )
    expect(findingsFor(result, 'faqpage')).toEqual([STRONG_FAQ])
  })

  it('follows acceptedAnswer references when judging answer length', () => {
    const questionWithLinkedAnswer = (n: number) => ({ ...question(n), acceptedAnswer: ref(`#a${n}`) })
    const answer = (n: number) => ({ '@type': 'Answer', '@id': `#a${n}`, text: LONG_ANSWER })
    const result = analyze({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'FAQPage', mainEntity: [1, 2, 3].map(questionWithLinkedAnswer) },
        answer(1),
        answer(2),
        answer(3),
      ],
    })
    expect(findingsFor(result, 'faqpage')).toEqual([STRONG_FAQ])
  })

  it('does not count a reference to a question the page never defines', () => {
    const result = analyze({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'FAQPage', mainEntity: [ref('#q1'), ref('#q2'), ref('#q-deleted')] },
        question(1, '#q1'),
        question(2, '#q2'),
      ],
    })
    expect(findingsFor(result, 'faqpage').map((finding) => finding.message)).toEqual([
      'FAQPage has only 2 Q&A pair(s) (recommend >= 3).',
    ])
  })

  it('does not join blank node ids across JSON-LD blocks', () => {
    const result = analyze(
      { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [ref('_:b0'), ref('_:b1'), ref('_:b2')] },
      { '@context': 'https://schema.org', '@graph': [question(1, '_:b0'), question(2, '_:b1'), question(3, '_:b2')] },
    )
    expect(findingsFor(result, 'faqpage').map((finding) => finding.message)).toEqual([
      'FAQPage has only 0 Q&A pair(s) (recommend >= 3).',
    ])
  })

  it('evaluates an FAQPage inside @graph once, so it is not counted twice in the score', () => {
    const result = analyze({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'FAQPage', mainEntity: [question(1), question(2), question(3)] },
        { '@type': 'Organization', name: 'Acme' },
      ],
    })
    expect(findingsFor(result, 'faqpage')).toEqual([STRONG_FAQ])
    // FAQPage 100 and a 1-of-7 Organization 20, averaged over the two checks.
    expect(result.score).toBe(60)
  })
})

describe('HowTo steps', () => {
  it('counts steps linked by @id', () => {
    const step = (n: number) => ({ '@type': 'HowToStep', '@id': `#step${n}`, text: `Do step ${n}.` })
    const result = analyze({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'HowTo', name: 'Set up', step: [ref('#step1'), ref('#step2'), ref('#step3')] },
        step(1),
        step(2),
        step(3),
      ],
    })
    expect(findingsFor(result, 'howto').map((finding) => finding.message)).toEqual(['HowTo schema has 3 detailed steps.'])
  })
})

describe('LocalBusiness subtypes', () => {
  // Synthetic business; 7 of the 8 LocalBusiness properties (no geo).
  const inn = {
    '@context': 'https://schema.org',
    '@type': 'Hotel',
    name: 'Juniper Cove Inn',
    address: { '@type': 'PostalAddress', streetAddress: '12 Harbor Road', addressLocality: 'Port Alder', addressRegion: 'ME', postalCode: '04001', addressCountry: 'US' },
    telephone: '+1-207-555-0142',
    openingHours: 'Mo-Su 00:00-23:59',
    priceRange: '$$',
    image: 'https://example.com/inn.jpg',
    url: 'https://example.com/',
  }
  const STRONG_LOCAL = {
    type: 'found',
    code: 'schema-completeness.local-business.strong',
    message: 'LocalBusiness schema is 88% complete.',
  }

  it('checks a Hotel as LocalBusiness rather than as unrecognized schema', () => {
    const result = analyze(inn)
    expect(findingsFor(result, 'local-business')).toEqual([STRONG_LOCAL])
    expect(findingsFor(result, 'schema-depth')).toEqual([])
    expect(result.score).toBe(100)
  })

  it.each<[string, unknown[]]>([
    ['in @graph', [{ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebSite', name: 'Juniper Cove Inn' }, inn] }]],
    ['with a schema.org type URL', [{ ...inn, '@type': 'https://schema.org/Resort' }]],
    ['as a page mainEntity', [{ '@type': 'WebPage', mainEntity: inn }]],
    ['as an @id reference to a node defined elsewhere', [
      { '@type': 'WebPage', mainEntity: { '@type': 'Hotel', '@id': 'https://example.com/#inn' } },
      { '@type': 'Organization', name: 'Harborlight Group', subOrganization: { ...inn, '@id': 'https://example.com/#inn' } },
    ]],
  ])('counts a subtype declared %s', (_where, blocks) => {
    expect(findingsFor(analyze(...blocks), 'local-business')).toEqual([STRONG_LOCAL])
  })

  it('lists the properties a partial Restaurant is missing', () => {
    const result = analyze({ '@type': 'Restaurant', name: 'Cantina Faro Rojo', address: '8 Wharf Lane, Port Alder', telephone: '+1-207-555-0199', url: 'https://example.com/' })
    expect(findingsFor(result, 'local-business')).toEqual([
      { type: 'info', code: 'schema-completeness.local-business.partial', message: 'LocalBusiness schema is 50% complete.' },
    ])
    expect(result.recommendations).toContain('Add missing LocalBusiness properties: openingHours, priceRange, image, geo.')
  })

  it.each<[string, unknown]>([
    ['an Offer seller', { '@type': 'Product', name: 'Trail Map', offers: { '@type': 'Offer', price: '5.00', seller: { '@type': 'Store', name: 'Harbor Outfitters' } } }],
    ['a reference the page never defines', { '@type': 'WebPage', mainEntity: { '@type': 'Hotel', '@id': 'https://example.com/#missing' } }],
  ])('does not check %s as the page business', (_what, block) => {
    expect(findingsFor(analyze(block), 'local-business')).toEqual([])
  })
})

describe('VacationRental', () => {
  // Synthetic rental with everything Google requires and recommends.
  const place = {
    '@type': 'Accommodation',
    additionalType: 'EntirePlace',
    occupancy: { '@type': 'QuantitativeValue', value: 6 },
    amenityFeature: [{ '@type': 'LocationFeatureSpecification', name: 'wifi', value: true }],
    bed: [{ '@type': 'BedDetails', typeOfBed: 'Queen', numberOfBeds: 3 }],
    floorSize: { '@type': 'QuantitativeValue', value: 1400, unitCode: 'FTK' },
    numberOfBathroomsTotal: 2.5,
    numberOfBedrooms: 3,
    numberOfRooms: 6,
  }
  const rental = {
    '@context': 'https://schema.org',
    '@type': 'VacationRental',
    '@id': 'https://example.com/#rental',
    identifier: 'juniper-cove-cottage',
    additionalType: 'Cottage',
    name: 'Juniper Cove Cottage',
    description: 'A three-bedroom cottage on the harbor.',
    image: Array.from({ length: 8 }, (_, i) => `https://example.com/photo-${i}.jpg`),
    geo: { '@type': 'GeoCoordinates', latitude: 43.65912, longitude: -70.25681 },
    address: { '@type': 'PostalAddress', streetAddress: '12 Harbor Road', addressLocality: 'Port Alder', addressRegion: 'ME', postalCode: '04001', addressCountry: 'US' },
    checkinTime: '16:00:00-05:00',
    checkoutTime: '10:00:00-05:00',
    knowsLanguage: 'en-US',
    aggregateRating: { '@type': 'AggregateRating', ratingValue: 4.8, reviewCount: 12 },
    review: [{ '@type': 'Review', author: { '@type': 'Person', name: 'A. Guest' }, datePublished: '2026-05-01' }],
    containsPlace: place,
  }
  const COMPLETE = [{
    type: 'found',
    code: 'schema-completeness.vacation-rental.complete',
    message: 'VacationRental schema has the properties Google requires and recommends.',
  }]
  const messages = (result: AnalysisResult) => findingsFor(result, 'vacation-rental').map((finding) => finding.message)
  const without = (node: object, ...props: string[]) => Object.fromEntries(Object.entries(node).filter(([key]) => !props.includes(key)))

  it('passes a complete rental', () => {
    expect(findingsFor(analyze(rental), 'vacation-rental')).toEqual(COMPLETE)
  })

  it('names every gap Search Console reported for a real rental site', () => {
    const result = analyze({
      '@context': 'https://schema.org',
      '@graph': [{ '@type': 'WebSite', name: 'Juniper Cove' }, {
        ...without(rental, 'additionalType', 'aggregateRating', 'identifier'),
        image: rental.image.slice(0, 3),
        geo: { '@type': 'GeoCoordinates', latitude: 43.66, longitude: -70.26 },
        address: without(rental.address, 'streetAddress'),
        containsPlace: {
          ...without(place, 'numberOfBathroomsTotal', 'amenityFeature', 'bed'),
          occupancy: { '@type': 'QuantitativeValue', minValue: 4, maxValue: 6 },
        },
      }],
    })
    expect(messages(result)).toEqual([
      'VacationRental schema lacks properties Google requires: identifier, image (needs at least 8), latitude (needs at least 5 decimal places), longitude (needs at least 5 decimal places), containsPlace.occupancy.value.',
      'VacationRental schema lacks properties Google recommends: additionalType, aggregateRating, address.streetAddress, containsPlace.amenityFeature, containsPlace.bed, containsPlace.numberOfBathroomsTotal.',
    ])
    expect(result.recommendations.join(' ')).toContain('not ones from Airbnb')
    expect(result.score).toBeLessThan(analyze(rental).score)
  })

  it('counts distinct images, whether URLs or ImageObjects', () => {
    const repeated = analyze({ ...rental, image: Array(8).fill('https://example.com/photo.jpg') })
    expect(messages(repeated)).toEqual(['VacationRental schema lacks properties Google requires: image (needs at least 8).'])
    const objects = rental.image.map((url) => ({ '@type': 'ImageObject', url }))
    expect(findingsFor(analyze({ ...rental, image: objects }), 'vacation-rental')).toEqual(COMPLETE)
  })

  it.each<[string, unknown, unknown, boolean]>([
    ['a number whose trailing zeros JSON dropped', 43.659, -70.25681, true],
    ['five-decimal strings', '43.65910', '-70.25680', true],
    ['a rounded string beside a precise one', '43.659', '-70.25681', false],
    ['a pair of four-decimal numbers', 43.6591, -70.2568, false],
    ['a pair of two-decimal numbers', 43.66, -70.26, false],
  ])('judges the precision of %s', (_what, latitude, longitude, precise) => {
    expect(findingsFor(analyze({ ...without(rental, 'geo'), latitude, longitude }), 'vacation-rental').map((finding) => finding.code)).toEqual([
      precise ? 'schema-completeness.vacation-rental.complete' : 'schema-completeness.vacation-rental.required-missing',
    ])
  })

  it('follows @id references and schema.org type URLs', () => {
    const result = analyze(
      { '@type': 'WebPage', about: { '@id': 'https://example.com/#rental', '@type': 'VacationRental' } },
      { '@graph': [{ ...rental, '@type': ['LodgingBusiness', 'https://schema.org/VacationRental'], containsPlace: ref('#house') }, { ...place, '@id': '#house' }] },
    )
    expect(findingsFor(result, 'vacation-rental')).toEqual(COMPLETE)
  })

  it('reports a gap in any rental on the page', () => {
    const result = analyze({ '@graph': [rental, { ...without(rental, 'identifier'), '@id': '#second' }] })
    expect(messages(result)).toEqual(['VacationRental schema lacks properties Google requires: identifier.'])
  })

  it('does not ask other lodging for vacation rental properties', () => {
    expect(findingsFor(analyze({ ...rental, '@type': 'Hotel' }), 'vacation-rental')).toEqual([])
  })

  it('does not judge a rental the page only mentions', () => {
    const stub = { '@type': 'VacationRental', '@id': 'https://example.com/#rental', name: 'Juniper Cove Cottage' }
    const story = { '@type': 'BlogPosting', headline: 'A weekend away', about: stub }
    expect(findingsFor(analyze({ '@graph': [story, rental] }), 'vacation-rental')).toEqual(COMPLETE)
    expect(findingsFor(analyze(story), 'vacation-rental')).toEqual([])
    // The same few properties at the top level are the page's own, incomplete rental.
    expect(findingsFor(analyze(stub), 'vacation-rental')[0].code).toBe('schema-completeness.vacation-rental.required-missing')
  })

  it('joins one rental split across JSON-LD blocks', () => {
    const { '@type': type, '@id': id, name, image, ...rest } = rental
    expect(findingsFor(analyze({ '@type': type, '@id': id, name, image }, { ...rest, '@type': type, '@id': '/#rental' }), 'vacation-rental')).toEqual(COMPLETE)
  })

  it('reads single values wrapped in arrays or linked by @id', () => {
    const wrapped = { ...rental, geo: [rental.geo], address: [rental.address], containsPlace: [{ ...place, occupancy: [place.occupancy] }] }
    expect(findingsFor(analyze(wrapped), 'vacation-rental')).toEqual(COMPLETE)
    const linked = { ...rental, geo: ref('#geo'), address: ref('#address'), image: rental.image.map((_, i) => ref(`#photo-${i}`)) }
    const parts = [{ ...rental.geo, '@id': '#geo' }, { ...rental.address, '@id': '#address' }, ...rental.image.map((contentUrl, i) => ({ '@type': 'ImageObject', '@id': `#photo-${i}`, contentUrl }))]
    expect(findingsFor(analyze({ '@graph': [linked, ...parts] }), 'vacation-rental')).toEqual(COMPLETE)
    expect(messages(analyze(linked))[0]).toContain('image (needs at least 8), latitude, longitude')
  })

  it.each<[string, Record<string, unknown>, string]>([
    ['no containsPlace', { containsPlace: undefined }, 'requires: containsPlace.'],
    ['an occupancy that is not a number', { containsPlace: { ...place, occupancy: { value: 'six' } } }, 'requires: containsPlace.occupancy.value.'],
    ['one of two places without a guest limit', { containsPlace: [place, without(place, 'occupancy')] }, 'requires: containsPlace.occupancy.value.'],
    ['one of two places without beds', { containsPlace: [place, without(place, 'bed')] }, 'recommends: containsPlace.bed.'],
    ['a bed with no count', { containsPlace: { ...place, bed: { '@type': 'BedDetails', typeOfBed: 'Queen' } } }, 'recommends: containsPlace.bed (needs numberOfBeds and typeOfBed).'],
    ['an undated review', { review: without(rental.review[0], 'datePublished') }, 'requires: review.datePublished.'],
    ['blank and empty values', { identifier: ' ', knowsLanguage: [], aggregateRating: {} }, 'requires: identifier.'],
  ])('reports %s', (_what, change, expected) => {
    expect(messages(analyze({ ...rental, ...change }))[0]).toContain(expected)
  })

  it('scores on required gaps, then on the share of recommended properties, by the weakest rental', () => {
    // Every result averages the same LocalBusiness check with this one.
    const complete = analyze(rental).score
    const fewGaps = analyze(without(rental, 'review', 'aggregateRating')).score
    const thin = { ...without(rental, 'review', 'aggregateRating', 'checkinTime', 'checkoutTime', 'knowsLanguage'), '@id': '#thin' }
    const manyGaps = analyze(thin).score
    const requiredGap = analyze(without(rental, 'identifier')).score
    expect(fewGaps).toBe(complete)
    expect(manyGaps).toBe(complete - 20)
    expect(requiredGap).toBeLessThan(manyGaps)
    expect(analyze({ '@graph': [rental, thin] }).score).toBe(manyGaps)
  })
})
