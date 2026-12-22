import { allowance, planLeft, spentLine, usageBarsKey, usageDirection } from '../shared/allowance'
import { Background } from './Background'
import { forgetPicture } from '../wallpaper'
import { clearBackgrounds } from '../shared/wallpaper'
import { useUsage, useUsageProfile } from './useUsage'
import {kanbanKey,kanbanMode,railAvailable} from '../shared/rail'
import { hqLinks, textSizes } from '../shared/desktop'
import { GatewayDirectory } from './Gateways'
import { sortedToolsets,toolSortKey } from '../shared/gatewayTools'
import { canOpenWork, canUseMicrophone, isRemote, isOpenClaw } from '../shared/availability'
import { autoReadKey, gatewayVoiceEnabled, memoSpeed, memoSpeedKey, micKey, replyKey } from '../shared/voicePreferences'
import {Vault} from './agent/Vault'
import {Billing} from './Billing'
import {ProviderDetails} from './UsageMeter'
import {ToolOptions} from './agent/ServiceSettings'
import {EngineSetting} from './LiveVoice'
import { MacAccessSettings } from './MacAccess'
import { MacPushSettings } from './MacPushSettings'
import {PhoneSettings} from './PhoneSettings'
import {WordSettings} from './WordSettings'
import {AudioCheck} from './AudioCheck'
import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  Boxes,
  ChevronRight,
  Copy,
  Cpu,
  Grid2X2Plus,
  HardDrive,
  Keyboard,
  Monitor,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react'
import {cueVolume,playCompletionSound,completionChoices,completionSound,changeCue} from '../completionSound'
import {CheckIns} from './CheckIns'
import { DictationShortcut } from './DictationShortcut'
import {SyncSettings} from './SyncSettings'
import {TileModelSettings} from './TileModels'
import {categories,type Category} from '../shared/notifications'
import { MessageStyle, ThemePicker } from './MacTheme'
import { GatewayThemeRows } from './GatewayTheme'
import { resetTheme } from '../shared/macTheme'
import { PageActionSettings } from './PageActionField'
import { MacAppearance } from './MacAppearance'
import { usePluginNotices } from '../pluginUpdates'
import { openAgent, modal, pref, toast, useHQ,toggle, type Preferences, type SettingsTab } from '../store'
import { defaultAttachmentMB } from '../shared/attachmentLimit'
import { swatches } from '../shared/types'
import { Button, Dialog, Feedback, Row, Section, Select, Spinner, Toggle, copy, useMedia, useResource } from './ui'
import {ChatPlacement} from './BotChats'
import { UserFace } from './Face'
import { NewChatKeys } from './ChatKeys'
import { Backup } from './Backup'
import { GatewayBackup } from './GatewayBackup'
import { HQImport } from './HQImport'
import { WhatsNew } from './WhatsNew'
import {sendMode} from '../store'
import { VoiceSelector } from './Inspector'
import { addWordFix } from '../shared/talk'
import type { FeatureProps } from './agent/AgentHub'
import { changeCapability } from './Apps'

function Switch({
  title,
  field,
  detail,
  disabled,
}: {
  title: string
  field:
    | 'restoreBrowserTabs'
    | 'rememberBrowserLogins'
    | 'linkPreviews'
    | 'richCards'
    | 'readableThoughts'
    | 'showSteps'
    | 'offlineChats'
    | 'keepSteps'
    | 'spellcheck'
    | 'commandSend'
    | 'notifications'
    | 'showBody'
    | 'railUsage'
    | 'replyPeek'
    | 'outsideAlerts'
    | 'compact'
  detail?: string
  disabled?: boolean
}) {
  const on = useHQ((s) => s.prefs[field])
  return (
    <Row
      detail={detail}
      right={
        <Toggle label={title} disabled={disabled} on={on} change={(value) => pref({ [field]: value })} />
      }
    >
      {title}
    </Row>
  )
}
type PageProps = FeatureProps & { tab: SettingsTab; focus?:string }

const attachmentOptions = Array.from({ length: defaultAttachmentMB }, (_, index): [string, string] =>
  [String(index + 1), (index + 1) + ' MB'],
)
const launchOptions: [NonNullable<Preferences['launchPage']>, string][] = [
  ['chat', 'Chat'],
  ['sessions', 'Sessions'],
  ['tasks', 'Tasks'],
  ['inbox', 'Inbox'],
  ['jobs', 'Jobs'],
]
const hermesOnlyAlerts = new Set<Category>(['groups', 'computer', 'tasks', 'inbox'])

