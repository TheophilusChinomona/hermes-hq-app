import {
  Banknote, Bell, BookOpen, Bookmark, Briefcase, Camera, ChartColumn, Cloud, CodeXml, FileText,
  Flag, Flame, Gamepad2, Globe, Hammer, Heart, House, Laptop, Leaf, Lightbulb, Lock, Music,
  Paintbrush, Pin, Send, Server, ShieldCheck, ShoppingCart, Smartphone, Sparkles, SquareTerminal,
  Star, Tag, Wrench, Zap, type LucideIcon,
} from 'lucide-react'
import {
  FaBell, FaBolt, FaBookmark, FaBookOpen, FaBriefcase, FaCamera, FaChartBar, FaCloud, FaFileAlt,
  FaFire, FaFlag, FaGamepad, FaHammer, FaHeart, FaHome, FaLeaf, FaLightbulb, FaLock, FaMoneyBill,
  FaPaintBrush, FaPaperPlane, FaShieldAlt, FaShoppingCart, FaStar, FaTag, FaTerminal, FaThumbtack, FaTools,
} from 'react-icons/fa'
import type { IconType } from 'react-icons'
import { projectIcons, type ProjectGlyph as Glyph } from '../icons/projects'

// Resolve only known names from sync. The enclosing shape is shared by all
// desktop surfaces, including the small project mark in Move to Project.
const glyphs: Record<Glyph, [LucideIcon, IconType?]> = {
  star: [Star, FaStar], heart: [Heart, FaHeart], bolt: [Zap, FaBolt],
  bookmark: [Bookmark, FaBookmark], flag: [Flag, FaFlag], lock: [Lock, FaLock],
  bell: [Bell, FaBell], tag: [Tag, FaTag], pin: [Pin, FaThumbtack],
  briefcase: [Briefcase, FaBriefcase], house: [House, FaHome], book: [BookOpen, FaBookOpen],
  hammer: [Hammer, FaHammer], leaf: [Leaf, FaLeaf], camera: [Camera, FaCamera],
  gamecontroller: [Gamepad2, FaGamepad], flame: [Flame, FaFire], lightbulb: [Lightbulb, FaLightbulb],
  cloud: [Cloud, FaCloud], paperplane: [Send, FaPaperPlane], cart: [ShoppingCart, FaShoppingCart],
  'wrench.and.screwdriver': [Wrench, FaTools], terminal: [SquareTerminal, FaTerminal],
  paintbrush: [Paintbrush, FaPaintBrush], 'doc.text': [FileText, FaFileAlt],
  'chart.bar': [ChartColumn, FaChartBar], banknote: [Banknote, FaMoneyBill],
  'lock.shield': [ShieldCheck, FaShieldAlt], 'chevron.left.forwardslash.chevron.right': [CodeXml],
  iphone: [Smartphone], laptopcomputer: [Laptop], globe: [Globe], 'server.rack': [Server],
  sparkles: [Sparkles], 'music.note': [Music],
}

export function ProjectGlyph({ name }: { name: string }) {
  const item = projectIcons.get(name)
  if (!item) return null
  const [outline, solid] = item.glyph ? glyphs[item.glyph] : []
  const Icon = item.style === 'Outline' ? outline : solid
  return (
    <span className="project-glyph" data-style={item.style} aria-hidden="true">
      {Icon ? <Icon size="1em" /> : item.label}
    </span>
  )
}
