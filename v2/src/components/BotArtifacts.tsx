import { useMemo } from 'react'
import { File, FileText, Folder, FolderOpen, Globe, Image, Link } from 'lucide-react'
import { openWork } from '../rail'
import { useGone, markGone } from '../artifactGone'
import { artifactID, collectArtifacts, groupArtifacts, type ArtifactRecord } from '../shared/artifacts'
import { botArtifacts, isLink, isPage, type Artifact } from '../shared/botArtifacts'
import { keyFor } from '../shared/identity'
import { uiText } from '../shared/localization'
import { isPicture } from '../shared/pictures'
import { tileName } from '../shared/tiles'
import type { Attachment, Bot } from '../shared/types'
import { get, showFile, toast, useHQ } from '../store'
import { useArtifactMenu, type ArtifactTarget } from './artifactMenu'
import { pinTarget, usePins } from './ArtifactPins'
import { ArtifactThumb } from './ArtifactThumb'
import { Feedback, keyboardContext, Row, Section, useResource } from './ui'
import './workspace-files.css'

const none: ArtifactRecord[] = []
const icon = (file: Attachment) =>
  isLink(file)
    ? Link
    : isPage(file)
      ? Globe
      : isPicture(file)
        ? Image
        : file.mime === 'inode/directory'
          ? Folder
          : file.mime === 'application/octet-stream'
            ? File
            : FileText
const kind = (file: Attachment) =>
  uiText(isLink(file) ? 'Link' : isPage(file) ? 'Page' : isPicture(file) ? 'Image' : 'File')

/** Files the Bot delivered in chats that are open now. The saved list may not have them yet. */
function openChats(profile: string, listed: ArtifactRecord[]) {
  const known = new Set(listed.map((item) => item.file.path))
  return Object.entries(get().threads).flatMap(([key, thread]) => {
    const sid = thread.sid || thread.storedId
    if (thread.profile !== profile || thread.archived || !sid) return []
    const title = key === keyFor(profile) ? 'Main chat' : thread.title || 'Untitled chat'
    const rows = thread.rows.flatMap((row) =>
      row.role === 'assistant' && row.files?.length ? [{ ...row, text: '' }] : [],
    )
    return collectArtifacts({ profile, sid, title, time: 0 }, rows).filter(
      (item) => !known.has(item.file.path),
    )
  })
}

function target(item: Artifact, listed: boolean): ArtifactTarget {
  const { profile, sid, identity, sources } = item
  const file =
    isLink(item.file) || !listed
      ? item.file
      : { ...item.file, indexed: { profile, sid, path: item.file.path! } }
  return {
    file,
    profile,
    sid,
    identity,
    sources,
    title: item.title,
    open: () =>
      isLink(file)
        ? void window.hq.call('external', { url: file.path! }).catch(toast)
        : showFile(file, { profile, sid, identity, sources }),
    resolve: async () => file,
  }
}

/** What a Bot has made, in Bot Info. Drawn from the list this Mac already keeps, and the chats that are open. It never reads a chat. */
export function BotArtifacts({ bot }: { bot: Bot }) {
  const index = useResource(
    () => window.hq.call('artifactList', { profile: bot.id, cacheOnly: true }),
    [bot.id],
  )
  const board = usePins(bot.id).value
  const { hiddenArtifacts, language, timezone } = useHQ((s) => s.prefs)
  const gone = useGone((s) => s.gone)
  const menu = useArtifactMenu(board)
  const pins = useMemo(
    () =>
      (board?.pins ?? []).filter(
        (pin) => pin.profile === bot.id && !hiddenArtifacts.includes(artifactID(bot.id, pin.value)),
      ),
    [board, bot.id, hiddenArtifacts],
  )
  const saved = index.value?.items ?? none
  const listed = useMemo(() => new Set(saved.map((item) => item.file.path)), [saved])
  const { count, visual, others } = useMemo(
    () =>
      botArtifacts(
        groupArtifacts([...saved, ...openChats(bot.id, saved)]),
        new Set(pins.map((pin) => artifactID(pin.profile, pin.value))),
        new Set([...hiddenArtifacts, ...gone]),
      ),
    [saved, bot.id, pins, hiddenArtifacts, gone],
  )
  const date = useMemo(
    () =>
      new Intl.DateTimeFormat(language || undefined, {
        timeZone: timezone || undefined,
        dateStyle: 'medium',
      }),
    [language, timezone],
  )
  const all = () => openWork('files', bot.id)
  const cell = (item: ArtifactTarget, name: string, time: number) => (
    <button
      key={item.identity}
      aria-label={kind(item.file) + ', ' + name}
      title={name}
      onClick={item.open}
      onKeyDown={keyboardContext}
      onContextMenu={(event) => menu.show(event, item)}
    >
      <ArtifactThumb
        file={item.file}
        profile={item.profile}
        sid={item.sid}
        time={time}
        icon={icon(item.file)}
        size={28}
        revision={0}
        gone={() => markGone(item.identity)}
      />
      <span className="ellipsis">{name}</span>
    </button>
  )
  if (index.loading || index.error) return <Feedback {...index} />
  if (!count && !pins.length)
    return (
      <Section title={uiText('Artifacts')}>
        <Row
          icon={FolderOpen}
          action={all}
          detail={uiText('Pages, pictures, files and links from %@’s chats').replace('%@', () => bot.name)}
        >
          {uiText('Artifacts')}
        </Row>
      </Section>
    )
  return (
    <div className="workspace-files bot-artifacts">
      {!!pins.length && (
        <Section title={uiText('On Tiles')} className="plain-shelf">
          <div className="media-shelf">
            {pins.map((pin) => cell(pinTarget(pin), tileName(pin), pin.pinnedAt))}
          </div>
        </Section>
      )}
      {!!visual.length && (
        <Section title={uiText('Pages & Pictures')} className="plain-shelf">
          <div className="media-shelf">
            {visual.map((item) => cell(target(item, listed.has(item.file.path)), item.file.name, item.time))}
          </div>
        </Section>
      )}
      {!!others.length && (
        <Section title={uiText('Files & Links')}>
          {others.map((item) => {
            const found = target(item, listed.has(item.file.path))
            return (
              <Row
                key={item.identity}
                icon={icon(item.file)}
                action={found.open}
                onContextMenu={(event) => menu.show(event, found)}
                detail={
                  <span className="ellipsis">
                    {[item.title, item.time > 0 && date.format(item.time)].filter(Boolean).join(' · ')}
                  </span>
                }
              >
                <span className="ellipsis" title={item.file.name}>
                  {item.file.name}
                </span>
              </Row>
            )
          })}
        </Section>
      )}
      <Section>
        <Row icon={FolderOpen} action={all} right={<small>{count}</small>}>
          {uiText('All Artifacts')}
        </Row>
      </Section>
      {menu.node}
    </div>
  )
}