function General({ leave, bot, go }: PageProps) {
  const notices = usePluginNotices()
  const p = useHQ((s) => s.prefs),
    host = useHQ((s) => s.host)
  const restart = host && host.hardware !== host.startupHardware
  const [busy, wait] = useState(false)
  const hardware = async (enabled: boolean) => {
    try {
      wait(true)
      await window.hq.call('hardware', { enabled })
    } catch (e) {
      toast(e)
    } finally {
      wait(false)
    }
  }
  const zones = Intl.supportedValuesOf('timeZone')
  const allowedLaunch = launchOptions.filter(([id]) => id === 'chat' || canOpenWork(host, id))
  const launchValue = allowedLaunch.some(([id]) => id === p.launchPage) ? p.launchPage! : 'chat'
  return (
    <>
      <GatewayDirectory />
      {notices.count > 0 && (
        <Section title="Plugin updates available">
          {notices.groups.map(({ bot: target, names }) => (
            <Row key={target.id} detail={names.join(', ')}
              action={() => target.id === bot.id ? go('extensions','updates') :
                leave(() => openAgent('extensions', 'updates', target.id))}>
              Review updates for {target.name}
            </Row>
          ))}
          {notices.badgeCount > 0 && (
            <Row action={notices.dismiss} detail="Hidden until you check for plugin updates manually.">
              Dismiss plugin update badge
            </Row>
          )}
        </Section>
      )}
      <Section title="Local profile">
        <Row settingFocus="My profile" action={() => leave(() => modal('profile'))} right={<ChevronRight size={16} />}>
          <span className="profile-row">
            <UserFace src={p.avatar} size={36} />
            <span>
              {p.displayName || host?.name || 'My profile'}
              <small>Edit your name and photo on this Mac.</small>
            </span>
          </span>
        </Row>
      </Section>
      <Section title="Startup">
        <Row
          detail="An unfinished new chat opens first."
          right={
            <Select
              label="Open at launch"
              value={launchValue}
              options={allowedLaunch}
              change={(value) => pref({ launchPage: value as typeof p.launchPage })}
            />
          }
        >
          Open at launch
        </Row>
        <Row
          right={
            <Toggle
              label="Show intro at launch"
              on={!p.skipIntroSplash}
              change={(show) => pref({ skipIntroSplash: !show })}
            />
          }
        >
          Show intro at launch
        </Row>
        {!isOpenClaw(host) && (
          <Row
            detail="List available updates for this gateway without installing them."
            right={
              <Toggle
                label="Check plugins at launch"
                on={p.checkPlugins !== false}
                change={(checkPlugins) => pref({ checkPlugins })}
              />
            }
          >
            Check plugins at launch
          </Row>
        )}
      </Section>
      <Section title="Language and region">
        <Row
          right={
            <Select
              label="Date language"
              value={p.language}
              change={(language) => pref({ language })}
              options={[
                ['', 'Follow system'],
                ['en-US', 'English (US)'],
                ['en-GB', 'English (UK)'],
                ['de', 'Deutsch'],
                ['es', 'Español'],
                ['fr', 'Français'],
                ['it', 'Italiano'],
                ['pt-BR', 'Português'],
                ['ja', '日本語'],
                ['ko', '한국어'],
                ['zh', '中文'],
              ]}
            />
          }
        >
          Date language
        </Row>
        <Row
          detail={isOpenClaw(host) ? "Dates and times on this Mac." : "Dates and times on this Mac. Hermes keeps its own job schedule."}
          right={
            <Select
              label="Time zone"
              value={p.timezone}
              change={(timezone) => pref({ timezone })}
              options={[['', 'System default'], ...zones]}
            />
          }
        >
          Time zone
        </Row>
      </Section>
      <Section title="Attachments">
        <Row
          detail="For every Bot on this Mac. The default is 100 MB. Clipboard, image and group limits can be lower."
          right={
            <Select
              label="Largest attachment"
              value={String(host?.attachmentLimitMB ?? defaultAttachmentMB)}
              options={attachmentOptions}
              change={(value) => void window.hq.call('attachmentLimit', { mb: Number(value) }).catch(toast)}
            />
          }
        >
          Largest attachment
        </Row>
      </Section>
      <Section title="Troubleshooting">
        <Row
          right={
            <Toggle
              disabled={busy || !host}
              on={host?.hardware ?? true}
              change={(value) => void hardware(value)}
              label="Hardware acceleration"
            />
          }
          detail={
            restart ? 'Restart HQ Bot to apply this change.' : 'Applies to every HQ Bot window after restart.'
          }
        >
          Hardware acceleration
        </Row>
        {restart && (
          <Row action={() => leave(() => void window.hq.call('relaunch', undefined))}>Restart HQ Bot</Row>
        )}
      </Section>
    </>
  )
}
function WordFixes() {
  const fixes = useHQ(s => s.prefs.wordFixes)
  const [heard, setHeard] = useState('')
  const [meant, setMeant] = useState('')
  const next = addWordFix(fixes, { heard, meant })
  return (
    <Section title="Dictation corrections">
      <form onSubmit={e => {
        e.preventDefault()
        if (next === fixes) return
        pref({ wordFixes: next })
        setHeard('')
        setMeant('')
        e.currentTarget.querySelector('input')?.focus()
      }}>
        <Row>
          <label className="field-label">
            Heard as
            <input aria-label="Heard as" data-setting-focus="Dictation corrections" className="field" placeholder="har miss" maxLength={100}
            value={heard} onChange={e => setHeard(e.target.value)}/>
          </label>
        </Row>
        <Row right={<button className="secondary" type="submit" disabled={next===fixes}>Save correction</button>}>
          <label className="field-label">
            Replace with
            <input aria-label="Replace with" className="field" placeholder="Hermes" maxLength={100}
              value={meant} onChange={e => setMeant(e.target.value)}/>
          </label>
        </Row>
      </form>
      {fixes.map((f,i) => (
        <Row key={f.heard+i} detail={'Replaces “'+f.heard+'”'}
          right={<button className="secondary" aria-label={'Remove correction for '+f.heard}
            onClick={()=>pref({wordFixes:fixes.filter((_,index)=>index!==i)})}>Remove</button>}>
          {f.meant}
        </Row>
      ))}
    </Section>
  )
}
function Voice({ bot, focus, go, preferences }: PageProps) {
  const phone = focus === 'Phone calls'
  const showPhone = (open: boolean) => preferences('Voice & microphone', open ? 'Phone calls' : undefined)
  const useMacKeys=useHQ(s=>s.host?.platform==='darwin')
  const p = useHQ((s) => s.prefs)
  const remote = useHQ((s) => isRemote(s.host))
  const [devices, load] = useState<MediaDeviceInfo[]>([])
  const readOnly = useHQ(s=>s.host?.readOnly)
  const claw = useHQ(s=>isOpenClaw(s.host))
  const enabled = useHQ(s=>canUseMicrophone(s.host,s.prefs))
  const [checking, check] = useState(false)
  const [report, reportStatus] = useState('')
  async function diagnostics() {
    check(true)
    reportStatus('')
    try {
      const status = await window.hq.call('speechStatus', {profile:bot.id})
      const engines = status.engines.filter(engine=>engine.available).map(engine=>engine.id)
      reportStatus(engines.length?'Available live voice engines · '+engines.join(', '):'No live voice engine reported. Standard dictation and playback are separate.')
    } catch {
      reportStatus('Couldn’t check live voice. Check your connection and the gateway’s voice settings.')
    } finally {
      check(false)
    }
  }
  const missing = !!p.microphone && !devices.some((d) => d.deviceId === p.microphone)
  useEffect(() => {
    if (!enabled) return
    const list = () =>
      void navigator.mediaDevices
        ?.enumerateDevices()
        .then((items) =>
          load(items.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default')),
        )
        .catch(() => {})
    list()
    navigator.mediaDevices?.addEventListener('devicechange', list)
    return () => navigator.mediaDevices?.removeEventListener('devicechange', list)
  }, [enabled])
  if(!bot.members&&!claw&&phone)return <PhoneSettings profile={bot.id} back={()=>showPhone(false)}/>
  return (
    <>
      {!claw && !readOnly && <Section title="Voice input">
        <Row detail={remote?'Enable recording on this gateway. Dictation and transcription send audio to its speech service.':'Send recordings to the gateway for transcription instead of using the local Hermes installation.'}
          right={<Toggle label="Gateway transcription" on={!!p.gatewayTranscription} change={gatewayTranscription=>pref({gatewayTranscription, gatewayFallback:false,...(!gatewayTranscription&&p.recognition==='gateway'?{recognition:'clip' as const,appearance:{...p.appearance,'hq.voice.liveWords':false}}:{})})}/>}>
          Gateway transcription
        </Row>
        <WordSettings mac={useMacKeys} remote={remote}/>
        {!bot.members&&<EngineSetting bot={bot}/>}
      </Section>}
      {!claw&&!bot.members&&<Section title="Calling">
        <Row label="Phone calls" action={()=>showPhone(true)} detail="samplehost account, number, assistant, recording and call history.">Phone calls</Row>
      </Section>}
      {enabled && (
        <Section title="Recording">
          <Row
            right={
              <Select
                label="Microphone"
                value={p.microphone}
                change={(microphone) => pref({ microphone })}
                options={[
                  ['', 'System default'],
                  ...(missing ? [[p.microphone, 'Saved microphone unavailable'] as [string, string]] : []),
                  ...devices.map((d, i): [string, string] => [
                    d.deviceId,
                    d.label || 'Microphone ' + (i + 1),
                  ]),
                ]}
              />
            }
          >
            Microphone
          </Row>
          <Row detail="Dictation puts words in your draft. A voice memo keeps the recording." right={
            <Select label="Microphone button" value={p.appearance[micKey]==='memo'?'memo':'dictate'}
              options={[[ 'dictate','Dictate'],['memo','Voice memo']]}
              change={mode=>pref({appearance:{...p.appearance,[micKey]:mode}})}/>}>Microphone button</Row>
          <DictationShortcut mac={useMacKeys} />
          <Row detail="A short tap records hands-free. A draft always waits for you to send it."
            right={<Toggle label="Send memo on release" on={p.memoOnRelease!==false} change={memoOnRelease=>pref({memoOnRelease})}/>}>
            Send memo on release
          </Row>
          <Row detail="You can change this for each memo before recording."
            right={<Toggle label="Include memo transcript" on={p.memoTranscription!==false} change={memoTranscription=>pref({memoTranscription})}/>}>
            Include memo transcript
          </Row>
        </Section>
      )}
      {enabled && <>
        <WordFixes/>
        <p className="settings-note">Corrections apply to new dictation, memo transcripts and voice chat. They sync when you turn on library sync.</p>
      </>}
      <Section title={'Speaking voice for ' + bot.name}>
        <Row detail="Read new replies in the active chat. Playback stops when you switch chats or leave the window." right={
          <Toggle label="Read replies aloud" on={p.appearance[autoReadKey]===true}
            change={on=>pref({appearance:{...p.appearance,[autoReadKey]:on}})}/>}>Read replies aloud</Row>
        <Row right={<Select label="Memo playback speed" value={String(memoSpeed(p.appearance[memoSpeedKey]))}
          options={[0.75,1,1.5,2].map(n=>[String(n),n+'×'])}
          change={value=>pref({appearance:{...p.appearance,[memoSpeedKey]:Number(value)}})}/>}>Memo playback speed</Row>
        {!claw && !readOnly && <Row detail="Send text to this Bot’s speech service for Read aloud and voice chat. Automatic readings use a local voice."
          right={<Toggle label="Gateway speech" on={gatewayVoiceEnabled(p)} change={gatewaySpeech=>pref({gatewaySpeech,appearance:{...p.appearance,[replyKey]:gatewaySpeech?'computer':'iphone'}})}/>}>
          Gateway speech
        </Row>}
        {gatewayVoiceEnabled(p)&&!claw&&!readOnly&&<Row detail="Request one sentence at a time. If gateway playback fails, continue from that sentence with a local voice."
          right={<Toggle label="Continue with Mac voice" on={!!p.recoverSpeech} change={recoverSpeech=>pref({recoverSpeech})}/>}>Continue with Mac voice</Row>}
        <VoiceSelector profile={bot.id} />
      </Section>
      <p className="settings-note">
        The voice and speed apply to {bot.name} on this Mac.{!claw && ' Gateway voices use the Bot’s configuration.'}
      </p>
      {!claw && <Section title="Diagnostics">
        {enabled&&<AudioCheck key={p.microphone} device={p.microphone}/>}
        <Row label="Check live voice" action={checking?undefined:()=>void diagnostics()} detail={report} right={checking?<Spinner/>:<RefreshCw size={16}/>}>
          Check live voice
        </Row>
      </Section>}
      {claw ? <Section title="OpenClaw">
        <Row action={()=>go('system','speech')}>OpenClaw voice and speech</Row>
      </Section> : null}
    </>
  )
}
export function SettingsContent(props: PageProps) {
  const { tab, leave } = props
  const p = useHQ((s) => s.prefs)
  const claw = useHQ(s=>isOpenClaw(s.host))
  const hasThemes=useHQ(s=>s.host?.clawCatalogs?.themes)
  const scheduled=useHQ(s=>s.host?.quitReminders)
  const push=useHQ(s=>s.host?.macPush)
  const systemContrast = useMedia('(prefers-contrast: more)')
  const boardAvailable=useHQ(s=>railAvailable('board',s.host))
  const highContrast=systemContrast||(p.appearance['hqn.theme.highContrast']??p.chatStyle?.contrast)===true
  const macAppearance=useHQ(s=>s.host?.platform==='darwin')
  switch (tab) {
    case 'General':
      return <General {...props} />
    case 'Appearance':
      return (
        <>
          <Section title="Theme and color">
            <Row
              right={
                <Select
                  label="Theme"
                  value={p.theme}
                  change={(theme) => pref({ theme: theme as Preferences['theme'] })}
                  options={[
                    ['system', 'Follow system'],
                    ['light', 'Light'],
                    ['dark', 'Dark'],
                  ]}
                />
              }
            >
              Theme
            </Row>
            <Row
              right={
                <span className="accent-select">
                  <i />
                  <Select
                    label="Accent color"
                    value={p.accent}
                    change={(accent) => pref({ accent })}
                    options={[
                      ['bot', 'Bot color'],
                      ['theme', 'Theme accent'],
                      ...Object.entries(swatches).map(([name, value]): [string, string] => [value, name]),
                    ]}
                  />
                </span>
              }
            >
              Accent color
            </Row>
            <ThemePicker claw={claw} />
            {claw && hasThemes && <GatewayThemeRows key={props.bot.id} profile={props.bot.id}/>}
            <Row detail={systemContrast?'Increase Contrast is on in system settings.':undefined}
              right={<Toggle label="Increase contrast" on={highContrast} disabled={systemContrast}
              change={contrast=>pref({appearance:{...p.appearance,'hqn.theme.highContrast':contrast},chatStyle:{...p.chatStyle,contrast:undefined}})}/>}>Increase contrast</Row>
          </Section>
          <Section title="Interface">
            {([
              ['scale','Interface text',textSizes],
              ['density','Interface spacing',[['standard','Standard'],['compact','Compact'],['relaxed','Relaxed']]],
              ['corners','Interface corners',[['standard','Standard'],['soft','Soft'],['square','Square']]]
            ] as const).map(([key,title,options])=><Row key={key} right={
              <Select label={title} value={p.interfaceStyle?.[key]??'standard'} options={options.map(([v,label])=>[v,label])}
               change={value=>pref({interfaceStyle:{...p.interfaceStyle,[key]:value}})}/>
            }>{title}</Row>)}
          </Section>
          <Section title="Sidebar">
            <Switch title="Compact sidebar" field="compact" />
            <Switch title="Usage on Bots & Sessions" field="railUsage" detail="Show provider limits in the sidebar. When off, find them in More." />
            <ChatPlacement/>
            {!claw&&<Row detail={boardAvailable?'Automatic follows your saved pins. Kanban stays available in More.':'Your choice is saved until Kanban is available here.'}
              right={<Select label="Kanban in sidebar" value={kanbanMode(p)}
                options={[[ 'auto','Automatic'],['on','Always show'],['off','Hide']]}
                change={value=>pref({appearance:{...p.appearance,[kanbanKey]:value}})}/>}>Kanban in sidebar</Row>}
          </Section>
          <Background place="app" />
          <Background place="chat" />
          <Section title="Chat layout">
            <Row detail="Keep Bot Chat and up to seven chats within reach." right={
              <Toggle label="Other chats at the top" on={p.appearance['hqn.sessionStrip']!==false}
                change={on=>pref({appearance:{...p.appearance,'hqn.sessionStrip':on}})}/>
            }>Other chats at the top</Row>
            {!claw && (
              <Row
                detail="Show Files in the chat header when there’s a working folder."
                right={
                  <Toggle
                    label="Files in chat"
                    on={p.appearance['hqn.fileBrowser'] === true}
                    change={(on) => pref({ appearance: { ...p.appearance, 'hqn.fileBrowser': on } })}
                  />
                }
              >
                Files in chat
              </Row>
            )}
            <Row
              right={
                <Toggle
                  label="New chat introduction"
                  on={!p.hideChatIntro}
                  change={(show) => pref({ hideChatIntro: !show })}
                />
              }
            >
              New chat introduction
            </Row>
            <Row
              right={
                <Toggle
                  label="New chat tips"
                  on={!p.hideChatTips}
                  change={(show) => pref({ hideChatTips: !show })}
                />
              }
            >
              New chat tips
            </Row>
          </Section>
          <Section title="Messages and bubbles">
            {([
              ['size','Message size',[['standard','Standard'],['large','Large'],['larger','Extra large']]],
              ['density','Message spacing',[['standard','Standard'],['compact','Compact'],['relaxed','Relaxed']]],
              ['bubble','Bubble style',[['rounded','Rounded'],['soft','Soft corners'],['square','Square'],['outline','Outlined']]]
            ] as const).map(([key,title,options])=><Row key={key} right={
              <Select label={title} value={p.chatStyle?.[key]??options[0][0]}
                options={options.map(([v,label])=>[v,label])}
                change={value=>pref({chatStyle:{...p.chatStyle,[key]:value}})}/>
            }>{title}</Row>)}
            <MessageStyle claw={claw} contrast={highContrast} profile={props.bot.id} name={props.bot.name}/>
          </Section>
          <Section title="Message bar and buttons">
            <Row right={
              <Select label="Composer shape" value={p.chatStyle?.composer ?? 'rounded'}
                options={[['rounded', 'Rounded'], ['soft', 'Soft corners'], ['square', 'Square']]}
                change={composer => pref({ chatStyle: { ...p.chatStyle, composer } })} />
            }>Composer shape</Row>
            {([['files','Attach files'],['model','Model selector'],['dictate','Dictation button'],['voice','Voice chat button']] as const).filter(([key])=>!claw||key==='files'||key==='model').map(([key,title])=>
              <Row key={key} right={<Toggle label={title} on={p.toolbar?.[key]??(key==='dictate'||key==='voice')} change={value=>pref({toolbar:{...p.toolbar,[key]:value}})}/>}>{title}</Row>)}
          </Section>
          <Section title="Usage">
            <Row
              detail="Choose what the plan bars and rings show. Warnings follow the amount left."
              right={
                <Select
                  label="Usage Bars"
                  value={usageDirection(p.appearance[usageBarsKey])}
                  options={[['left', 'Show Left'], ['used', 'Show Used']]}
                  change={value => pref({ appearance: { ...p.appearance, [usageBarsKey]: value } })}
                />
              }
            >
              Usage Bars
            </Row>
          </Section>
          <PageActionSettings />
          {macAppearance&&<MacAppearance/>}
          <Section title="Reset appearance">
            <Row
              label="Reset chat appearance"
              action={() => {
                forgetPicture('chat')
                pref({ chatStyle: {}, wallpapers: clearBackgrounds(false, p.wallpapers), appearance: resetTheme(p.appearance, claw) })
              }}
              right={<RotateCcw size={16} />}
            >
              Reset chat appearance
            </Row>
            <Row
              label="Reset interface and chat appearance"
              detail="Restores the theme, backgrounds, chat layout, text size, spacing and toolbar. Keeps your Dock icon and pins."
              action={() => {
                forgetPicture('chat')
                forgetPicture('app')
                pref({
                  wallpapers: clearBackgrounds(true),
                  chatsUnder: 'off',
                  botChats: {},
                  interfaceStyle: {},
                  chatStyle: {},
                  theme: 'system',
                  accent: 'bot',
                  toolbar: {},
                  appearance: resetTheme(p.appearance, claw, true),
                })
              }}
              right={<RotateCcw size={16} />}
            >
              Reset interface and chat appearance
            </Row>
          </Section>
        </>
      )
    case 'Chat & browser':
      return (
        <>
          <Section title="Conversation">
            {!claw && <Row detail="React to messages and let connected Bots react to yours." right={
              <Toggle label="Message reactions" on={p.appearance['hqn.reactions']===true}
                change={on=>pref({appearance:{...p.appearance,'hqn.reactions':on,'hqn.reactions.touched':true}})}/>
            }>Message reactions</Row>}
            <Switch
              field="richCards"
              title="Show result cards"
              detail="Review drafts, choices, suggestions and results directly in the conversation."
            />
            <Row
              right={
                <Select
                  label="File changes"
                  value={p.fileChanges}
                  change={(v) => pref({ fileChanges: v as Preferences['fileChanges'] })}
                  options={[
                    ['folded', 'Collapsed'],
                    ['expanded', 'Expanded'],
                    ['hidden', 'Hide'],
                  ]}
                />
              }
            >
              File changes
            </Row>
            <Switch
              field="readableThoughts"
              title="Show thinking summaries"
              detail="Show a separate disclosure for supported provider summaries."
            />
          </Section>
          <Section title="Tool calls">
            <Switch title="Show tool steps" field="showSteps" />
            {p.showSteps && (
              <>
                <Row
                  right={
                    <Select
                      label="Live tool calls"
                      value={p.toolLayout}
                      change={(value) => pref({ toolLayout: value as Preferences['toolLayout'] })}
                      options={[
                        ['line', 'One line'],
                        ['rows', 'Rows'],
                        ['bubbles', 'Bubbles'],
                        ['bottom', 'At the bottom'],
                        ['header', 'In header'],
                      ]}
                    />
                  }
                >
                  Live tool calls
                </Row>
                <Switch
                  title="Show completed tool summaries"
                  field="keepSteps"
                  detail="When off, reveal one turn at a time. Errors stay visible."
                />
              </>
            )}
          </Section>
          <Section title="Links and browser">
            <Row right={<Select label="Open links in" value={p.openLinksIn}
              change={v=>pref({openLinksIn:v==='chat'?'chat':'system'})}
              options={[[ 'system','Default browser'],['chat','Beside chat']]}/>}>Open links in</Row>
            <Switch field="restoreBrowserTabs" title="Restore browser tabs" detail="Keep encrypted page addresses for saved chats on this device. Pins stay with the Bot."/>
            <Switch field="rememberBrowserLogins" title="Keep website sign-ins" detail="Share site data across this Bot’s chats on this gateway. Applies to new browser workspaces."/>
            <Switch field="linkPreviews" title="Show link previews" detail="Request titles and icons for visible public HTTPS addresses without sending cookies."/>
          </Section>
        </>
      )
    case 'Typing & shortcuts':
      return (
        <>
          <Section title="Typing and sending">
            <Switch title="Check spelling in messages" field="spellcheck" />
            <Switch
              title="Send with ⌘ Return"
              field="commandSend"
              detail="When enabled, Return inserts a new line."
            />
            {!claw && (
              <Row
                detail={'Auto can start background work. Auto and Steer send corrections to the current reply. Queue waits for the next turn. Press ' +
                  (p.commandSend ? '⌥ ⌘ Return' : '⌘ Return') + ' to switch once.'}
                right={
                  <Select
                    label="Send while replying"
                    value={sendMode(p)}
                    options={[['auto', 'Auto'], ['steer', 'Steer'], ['queue', 'Queue']]}
                    change={(mode) => pref({ appearance: { ...p.appearance, 'hqn.sendWhileBusy': mode } })}
                  />
                }
              >
                Send while replying
              </Row>
            )}
          </Section>
          <NewChatKeys bot={props.bot} showShortcuts={() => leave(() => modal('shortcuts'))} />
        </>
      )

    case 'Notifications': {
      const notify = p.notifications
      const cue=completionSound(p)
      const volume=cueVolume(p.completionVolume)
      return (
        <><Section title="In the active chat">
          <Row detail="Plays when a reply finishes in the chat you’re viewing."
            right={<Select label="Completion sound" value={cue}
              options={completionChoices}
              change={choice=>{pref(changeCue(p,choice));void playCompletionSound(choice,volume).catch(toast)}}/>}>Completion sound</Row>
          <Row right={<input type="range" min="0" max="100" step="5" aria-label="Completion volume"
            aria-valuetext={volume+'%'} value={volume} onChange={e=>pref({completionVolume:e.currentTarget.valueAsNumber})}/>}>
            Completion volume · {volume}%
          </Row>
          {!!cue&&<Row action={()=>void playCompletionSound(cue,volume).catch(toast)}>Preview completion sound</Row>}
        </Section>
        <Section title="Alerts on this Mac">
          <Switch field="notifications" title="Desktop notifications" detail={push ? "Show alerts from this gateway on this Mac." : "Keep this gateway’s window open and connected for reply and approval alerts."} />
          {push && <MacPushSettings />}
          {!claw && macAppearance && <Row detail="Check the push add-on on this Bot’s gateway and review updates."
            action={()=>props.go('extensions','hq-updates')}>HQ add-on updates</Row>}
          <Switch field="replyPeek" title="Reply banners in HQ" disabled={!notify}
            detail="Show replies from other chats inside the active window. Preview settings still apply." />
          {!claw && <Switch field="outsideAlerts" title="Outside Chats" disabled={!notify}
            detail="Include replies from chats started in other apps while HQ is open." />}
          <Switch
            field="showBody"
            title="Show notification previews"
            disabled={!notify}
            detail={claw ? "Include message text in alerts." : "Include message text, task names and job updates in alerts."}
          />
          <Row action={notify?()=>void window.hq.call('notify',{title:'HQ Bot',profile:props.bot.id,detail:'Desktop notifications are available on this Mac.',test:true}).catch(toast):undefined}>
            Send a test notification
          </Row>
        </Section>
        <Section title="Notify me about">
          {(Object.keys(categories) as Category[])
            .filter((key) => !claw || !hermesOnlyAlerts.has(key))
            .map(key=><Row key={key}
            detail={key==='inbox'?'Turn on Inbox notifications separately for each Bot.':key==='tasks'?(scheduled?'With permission, macOS can deliver the next 60 local reminders after you close the window or quit.':'Local reminders run while HQ Bot is open.'):undefined}
            right={<Toggle label={categories[key]} on={!p.disabledAlerts.includes(key)} disabled={!notify}
            change={()=>pref({disabledAlerts:toggle(p.disabledAlerts,key)})}/>}>{categories[key]}</Row>)}
        </Section></>
      )
    }
    case 'Device Access':
      return <MacAccessSettings key={props.focus} focus={props.focus} protect={props.protect} />
    case 'Voice & microphone':
      return <Voice key={props.bot.id} {...props} />
    case 'Backup & recovery':
      return (
        <><Section title="This Mac">
          <Backup />
          {!claw && <HQImport leave={props.leave}/>}
          <Switch title="Keep recent chats offline" field="offlineChats"
            detail="Save encrypted text from up to 24 recent chats for this gateway. Turning this off removes the copy and keeps your drafts." />
          <Row
            action={() => leave(() => modal('recovery'))}
            detail="Check interrupted sends before trying again."
          >
            Unconfirmed messages
          </Row>
        </Section>
        {!claw && <><Section title="Hermes"><GatewayBackup key={props.bot.id} {...props}/></Section>
        <SyncSettings/></>}</>
      )

    case 'About HQ Bot':
      return <About {...props} />
    case 'Tools & permissions':
      return <Permissions {...props} />
    case 'Tile Model':return <TileModelSettings key={props.bot.id} {...props}/>
    case 'Check-ins':return <CheckIns key={props.bot.id} {...props}/>
    case 'Vault & keys':
      return <Vault key={props.bot.id} {...props} />
    case 'Usage':
      return <Usage {...props} />
  }
}
function Permissions({ bot, leave }: FeatureProps) {
  const profile = useResource(() => window.hq.rpc(bot.id, 'profiles.describe', { name: bot.id }), [bot.id])
  const [query, type] = useState(''),
    [busy, wait] = useState('')
  const [overrides, remember] = useState<Record<string, boolean>>({})
  const visible = (s: string) => s.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  const change = async (kind: 'toolset' | 'server', name: string, value: boolean) => {
    const key = kind + name
    wait(key)
    try {
      await changeCapability(bot.id, kind, name, value)
      remember((items) => ({ ...items, [key]: value }))
    } catch (e) {
      toast(e)
    } finally {
      wait('')
    }
  }
  const control = (kind: 'toolset' | 'server', name: string, enabled: boolean) => {
    const key = kind + name
    return busy === key ? (
      <Spinner />
    ) : (
      <Toggle
        disabled={!!busy}
        label={'Use ' + name}
        on={overrides[key] ?? enabled}
        change={(v) => void change(kind, name, v)}
      />
    )
  }
  const appearance=useHQ(s=>s.prefs.appearance)
  const counts=useResource(()=>window.hq.call('toolsetUsage',{profile:bot.id}),[bot.id])
  const sort=appearance[toolSortKey]
  const tools=sortedToolsets(profile.value?.toolsets??[],counts.value??[],sort,query)
  const servers = profile.value?.mcp_servers?.filter((t) => visible(t.name)) || []
  return (
    <>
      <p className="settings-note">
        Changes take effect immediately for {bot.name} in every Hermes client. Hermes may still ask for
        approval before an action.
      </p>
      <label className="search-field">
        <Search size={15} />
        <input
          type="search"
          value={query}
          aria-label="Search tools"
          placeholder="Search tools and servers"
          onChange={(e) => type(e.target.value)}
        />
      </label>
      <Feedback {...profile} />
      {!query && (
        <Section>
          <Row icon={Grid2X2Plus} action={() => leave(() => modal('apps', bot.id))}>
            Connected apps
          </Row>
          <Row icon={Boxes} action={() => leave(() => modal('skills', bot.id))}>
            Skills
          </Row>
        </Section>
      )}
      {tools.length > 0 && (
        <Section title="Toolsets" action={counts.value?.length?<Select label="Sort tools"
          value={sort==='name'||sort==='least'?sort:'most'}
          options={[[ 'most','Most used'],['least','Least used'],['name','A–Z']]}
          change={value=>pref({appearance:{...appearance,[toolSortKey]:value}})}/>:undefined}>
          {tools.map(({item:t,calls,tools:members}) => (
            <Row key={t.name} detail={<>{t.description}
              {members&&members.length>0&&<details className="toolset-activity">
                <summary>{calls} {calls===1?'call':'calls'} in the past year</summary>
                {members.map(tool=><span key={tool.name}>{tool.name} · {tool.calls}</span>)}
              </details>}
              </>} right={<><ToolOptions profile={bot.id} name={t.name}/>{control('toolset', t.name, !!t.enabled)}</>}>
              {t.label || t.name}
            </Row>
          ))}
        </Section>
      )}
      {servers.length > 0 && (
        <Section title="MCP servers">
          {servers.map((s) => (
            <Row key={s.name} detail={s.transport} right={control('server', s.name, s.enabled !== false)}>
              {s.name}
            </Row>
          ))}
        </Section>
      )}
      {!tools.length && !servers.length && profile.value && (
        <div className="search-empty">No matching tools or servers.</div>
      )}
    </>
  )
}
function Usage({ bot, t, go }: FeatureProps) {
  const direction = useHQ(s => usageDirection(s.prefs.appearance[usageBarsKey]))
  const entry = useUsageProfile(bot.id)
  const { source, bars, stats, now, groups, limits } = useUsage(entry, {
    sid: t?.sid,
    current: t?.modelOverride?.provider || t?.provider,
    fallback: bot.provider,
    gauge: t?.usage?.plan_gauge,
    settings: true,
  })
  const claw = source !== 'providers'
  const remote = useHQ((s) => isRemote(s.host))
  const u = bars.value, s = stats.value
  const hasBars = !!(
    u?.available &&
    (u.plan_name?.trim() ||
      u.status?.trim() ||
      u.renews_display ||
      u.plan_bar ||
      u.topup_bar ||
      u.subscription_remaining_display ||
      u.topup_remaining_display ||
      u.total_spendable_display)
  )
  const reported = groups.filter((group) => !(hasBars && group.slug === 'nous' && !group.windows.length))
  const num = (n?: number | null) => (n == null ? '—' : new Intl.NumberFormat().format(n))
  const ready = !limits.loading && !limits.error && !stats.loading
  return (
    <>
      {t && (
        <Section title={bot.name + ' · Current chat'}>
          <Feedback {...stats} />
          <Row right={<small>{s?.model || t.model || bot.model || (claw ? 'OpenClaw default' : 'Hermes default')}</small>}>Model</Row>
          <Row right={<small>{num(s?.input_tokens ?? t.usage?.input)}</small>}>Input tokens</Row>
          <Row right={<small>{num(s?.output_tokens ?? t.usage?.output)}</small>}>Output tokens</Row>
          <Row right={<small>{num(s?.total_tokens ?? t.usage?.total)}</small>}>Total tokens</Row>
          <Row right={<small>{num(s?.api_calls ?? t.usage?.calls)}</small>}>API calls</Row>
          {t.usage?.cost_usd != null && (
            <Row
              right={
                <small>
                  {Intl.NumberFormat('en-US', {
                    style: 'currency',
                    currency: 'USD',
                    maximumFractionDigits: 4,
                  }).format(t.usage.cost_usd)}
                </small>
              }
            >
              Reported cost
            </Row>
          )}
        </Section>
      )}
      <Section
        title={'Provider usage · ' + bot.name}
        action={
          <Button
            plain
            icon={RefreshCw}
            label="Refresh usage"
            onClick={limits.reload}
          />
        }
      >
        <Feedback {...limits} />
        {hasBars && u && (
          <>
            {u.plan_name?.trim() && <Row right={<small>{u.plan_name}</small>}>Plan</Row>}
            {u.status?.trim() && <Row right={<small>{u.status}</small>}>Status</Row>}
            {[u.plan_bar, u.topup_bar].map((bar, i) => {
              const remaining =
                bar?.remaining_display || (i ? u.topup_remaining_display : u.subscription_remaining_display)
              if (!remaining) return null
              const left = bar && !i ? planLeft(bar) : undefined
              const reading = left == null ? undefined : allowance(left * 100, 0, direction)
              return (
                <Row
                  key={i}
                  detail={
                    reading && (
                      <progress
                        aria-label="Plan usage"
                        aria-valuetext={reading.text}
                        value={reading.fill / 100}
                        max={1}
                      />
                    )
                  }
                  right={<small>{direction === 'used' && left != null
                    ? spentLine(left, bar?.spent_display, bar?.total_display)
                    : remaining + ' remaining'}</small>}
                >
                  {i ? 'Top-up' : 'Plan allowance'}
                </Row>
              )
            })}
            {u.total_spendable_display && (
              <Row right={<small>{u.total_spendable_display}</small>}>Available balance</Row>
            )}
            {u.renews_display && <Row right={<small>{u.renews_display}</small>}>Renews</Row>}
          </>
        )}
        {reported.map((group, i) => (
          <ProviderDetails key={JSON.stringify([group.slug, group.account, i])} group={group} mode="single" now={now} />
        ))}
        {ready && !hasBars && !reported.length && <Row>No plan or allowance reported by this provider.</Row>}
      </Section>
      {!claw&&<Billing key={entry.id} profile={bot.id}/>}
      {!remote && (
        <Section>
          <Row action={() => go('system', 'usage')}>Usage analytics</Row>
        </Section>
      )}
    </>
  )
}
function About({ bot, leave }: FeatureProps) {
  const [page,show]=useState<'licenses'|'notes'|'privacy'>()
  const licenses=useResource(async()=>page==='licenses'?window.hq.call('notices',undefined):undefined,[page])
  const link=(url:string)=>()=>void window.hq.call('external',{url}).catch(toast)
  const host = useHQ((s) => s.host),
    online = useHQ((s) => s.status)
  const remote = isRemote(host)
  const gateway = useResource(
    async () => (remote ? undefined : window.hq.call('gatewayInfo', { profile: bot.id })),
    [bot.id, remote],
  )
  return (
    <>
      <Section
        title="Version details"
        action={
          !remote && (
            <Button
              plain
              icon={RefreshCw}
              size={15}
              label="Check installed versions"
              onClick={gateway.reload}
            />
          )
        }
      >
        <Row icon={HardDrive} right={<small>{host?.version}</small>}>
          HQ Bot
        </Row>
        <Row
          icon={Cpu}
          detail={gateway.value?.status || online}
          right={
            <small>{remote ? host?.gatewayName : gateway.value?.version || 'Version unavailable'}</small>
          }
        >
          {isOpenClaw(host) ? 'OpenClaw' : remote ? 'Remote gateway' : 'Hermes Agent'}
        </Row>
        <Row icon={Monitor} right={<small>{host?.system}</small>}>
          {host?.platform === 'darwin' ? 'macOS' : host?.platform}
        </Row>
      </Section>
      <Feedback {...gateway} />
      {page==='notes' && <WhatsNew close={() => show(undefined)} />}
      {page && page!=='notes' && <Dialog header label={page==='privacy'?'Privacy in HQ Bot':'Open source licenses'} onClose={()=>show(undefined)}>
        <div className="dialog-body">
          {page==='privacy'?<>
            <Section title="On this Mac">
              <Row detail="Unsent drafts and approval decisions stay on this device. Check notification previews before sharing your screen.">Drafts and notifications</Row>
              <Row detail="Review the support report before copying it. Remove any personal information you don’t want to share.">Diagnostics</Row>
            </Section>
            <Section title="Connected services">
              <Row detail="Messages and attachments you send go to the selected gateway. Its model providers and tools may also process them.">Conversations</Row>
              <Row detail="Dictation uses the selected transcription service. Live previews send audio while you record when enabled.">Voice</Row>
              <Row action={link('https://gethermeshq.com/privacy')} icon={ArrowUpRight}>Privacy policy</Row>
            </Section>
          </>:<><Feedback {...licenses}/><pre className="license-text">{licenses.value}</pre></>}
        </div>
      </Dialog>}
      <Section title="Help">
        <Row label="What’s new" action={()=>show('notes')}>What’s new</Row>
        <Row label="Privacy in HQ Bot" action={()=>show('privacy')}>Privacy in HQ Bot</Row>
        <Row label="Support" action={link('https://gethermeshq.com/support')} icon={ArrowUpRight}>Support</Row>
        <Row label="Community on Discord" action={link(hqLinks.discord)} icon={ArrowUpRight}>Community on Discord</Row>
        <Row label="Privacy policy" action={link('https://gethermeshq.com/privacy')} icon={ArrowUpRight}>Privacy policy</Row>
        <Row label="Open source licenses" action={()=>show('licenses')}>Open source licenses</Row>
        <Row action={() => leave(() => modal('shortcuts'))} icon={Keyboard}>
          Keyboard shortcuts
        </Row>
        <Row
          right={
            <Button
              icon={Copy}
              plain
              label="Copy version details"
              onClick={() =>
                void copy(
                  'HQ Bot ' +
                    host?.version +
                    (isOpenClaw(host) ? ' · OpenClaw ' : ' · Hermes ') +
                    (remote ? 'remote · ' + online : gateway.value?.version || 'version unavailable') +
                    ' · ' +
                    host?.platform +
                    ' ' +
                    host?.system,
                )
              }
            />
          }
        >
          Version details
        </Row>
      </Section>
    </>
  )
}
