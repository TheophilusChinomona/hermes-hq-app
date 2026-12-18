// What a bot is about, from its name or description: the subject list that steers a bot's default head and the
// editor's ideas (head.ts), and Describe it's subjects (describe.ts, which loads with the editor).
import type { Head } from './head'

export type Parts = Partial<Omit<Head, 'v' | 'seed'>>
export type Entry = readonly [RegExp, Parts, string]

/** What a bot is about, from its name or description: the emoji for it, and the parts that suit it. */
export const TOPICS: Entry[] = [
  [/\b(deploy\w*|ship\w*|release\w*|launch\w*|ci|cd|build\w*|pipeline)\b/, { glyph: '🚀', color: 'coral', face: 'scanner', pattern: 'ring' }, 'shipping'],
  [/\b(mail|inbox|email\w*|letter\w*|repl(y|ies))\b/, { glyph: '✉️', color: 'sky', face: 'content', pattern: 'wave' }, 'mail'],
  [/\b(research\w*|paper\w*|stud(y|ies)|scholar\w*|read\w*|librar\w*|book\w*)\b/, { glyph: '📚', color: 'lilac', visor: 'goggles', face: 'pill', hair: 'long' }, 'reading'],
  [/\b(code\w*|coding|dev\w*|engineer\w*|program\w*|bug\w*|debug\w*|review\w*|repo\w*)\b/, { glyph: '💻', color: 'teal', visor: 'screen', face: 'bars', pattern: 'grid' }, 'code'],
  [/\b(writ\w*|draft\w*|blog\w*|editor\w*|copy|muse|idea\w*|stor(y|ies)|poet\w*)\b/, { glyph: '✍️', color: 'pink', face: 'sparkle', pattern: 'bloom' }, 'writing'],
  [/\b(ops|server\w*|infra\w*|sysadmin|devops|home\s?lab|network\w*|monitor\w*|uptime)\b/, { glyph: '🛠️', color: 'butter', ears: 'bolts', face: 'bars', pattern: 'grid' }, 'ops'],
  [/\b(garden\w*|plant\w*|water\w*|farm\w*|green\w*|grow\w*)\b/, { glyph: '🌵', color: 'lime', face: 'happy', pattern: 'bloom' }, 'plants'],
  [/\b(money|financ\w*|budget\w*|ledger|account\w*|invoice\w*|tax\w*|bank\w*|trad\w*)\b/, { glyph: '💰', color: 'butter', visor: 'goggles', face: 'side' }, 'money'],
  [/\b(music|song\w*|playlist\w*|audio|podcast\w*|dj)\b/, { glyph: '🎧', color: 'lilac', ears: 'headset', face: 'content', pattern: 'wave' }, 'music'],
  [/\b(calendar|schedul\w*|meeting\w*|plan\w*|agenda|remind\w*|todo\w*|task\w*)\b/, { glyph: '📅', color: 'peach', face: 'pill', pattern: 'ring' }, 'planning'],
  [/\b(news|headline\w*|press|brief\w*|digest)\b/, { glyph: '📰', color: 'paper', visor: 'goggles', face: 'side' }, 'news'],
  [/\b(travel\w*|trip\w*|flight\w*|map\w*|route\w*|navigat\w*)\b/, { glyph: '🧭', color: 'sky', face: 'surprised', pattern: 'spark' }, 'travel'],
  [/\b(health|fitness|workout\w*|running|gym|diet)\b/, { glyph: '💪', color: 'mint', face: 'happy' }, 'health'],
  [/\b(cook\w*|food|recipe\w*|kitchen|meal\w*|chef)\b/, { glyph: '🍳', color: 'peach', face: 'happy', mouth: 'smile' }, 'food'],
  [/\b(night\w*|dream\w*|moon|late)\b/, { glyph: '🌙', color: 'lilac', face: 'sleepy', tile: 'dark' }, 'night'],
  [/\b(secur\w*|guard\w*|watch\w*|audit\w*|sentinel|firewall)\b/, { glyph: '🛡️', color: 'ink', face: 'angry', shape: 'shield', visor: 'band' }, 'security'],
  [/\b(data|analy\w*|report\w*|metric\w*|chart\w*|stat\w*|sql)\b/, { glyph: '📊', color: 'teal', visor: 'screen', face: 'dots', pattern: 'grid' }, 'data'],
  [/\b(support|help\w*|chat\w*|customer\w*|concierge|assist\w*)\b/, { glyph: '💬', color: 'mint', ears: 'headset', face: 'happy', mouth: 'smile', pattern: 'face' }, 'support'],
  [/\b(shop\w*|order\w*|store|cart|deliver\w*|grocer\w*)\b/, { glyph: '🛒', color: 'coral', face: 'pill' }, 'shopping'],
  [/\b(photo\w*|image\w*|design\w*|art|draw\w*|paint\w*|creativ\w*)\b/, { glyph: '🎨', color: 'pink', face: 'sparkle', pattern: 'bloom', hair: 'buns' }, 'art'],
  [/\b(scien\w*|lab|experiment\w*|chem\w*|physic\w*|math\w*)\b/, { glyph: '🧪', color: 'lime', visor: 'goggles', face: 'surprised' }, 'science'],
  [/\b(space|astro\w*|orbit\w*|star\w*|planet\w*|satellite)\b/, { glyph: '🪐', color: 'lilac', antenna: 'ring', face: 'sparkle', pattern: 'spark', tile: 'dark' }, 'space'],
  [/\b(scout\w*|search\w*|find\w*|explor\w*|hunt\w*|crawl\w*)\b/, { glyph: '🔭', color: 'teal', visor: 'goggles', antenna: 'twin', face: 'side' }, 'scouting'],
  [/\b(game\w*|play\w*|arcade|retro)\b/, { glyph: '🕹️', color: 'pink', face: 'happy', visor: 'screen' }, 'games'],
  [/\b(home|house|family|kid\w*|chore\w*)\b/, { glyph: '🏡', color: 'peach', face: 'happy' }, 'home'],
  [/\b(weather|rain\w*|storm\w*|forecast\w*)\b/, { glyph: '⛅️', color: 'sky', antenna: 'bolt', face: 'content' }, 'weather'],
  [/\b(learn\w*|teach\w*|tutor\w*|school|class\w*|language\w*)\b/, { glyph: '🎓', color: 'butter', visor: 'goggles', face: 'pill', hair: 'pony' }, 'learning'],
]

export const plain = (text: string) => text.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}\s.-]+/gu, ' ')

/** The parts that suit what a bot is about, or null when its name and description say nothing we know. */
export function topicFor(about: string): Parts | null {
  const text = plain(about)
  for (const [pattern, parts] of TOPICS) if (pattern.test(text)) return parts
  return null
}
