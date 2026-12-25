import {
  Zap, SquarePen, Mic, AudioLines, Send, ListChecks, Grid2X2, Search, ChartLine, Target, Bell, Users,
  UserCircle, MessagesSquare, CalendarClock, Columns3, Gauge, ChartColumn, ShieldCheck, Activity,
  MessageSquareText, Monitor, Clock, Quote, Command, Sparkles, LayoutDashboard, Folder, Menu,
  Briefcase, Calendar, Globe, Heart, House, MessageCircle, Star, WandSparkles, Sun, CodeXml,
  Flag, ShoppingCart, BookOpen, Plane, Car, Music, Camera, Mail, MapPin, Lightbulb, Pencil, List,
  CirclePlus, Diff, SquareTerminal, Sunrise,
  type LucideIcon,
} from 'lucide-react'

const pages: [string, string, LucideIcon][] = [
  ['star.fill','Favorites',Star], ['house.fill','Home',House], ['briefcase.fill','Work',Briefcase],
  ['sun.max.fill','Daily',Sun], ['bolt.fill','Ops',Zap], ['chart.bar.fill','Metrics',ChartColumn],
  ['bubble.left.and.bubble.right.fill','Chats',MessagesSquare], ['checklist','Tasks',ListChecks],
  ['chevron.left.forwardslash.chevron.right','Code',CodeXml], ['heart.fill','Personal',Heart],
  ['sparkles','AI',Sparkles], ['globe','Web',Globe],
]
const symbols: typeof pages = [
  ...pages, ['square.and.pencil','New chat',SquarePen], ['mic.fill','Microphone',Mic], ['waveform','Audio',AudioLines],
  ['paperplane.fill','Send',Send], ['square.grid.2x2.fill','Grid',Grid2X2], ['magnifyingglass','Search',Search],
  ['chart.xyaxis.line','Trend',ChartLine], ['target','Goal',Target], ['bell.badge.fill','Bell',Bell],
  ['person.crop.circle.fill','Person',UserCircle], ['person.2.fill','People',Users], ['calendar.badge.clock','Schedule',CalendarClock],
  ['rectangle.split.3x1.fill','Kanban',Columns3], ['gauge.with.dots.needle.67percent','Gauge',Gauge],
  ['checkmark.shield.fill','Shield',ShieldCheck], ['bolt.horizontal.circle.fill','Activity',Activity],
  ['text.bubble.fill','Message',MessageSquareText], ['display','Display',Monitor], ['clock.badge.checkmark','Clock',Clock],
  ['text.quote','Quote',Quote], ['command','Command',Command], ['rectangle.3.group.fill','Dashboard',LayoutDashboard],
  ['folder.fill','Folder',Folder], ['line.3.horizontal','Menu',Menu], ['bubble.left.fill','Chat',MessageCircle],
  ['calendar','Calendar',Calendar], ['wand.and.stars','Wand',WandSparkles], ['flag.fill','Flag',Flag],
  ['cart.fill','Shopping',ShoppingCart], ['book.fill','Book',BookOpen], ['airplane','Travel',Plane],
  ['car.fill','Car',Car], ['music.note','Music',Music], ['camera.fill','Photo',Camera], ['envelope.fill','Mail',Mail],
  ['mappin','Location',MapPin], ['lightbulb.fill','Ideas',Lightbulb], ['pencil','Pencil',Pencil], ['list.bullet','List',List],
  ['plus.circle.fill','Add',CirclePlus], ['apple.terminal.fill','Terminal',SquareTerminal], ['plus.forwardslash.minus','Changes',Diff],
  ['sun.horizon','Sunrise',Sunrise],
]
export const pageSymbols = pages.map(([key, title]): [string, string] => [key, title])
export const workSymbols = symbols.map(([key, title]): [string, string] =>
  [key, ({ 'star.fill': 'Star', 'bolt.fill': 'Bolt', 'heart.fill': 'Heart', 'sun.max.fill': 'Sun' } as Record<string, string>)[key] || title])
export const workIcons = new Map(symbols.map(([key, , icon]) => [key, icon]))
workIcons.set('gauge.with.dots.needle.33percent', Gauge)
