/** A JPEG's width and height, from its first frame header. */
export function nativeImageSize(data: Buffer): [number, number] {
  for (let at = 2; at < data.length - 9; at += 2 + data.readUInt16BE(at + 2))
    if (data[at] === 0xff && data[at + 1] >= 0xc0 && data[at + 1] <= 0xc3)
      return [data.readUInt16BE(at + 7), data.readUInt16BE(at + 5)]
  throw Error('Expected a JPEG')
}
