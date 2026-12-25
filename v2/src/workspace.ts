import {
  Brain,
  Star,
  CalendarClock,
  Columns3,
  Folder,
  FolderKanban,
  History,
  Inbox,
  LayoutDashboard,
  ListChecks,
  Network,
  Sparkles,
  SquareTerminal,
} from 'lucide-react'

// Keep these IDs stable. They are stored locally and shared by the rail and search.
const workDestinations = {
  board: { label: 'Kanban', icon: Columns3, detail: 'Boards, tasks, assignments and comments' },
  jobs: { label: 'Jobs', icon: CalendarClock, detail: 'Scheduled routines and cron jobs' },
  files: { label: 'Files', icon: Folder, detail: 'Chat attachments, local folders and Git changes' },
  tasks: { label: 'Tasks', icon: ListChecks, detail: 'Shared to-do lists, due dates and Bot assignments' },
  tiles: { label: 'Tiles', icon: LayoutDashboard, detail: 'Dashboard pages, widgets and pinned files' },
  projects: { label: 'Projects', icon: FolderKanban, detail: 'Workspaces, folders and project chats' },
  activity: { label: 'Subagents', icon: Network, detail: 'Activity, processes and delegated work' },
  inbox: { label: 'Inbox', icon: Inbox, detail: 'Scheduled results and unread deliveries' },
  memory: { label: 'Memory', icon: Brain, detail: 'Bot notes, user profile and learning history' },
  skills: { label: 'Skills', icon: Sparkles, detail: 'Browse and enable installed skills' },
  terminal:{label:'Terminal',icon:SquareTerminal,detail:'Shell sessions on the gateway computer'},
  'quick-actions':{label:'Favorites',icon:Star,detail:'Quick actions, live cards, shortcuts and routines'},
} as const
// Sessions keeps its existing nativePins ID in preferences and backups.
export const destinations = {
  ...workDestinations,
  sessions: { label: 'Sessions', icon: History, detail: 'Chats across all Bots' },
} as const
export type Destination = keyof typeof workDestinations
// OpenClaw's own work pages share one page here. `section` says which one, with its chat when it has one.
export type Workspace = { page: Exclude<keyof typeof destinations, 'skills'> | 'openclaw'; section?: string; profile: string; task?: string; newTask?: boolean; taskView?: import('./shared/taskViews').TaskDestination }
/** A page every gateway window can name, so it can sit in the shared tabs and history. */
export type SharedPage = Exclude<Workspace['page'], 'openclaw'>
export const workPages = Object.keys(workDestinations) as Destination[]
export const defaultPins: Destination[] = ['board', 'jobs', 'files']
export function readPins(value: unknown): Destination[] {
  if (!Array.isArray(value)) return defaultPins
  return [...new Set(value.filter((key): key is Destination => workPages.includes(key)))]
}
