import { previewURL } from './browser'
import { productOptions, shoppingLink, values, word, words, type Card } from './chatCards'

export type CardPhotoRequest = { urls: string[]; pages: string[]; full?: boolean }
export type CardPhoto = { data?: string; url?: string }

const unique = (list: unknown[]) => [...new Set(list.flatMap((raw) => shoppingLink(raw) || []))]
/** The photos the Bot gave, and the pages to look for one on when it gave none. */
export function cardPhotos(card: Card) {
  const urls = unique([card.data.image, ...words(card.data.images)]).slice(0, card.kind === 'hotel' ? 12 : 9)
  const pages = unique(
    card.kind === 'hotel' ? [card.link] : [card.link, ...values(card.data.offers).map((o) => o.url)],
  ).slice(0, 4)
  return { urls, pages }
}

/** What the gallery opens on: the photo already showing, even one the store's page gave after the Bot's own failed. */
export function galleryPhotos(urls: string[], shown?: string) {
  if (!shown) return { urls, start: 0 }
  const start = urls.findIndex((url) => previewURL(url)?.href === shown)
  return start < 0 ? { urls: [shown, ...urls], start: 0 } : { urls, start }
}

export type OrderProduct = {
  title: string
  store: string
  link?: string
  urls: string[]
  pages: string[]
  options: { name: string; value: string }[]
  price?: unknown
  currency?: unknown
  quantity: number
  source?: Card
  time?: number
}
export type Seen = { card: Card; time?: number }
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The product page an order's item opens: the product this chat showed before, else the item's own link. */
export function orderProduct(card: Card, index: number, seen: Seen[]): OrderProduct | undefined {
  const item = values(card.data.items)[index]
  const title = item && word(item, 'title')
  if (!title) return
  const own = shoppingLink(item.url)
  const products = seen.filter(({ card }) => card.kind === 'shopping' && card.link)
  const found =
    (own && products.findLast(({ card: c }) => c.link === own)) ||
    products.findLast(({ card: c }) => same(c.title, title) && same(c.overline, card.title)) ||
    // A product that named no store may be this one, unless the item has its own link.
    (own ? undefined : products.findLast(({ card: c }) => same(c.title, title) && !word(c.data, 'store')))
  const link = own ?? found?.card.link
  if (!link) return
  const options = (productOptions(item.options) ?? []).map(({ name, value }) => ({ name, value }))
  const photos = found ? cardPhotos(found.card) : { urls: [], pages: [] }
  const quantity = Number(item.qty ?? 1)
  return {
    title,
    store: card.title,
    link,
    quantity,
    urls: unique([item.image, ...photos.urls]).slice(0, 9),
    pages: unique([link, ...photos.pages]).slice(0, 4),
    options: options.length
      ? options
      : ((found && productOptions(found.card.data.options)) || []).map(({ name, value }) => ({
          name,
          value,
        })),
    // The order's own price is current. Only one taken from an earlier card can be out of date.
    ...(item.price != null
      ? { price: item.price, currency: card.data.currency }
      : { price: found?.card.data.price, currency: found?.card.data.currency, time: found?.time }),
    source: found?.card,
  }
}
