/** Hold a fixture response until the test has exercised a second action. */
export function hold() {
  let resolve!: () => void
  const promise = new Promise<void>((release) => {
    resolve = release
  })
  return { promise, resolve }
}
