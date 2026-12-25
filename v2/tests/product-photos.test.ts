import test from 'node:test'
import assert from 'node:assert/strict'
import { pagePhotos, photoKind, ProductPhotos } from '../electron/productPhotos'
import type { Part } from '../electron/linkPreview'
import { cardPhotos, galleryPhotos, orderProduct } from '../src/shared/cardPhotos'
import type { Card } from '../src/shared/chatCards'

const png = (width = 800, height = 600) => {
  const data = Buffer.alloc(64)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(data)
  data.writeUInt32BE(width, 16)
  data.writeUInt32BE(height, 20)
  return data
}
const page = new URL('https://shop.example.com/lamp')

test('a photo is known by its bytes, never by its name or type', () => {
  assert.deepEqual(photoKind(png()), { mime: 'image/png', width: 800, height: 600 })
  const jpeg = Buffer.alloc(40)
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 90, 0, 120]).copy(jpeg)
  assert.deepEqual(photoKind(jpeg), { mime: 'image/jpeg', width: 120, height: 90 })
  assert.equal(photoKind(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), undefined)
  assert.equal(photoKind(Buffer.from('<html><body>Please sign in</body></html>')), undefined)
})
test('a page gives its own product photo first and never a logo, an icon or a reviewer', () => {
  const html = `<head><base href="/media/"><meta property="og:image" content="/share.jpg?a=1&amp;b=2">
    <meta name="twitter:image" content="https://10.0.0.8/private.jpg"><link rel="image_src" href="logo.png">
    <link rel="icon" href="/favicon.ico"><script type="application/ld+json">{"@graph":[
      {"@type":"Organization","logo":"/logo.png","image":"/shop-front.jpg"},
      {"@type":"Product","image":["lamp-1.jpg",{"url":"lamp-2.jpg"}],"review":{"image":"/face.jpg"},"brand":{"image":"/brand.jpg"}}]}</script>
    <script type="application/ld+json">{broken</script></head>`
  assert.deepEqual(pagePhotos(html, page).map(String), [
    'https://shop.example.com/media/lamp-1.jpg',
    'https://shop.example.com/media/lamp-2.jpg',
    'https://shop.example.com/share.jpg?a=1&b=2',
  ])
})
function photos(parts: Record<string, Partial<Part>>) {
  const reads: string[] = []
  return {
    reads,
    store: new ProductPhotos(
      (data, mime, edge) => ({ data: Buffer.from(mime + edge + data.length), mime }),
      async (url, kind) => {
        reads.push(kind + ' ' + url.href)
        const part = parts[url.href]
        if (!part) throw Error('Missing')
        return { url, mime: '', data: Buffer.alloc(0), ...part }
      },
    ),
  }
}
test('each given photo is tried, then the store page, and the same photo is read once', async () => {
  const { reads, store } = photos({
    'https://shop.example.com/lamp': { data: Buffer.from('<meta property="og:image" content="/lamp.png">') },
    'https://shop.example.com/lamp.png': { data: png() },
  })
  const request = { urls: ['https://cdn.example.com/gone.png'], pages: ['https://shop.example.com/lamp'] }
  const [one, two] = await Promise.all([store.get(request), store.get(request)])
  assert.equal(one.url, 'https://shop.example.com/lamp.png')
  assert.match(one.data!, /^data:image\/png;base64,/)
  assert.deepEqual(one, two)
  assert.deepEqual(reads, [
    'picture https://cdn.example.com/gone.png',
    'page https://shop.example.com/lamp',
    'picture https://shop.example.com/lamp.png',
  ])
})
test('private addresses, sign-in pages, huge pictures and bad input are refused', async () => {
  const { reads, store } = photos({
    'https://shop.example.com/huge.png': { data: png(20_000, 20_000) },
    'https://shop.example.com/dot.png': { data: png(1, 1) },
    'https://shop.example.com/moved.png': { location: 'https://router.local/a.png' },
    'https://shop.example.com/member': { location: 'https://shop.example.com/login' },
  })
  for (const url of [
    'http://shop.example.com/a.png',
    'https://127.0.0.1/a.png',
    'https://localhost/a.png',
    'file:///Users/me/a.png',
  ])
    assert.deepEqual(await store.get({ urls: [url], pages: [] }), {})
  assert.deepEqual(reads, [])
  assert.deepEqual(
    await store.get({
      urls: ['huge', 'dot', 'moved'].map((n) => `https://shop.example.com/${n}.png`),
      pages: ['https://shop.example.com/member'],
    }),
    {},
  )
  assert.equal(
    reads.some((read) => /router|login/.test(read)),
    false,
  )
  assert.deepEqual(await store.get(undefined as never), {})
  assert.deepEqual(
    await store.get({ urls: 'https://shop.example.com/a.png' as never, pages: [7 as never] }),
    {},
  )
})

