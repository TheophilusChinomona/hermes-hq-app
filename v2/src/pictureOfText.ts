// Office apps copy a picture of the selection beside its text. Chromium names a copied picture
// image.png. A file copied in Finder keeps its own name, which is also the clipboard's text.
export function pictureOfText(data: DataTransfer, files: File[]) {
  const text = data.getData('text/plain').trim()
  return (
    files.length === 1 &&
    files[0].type === 'image/png' &&
    files[0].name === 'image.png' &&
    !!text &&
    text !== 'image.png' &&
    !/^[a-z][a-z\d+.-]*:\/\/\S+$/i.test(text)
  )
}
