export const ssr = true

const heads = {
  en: {
    title: 'slick — ultrafast, slim and beautiful Slack TUI',
    description: "slick is an ultrafast, slim and beautiful Slack client for the terminal. One small Rust binary, no browser inside: channels, DMs, threads, search, reactions and Slack's hotkeys.",
  },
  'pt-BR': {
    title: 'slick — TUI de Slack ultrarrápida, enxuta e bonita',
    description: 'slick é um cliente de Slack para o terminal, ultrarrápido, enxuto e bonito. Um binário Rust pequeno, sem navegador dentro: canais, DMs, threads, busca, reações e os atalhos do Slack.',
  },
}

const known = wanted => ({ en: 'en', pt: 'pt-BR', 'pt-BR': 'pt-BR' })[wanted]

export function load({ query, cookies, request, setHeaders }) {
  const reads = /(^|,)\s*pt\b/i.test(request.headers.get('accept-language') ?? '')
  const lang = known(query.lang) ?? known(cookies.get('lang')) ?? (reads ? 'pt-BR' : 'en')
  setHeaders({ vary: 'Accept, Accept-Language, Cookie' })
  return { lang, ...heads[lang] }
}

export const actions = {
  choose_language({ input, cookies }) {
    const lang = known(input?.lang)
    if (lang) cookies.set('lang', lang, { maxAge: 31536000 })
    return { lang }
  },
}
