export const groupIds = ['starred', 'channels', 'dms']

export const startChannels = () => [
  { id: 'welcome', name: 'welcome', group: 'starred', unread: false, badge: '' },
  { id: 'install', name: 'install', group: 'starred', unread: true, badge: '1' },
  { id: 'features', name: 'features', group: 'channels', unread: true, badge: '' },
  { id: 'hotkeys', name: 'hotkeys', group: 'channels', unread: true, badge: '' },
  { id: 'why-so-fast', name: 'why-so-fast', group: 'channels', unread: true, badge: '' },
  { id: 'disk-usage', name: 'disk-usage', group: 'channels', unread: true, badge: '' },
  { id: 'omarchy', name: 'omarchy', group: 'channels', unread: true, badge: '' },
  { id: 'dm', name: 'slick', group: 'dms', unread: true, badge: '1' },
  { id: 'advanced', name: 'advanced-setup', group: 'dms', unread: true, badge: '' },
]

export const isDm = channel => channel.group === 'dms'

export const channelLabel = channel => isDm(channel) ? channel.name : `#${channel.name}`

export function fuzzyMatch(name, wanted) {
  const query = wanted.trim().toLowerCase()
  let found = 0
  for (const letter of name.toLowerCase()) if (letter === query[found]) found++
  return found === query.length
}