const card = (kind: Card['kind'], title: string, overline: string, data: object, link?: string) =>
  ({ kind, title, overline, data, link, details: [] }) as unknown as Card
test('an order item opens the product shown before, or its own link', () => {
  const lamp = card(
    'shopping',
    'Desk lamp',
    'Paper Shop',
    {
      image: 'https://cdn.example.com/a.jpg',
      images: ['http://cdn.example.com/no.jpg', 'https://cdn.example.com/b.jpg'],
      price: 40,
      options: [{ name: 'Color', value: 'Green' }],
      offers: [{ url: 'https://other.example.com/lamp' }],
    },
    'https://shop.example.com/lamp',
  )
  assert.deepEqual(cardPhotos(lamp), {
    urls: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'],
    pages: ['https://shop.example.com/lamp', 'https://other.example.com/lamp'],
  })
  const order = card('order', 'paper shop', 'Order review', {
    items: [
      { title: 'desk lamp', price: 38, qty: 2, options: [{ name: 'Color', value: 'Blue' }] },
      { title: 'Tape', url: 'https://shop.example.com/tape' },
      { title: 'Glue' },
      { title: 'Pen', url: 'javascript:alert(1)' },
    ],
  })
  const seen = [{ card: lamp, time: 5 }]
  const first = orderProduct(order, 0, seen)!
  assert.deepEqual(
    [first.link, first.price, first.quantity, first.time, first.options],
    ['https://shop.example.com/lamp', 38, 2, undefined, [{ name: 'Color', value: 'Blue' }]],
  )
  assert.equal(first.urls.length, 2)
  assert.deepEqual(orderProduct(order, 1, seen)?.pages, ['https://shop.example.com/tape'])
  assert.equal(orderProduct(order, 2, seen), undefined)
  assert.equal(orderProduct(order, 3, seen), undefined)
})
test('an item without a price takes the earlier card’s, with its own currency and age', () => {
  const lamp = card(
    'shopping',
    'Desk lamp',
    '',
    { price: 40, currency: 'EUR' },
    'https://shop.example.com/lamp',
  )
  const order = card('order', 'Paper Shop', 'Order review', {
    currency: 'USD',
    items: [
      { title: 'Desk lamp' },
      { title: 'Desk lamp', price: 38 },
      { title: 'Desk lamp', url: 'https://shop.example.com/other' },
    ],
  })
  const at = (i: number) => orderProduct(order, i, [{ card: lamp, time: 5 }])!
  assert.deepEqual([at(0).price, at(0).currency, at(0).time], [40, 'EUR', 5])
  assert.deepEqual([at(1).price, at(1).currency, at(1).time], [38, 'USD', undefined])
  // Its own link never opens another product's page.
  assert.deepEqual([at(2).link, at(2).source], ['https://shop.example.com/other', undefined])
})
test('the gallery opens on the photo that is showing', () => {
  const urls = ['https://cdn.example.com/gone.png', 'https://cdn.example.com/b.png#x']
  assert.deepEqual(galleryPhotos(urls, 'https://cdn.example.com/b.png'), { urls, start: 1 })
  assert.deepEqual(galleryPhotos(urls, 'https://shop.example.com/found.png'), {
    urls: ['https://shop.example.com/found.png', ...urls],
    start: 0,
  })
  assert.deepEqual(galleryPhotos([], undefined), { urls: [], start: 0 })
})
test('broken page tags and a site’s own marks don’t hide a real photo', () => {
  const html = `<base href="http://[bad"><meta property="og:image" content="/brand-logo-dark.png"><meta name="twitter:image" content="/logo-rug.jpg">
    <link rel="image_src" href="/lamp?fm=svg">`
  assert.deepEqual(pagePhotos(html, page).map(String), ['https://shop.example.com/logo-rug.jpg'])
})
