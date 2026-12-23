export function useClipboard(backend) {
  async function copyText(text, payload = {}) {
    if (!text) return

    if (backend.value?.copy) {
      await backend.value.copy({
        text,
        ...payload
      })
      return
    }

    await navigator.clipboard.writeText(text)
  }

  /**
   * Copy text that is still being fetched. Browsers only allow clipboard writes
   * shortly after a user action, so where possible the write starts right away and
   * the browser waits for the text.
   */
  async function copyPending(textPromise, payload = {}) {
    const canWriteLater = typeof ClipboardItem === 'function' && navigator.clipboard?.write
    if (backend.value?.copy || !canWriteLater) {
      return copyText(await textPromise, payload)
    }

    const blob = textPromise.then(text => new Blob([text], { type: 'text/plain' }))
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
    } catch (error) {
      await textPromise  // if the text itself failed, report that instead
      throw error
    }
  }

  async function readText() {
    if (backend.value?.paste) {
      return backend.value.paste()
    }

    return navigator.clipboard.readText()
  }

  return {
    copyText,
    copyPending,
    readText
  }
}
