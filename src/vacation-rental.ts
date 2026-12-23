import { isNodeReference } from './analyzers/helpers.js'
import { pageBusinessNodes } from './local-business.js'
import type { StructuredDataEntry } from './types.js'

/**
 * What Google's vacation rental markup lacks on one node, named the way Search
 * Console names it (`containsPlace.bed`).
 * https://developers.google.com/search/docs/appearance/structured-data/vacation-rental
 */
export interface VacationRentalGaps {
  required: string[]
  recommended: string[]
  /** Share of the recommended properties present, 0 to 1. */
  recommendedCoverage: number
}

type Resolve = (value: unknown) => StructuredDataEntry | null

export const VACATION_RENTAL_MIN_IMAGES = 8
const MIN_GEO_DECIMALS = 5

/** `brand` is left out: it holds a Hotel Center brand ID, which most owners do not have. */
const RECOMMENDED = [
  'additionalType', 'description', 'checkinTime', 'checkoutTime', 'knowsLanguage', 'aggregateRating', 'review',
]
const RECOMMENDED_ADDRESS = ['streetAddress', 'addressLocality', 'addressRegion', 'postalCode', 'addressCountry']
const RECOMMENDED_PLACE = [
  'additionalType', 'amenityFeature', 'bed', 'floorSize', 'numberOfBathroomsTotal', 'numberOfBedrooms', 'numberOfRooms',
]

const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value])

function isPresent(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(isPresent)
  if (typeof value === 'string') return value.trim() !== ''
  if (value && typeof value === 'object') return Object.keys(value).length > 0
  return value !== undefined && value !== null
}

/** Whether a node lists VacationRental in its `@type`, as a bare name or a schema.org URL. */
function isVacationRental(node: StructuredDataEntry): boolean {
  return asList(node['@type']).some((type) =>
    typeof type === 'string' && type.trim().replace(/^(?:https?:\/\/schema\.org\/|schema:)/i, '') === 'VacationRental')
}

/** What a page writes about a rental it only mentions, such as a story's `about`. */
const MENTION_KEYS = new Set(['@context', '@id', '@type', 'name', 'url', 'description', 'sameAs'])

/**
 * The vacation rentals a page describes. Nodes with the same `@id` are one
 * rental, so their properties are joined, as JSON-LD does. A rental the page
 * only mentions under `about` or `mainEntity`, by name or link, is left out.
 */
export function pageVacationRentals(
  structuredData: StructuredDataEntry[],
  pageUrl: string,
  resolve: Resolve,
): StructuredDataEntry[] {
  const topLevel = new Set<unknown>(structuredData)
  const rentals = new Map<unknown, { node: StructuredDataEntry; described: boolean }>()

  for (const { node: declared } of pageBusinessNodes(structuredData)) {
    const node = resolve(declared) ?? declared
    if (!isVacationRental(node) || isNodeReference(node)) continue

    const id = node['@id']
    let key: unknown = node
    if (typeof id === 'string' && !id.startsWith('_:')) {
      try {
        key = new URL(id, pageUrl).href
      } catch {
        key = id
      }
    }

    const rental = rentals.get(key) ?? { node: {}, described: false }
    for (const [prop, value] of Object.entries(node)) {
      if (!isPresent(rental.node[prop])) rental.node[prop] = value
    }
    rental.described ||= topLevel.has(node) || Object.keys(node).some((prop) => !MENTION_KEYS.has(prop))
    rentals.set(key, rental)
  }

  return [...rentals.values()].filter(({ described }) => described).map(({ node }) => node)
}

function countImages(value: unknown, resolve: Resolve): number {
  const urls = new Set<string>()
  for (const image of asList(value)) {
    const node = resolve(image)
    const url = typeof image === 'string' ? image : node && !isNodeReference(node) ? node.contentUrl ?? node.url ?? node['@id'] : null
    if (typeof url === 'string' && url.trim()) urls.add(url.trim())
  }
  return urls.size
}

const decimalsOf = (value: unknown): number => /^\s*[-+]?\d+\.(\d+)\s*$/.exec(String(value))?.[1].length ?? 0

/**
 * Whether a coordinate has the precision Google asks for. JSON numbers lose
 * trailing zeros, so 43.659 may have been written 43.65900. A pair is rounded
 * together, so a number also passes when the other coordinate is precise.
 */
function isPrecise(value: unknown, other: unknown): boolean {
  return decimalsOf(value) >= MIN_GEO_DECIMALS || (typeof value === 'number' && decimalsOf(other) >= MIN_GEO_DECIMALS)
}

export function vacationRentalGaps(node: StructuredDataEntry, resolve: Resolve): VacationRentalGaps {
  // JSON-LD may wrap a single value in an array.
  const one = (value: unknown): StructuredDataEntry | null => resolve(Array.isArray(value) ? value[0] : value)
  const nodes = (value: unknown): StructuredDataEntry[] =>
    asList(value).map(resolve).filter((item): item is StructuredDataEntry => item !== null)
  const required: string[] = []
  const recommended: string[] = []

  for (const prop of ['identifier', 'name']) {
    if (!isPresent(node[prop])) required.push(prop)
  }

  if (countImages(node.image, resolve) < VACATION_RENTAL_MIN_IMAGES) {
    required.push(`image (needs at least ${VACATION_RENTAL_MIN_IMAGES})`)
  }

  const geo = one(node.geo)
  const coordinates = { latitude: node.latitude ?? geo?.latitude, longitude: node.longitude ?? geo?.longitude }
  for (const [prop, value, other] of [
    ['latitude', coordinates.latitude, coordinates.longitude],
    ['longitude', coordinates.longitude, coordinates.latitude],
  ] as const) {
    if (!isPresent(value)) required.push(prop)
    else if (!isPrecise(value, other)) required.push(`${prop} (needs at least ${MIN_GEO_DECIMALS} decimal places)`)
  }

  // A rental may list several places; each one is judged.
  const places = nodes(node.containsPlace)
  if (places.length === 0) {
    required.push('containsPlace')
  } else if (places.some((place) => !(Number(one(place.occupancy)?.value) > 0))) {
    required.push('containsPlace.occupancy.value')
  }

  // Google requires a date on every review of a vacation rental.
  if (isPresent(node.review) && nodes(node.review).some((review) => !isPresent(review.datePublished))) {
    required.push('review.datePublished')
  }

  for (const prop of RECOMMENDED) {
    if (!isPresent(node[prop])) recommended.push(prop)
  }
  const address = one(node.address)
  for (const prop of RECOMMENDED_ADDRESS) {
    if (!isPresent(address?.[prop])) recommended.push(`address.${prop}`)
  }
  for (const prop of RECOMMENDED_PLACE) {
    if (places.length === 0 || places.some((place) => !isPresent(place[prop]))) recommended.push(`containsPlace.${prop}`)
    else if (prop === 'bed' && places.some((place) => nodes(place.bed).some((bed) => !isPresent(bed.numberOfBeds) || !isPresent(bed.typeOfBed)))) {
      recommended.push('containsPlace.bed (needs numberOfBeds and typeOfBed)')
    }
  }

  const total = RECOMMENDED.length + RECOMMENDED_ADDRESS.length + RECOMMENDED_PLACE.length
  return { required, recommended, recommendedCoverage: (total - recommended.length) / total }
}
