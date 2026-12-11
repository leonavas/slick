export const installCommand = 'curl -fsSL https://slick.leonavas.com/install.sh | sh'

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
