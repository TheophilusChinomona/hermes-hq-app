/** Wait up to 600 ms for a system prompt to finish and its window to regain focus. */
export async function waitForFocus(focused: () => boolean) {
  for (let n = 0; n < 15 && !focused(); n++) await new Promise((resolve) => setTimeout(resolve, 40))
  return focused()
}
