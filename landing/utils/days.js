const weekdays = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  'pt-BR': ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'],
}

const months = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  'pt-BR': ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'],
}

export function dayKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function ordinal(day) {
  if (day % 100 >= 11 && day % 100 <= 13) return 'th'
  return ['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'
}

export function dayLabel(key, lang) {
  const portuguese = lang === 'pt-BR'
  const [year, month, day] = key.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (key === dayKey(today)) return portuguese ? 'Hoje' : 'Today'
  if (key === dayKey(yesterday)) return portuguese ? 'Ontem' : 'Yesterday'
  const weekday = weekdays[lang][date.getDay()]
  const monthName = months[lang][month - 1]
  const otherYear = year !== today.getFullYear()
  if (portuguese) return `${weekday}, ${day} de ${monthName}${otherYear ? ` de ${year}` : ''}`
  return `${weekday}, ${monthName} ${day}${ordinal(day)}${otherYear ? `, ${year}` : ''}`
}
