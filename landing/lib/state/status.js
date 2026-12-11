let english = ''
let portuguese = ''
let kind = ''
let timer = 0

const good = () => kind === 'ok'
const bad = () => kind === 'err'
const busy = () => kind === 'busy'

function clear() {
  english = ''
  portuguese = ''
  kind = ''
}

function flash(tone, inEnglish, inPortuguese, duration = 2600) {
  clearTimeout(timer)
  kind = tone
  english = inEnglish
  portuguese = inPortuguese
  if (duration) timer = setTimeout(clear, duration)
}

function copyResult(done) {
  if (done) flash('ok', '✓ Copied to the clipboard', '✓ Copiado para a área de transferência')
  else flash('err', "✗ Couldn't copy. Select the text and copy it by hand.", '✗ Não deu para copiar. Selecione o texto e copie manualmente.')
}
