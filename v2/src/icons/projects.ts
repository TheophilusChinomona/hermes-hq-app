// Symbols travel in projectLooks as SF Symbol names. Only offer combinations
// that exist on Apple devices. Browsing a style never changes the saved look.
const tiles = {
  star: 'Star', heart: 'Heart', bolt: 'Lightning', bookmark: 'Bookmark', flag: 'Flag',
  lock: 'Lock', bell: 'Bell', tag: 'Tag', pin: 'Pin',
}
const circles = {
  ...tiles,
  briefcase: 'Work', house: 'Home', book: 'Book', hammer: 'Tools', leaf: 'Nature',
  camera: 'Camera', gamecontroller: 'Gaming', flame: 'Flame', lightbulb: 'Idea',
  cloud: 'Cloud', paperplane: 'Send', cart: 'Shopping',
}
const plain = {
  ...circles,
  'wrench.and.screwdriver': 'Build', terminal: 'Terminal', paintbrush: 'Design',
  'doc.text': 'Document', 'chart.bar': 'Analytics', banknote: 'Finance', 'lock.shield': 'Security',
}
const outline = {
  ...plain,
  'chevron.left.forwardslash.chevron.right': 'Code', iphone: 'Phone', laptopcomputer: 'Computer',
  globe: 'Web', 'server.rack': 'Server', sparkles: 'Sparkles', 'music.note': 'Music',
}

export type ProjectGlyph = keyof typeof outline
export const projectEmojis = [
  '🚀', '🛠️', '📱', '🌐', '🎨', '✨',
  '⚡', '📝', '📚', '📊', '💰', '🛒',
  '🏠', '🌿', '🎵', '🎮', '📷', '🔒',
  '🧪', '🤖', '📦', '🎯', '🔥', '❤️',
  '📁', '💡', '🌱', '💻', '⭐', '🧭',
]

function symbols(set: Partial<Record<ProjectGlyph, string>>, suffix: string) {
  return (Object.keys(set) as ProjectGlyph[]).map((glyph) => ({
    name: glyph + suffix, label: set[glyph]!, glyph,
  }))
}

export const projectStyles = {
  Outline: symbols(outline, ''),
  Solid: symbols(plain, '.fill'),
  Ring: symbols(circles, '.circle'),
  Disc: symbols(circles, '.circle.fill'),
  Tile: symbols(tiles, '.square.fill'),
  Letters: Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (label) => ({
    name: label.toLowerCase() + '.square', label, glyph: null,
  })),
  Emoji: projectEmojis.map((label) => ({ name: label, label, glyph: null })),
}
export type ProjectStyle = keyof typeof projectStyles
export const styleNames = Object.keys(projectStyles) as ProjectStyle[]
export const projectIcons = new Map(styleNames.flatMap((style) =>
  projectStyles[style].map((item) => [item.name, { ...item, style }] as const),
))
