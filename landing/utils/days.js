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
  const otherYear = year !== today.getFullYear()
  if (portuguese) {
    const label = date.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
    return otherYear ? `${label} de ${year}` : label
  }
  const weekday = date.toLocaleDateString('en-US', { weekday: 'long' })
  const monthName = date.toLocaleDateString('en-US', { month: 'long' })
  const label = `${weekday}, ${monthName} ${day}${ordinal(day)}`
  return otherYear ? `${label}, ${year}` : label
}
