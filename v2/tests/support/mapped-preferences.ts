import { defaultHead, storedHead, themed } from '../../src/hq/heads/head'
import type { Preferences } from '../../src/store'
import { modelKeys } from '../../src/shared/modelPreferences'
import { folderKey } from '../../src/shared/folderPreferences'
import { colorKey } from '../../src/shared/macTheme'
import { commandKey } from '../../src/shared/commandFavorites'

// Fictional values in the order of docs/parity-v2/hq-v2-sync.csv. Y11 is
// iPhone-only and Y22 is local to the device. Never serialize a real account ID.
export function mappedPreferences(upgraded: boolean): Preferences {
  const p = {
    synced: ['settings', 'library'],
    theme: 'dark',
    toolLayout: 'bubbles',
    keepSteps: false,
    fileChanges: 'expanded',
    memoOnRelease: false,
    askNewProject: false,
    hideChatIntro: true,
    hideChatTips: true,
    newChatKey: { profile: 'jasper', mode: 'session', projectKey: 'id:jasper/print' },
    snippets: [
      {
        id: '12345678-1234-4321-8123-000000000001',
        title: 'Outline',
        text: 'Describe three shapes.',
        updated: 1700000000000,
        favorite: true,
      },
    ],
    wordFixes: [{ heard: 'lapis', meant: 'Lapis' }],
    approvalActions: true,
    gatewaySpeech: false,
    enabledDevices: ['this Mac only'],
    draft: 'Keep my note local',
    appearance: {
      'hqn.usageBars': 'used',
      'hermes.teammate-waits.dismissed.v2': { delivery: { state: 'failed', at: 1700000000 } },
      'hqn.theme.skin': 'portal',
      'hqn.theme.openClawSkin': 'oc-claw',
      'hqn.theme.chosen': 'picked',
      'hqn.theme.desktopLook': true,
      'hqn.theme.skinBeforeLook': 'ios',
      'hqn.theme.highContrast': true,
      'hqn.theme.bubbleCorners': 14,
      'hqn.theme.bubbleStyle': 'card',
      'hqn.theme.glassBubbles': true,
      'hqn.theme.desktopCorners': 9,
      'hqn.theme.desktopRadius': 16,
      'hqn.theme.desktopComposer': 'glass',
      'hqn.theme.messageColour': 'indigo',
      'hqn.theme.plainReplies': true,
      'hqn.workingRing': true,
      'hqn.head.style': storedHead(themed(defaultHead('jasper'), 'robot')),
      'hqn.fileBrowser': true,
      'hqn.attachmentLimitMb': 17,
      'hqn.reactions': true,
      'hqn.reactions.touched': true,
      'hqn.thinkingDrive': 'calm',
      'hqn.shortcutDefaultBot': 'jasper',
      'hqn.sendWhileBusy': 'queue',
      'hqn.suggestNextMessage': true,
      'hqn.composerStyle': 'classic',
      'hq.models.waitForCatalog': true,
      'hqn.completionSoundOn': true,
      'hqn.completionSoundVariant': 7,
      'hq.voice.micButtonMode': 'memo',
      'hq.voice.readRepliesAloud': true,
      'hq.voice.engine': 'gpt-live',
      'hq.voice.replyVoice': 'iphone',
      'hq.voice.memoSpeed': 1.5,
      'hq.voice.liveWords': true,
      'hq.artifactPins.view': 'grid',
      'hq.artifactPins.gridNames': true,
      'pages.more.starmap.view': 'list',
      'capabilities.tools.sort': 'name',
      [commandKey]: ['/status', '/model'],
      [modelKeys.stars]: ['example::Local'],
      [modelKeys.presets]: { 'example::Local': { effort: 'high', fast: true } },
      [modelKeys.recent]: [{ provider: 'example', id: 'Local', name: 'Local' }],
      [modelKeys.folded]: ['example'],
      'pages.kanbanTab.override.{account}': 'on',
      [folderKey('project', 'jasper')]: '/Fictional/Projects',
      [folderKey('files', 'jasper')]: '/Fictional/Files',
      [colorKey('jasper')]: 'face',
      'hq.tileModels.default|{account}': { provider: 'example', model: 'Local' },
      'hqn.sessionStrip': true,
    },
  } as unknown as Preferences
  if (upgraded) {
    p.appearance = {
      ...p.appearance,
      'hqn.newChatKeyBot': 'jasper',
      'hqn.newChatKeyMode': 'session',
      'hqn.newChatKeyProject': 'id:jasper/print',
      'hqn.newChatAsksProject': false,
      'hqn.inAppTips': false,
      'hqn.introSplash': false,
    }
    delete p.askNewProject
    delete p.hideChatIntro
    delete p.hideChatTips
    delete p.newChatKey
  }
  return p
}

export function newClient(): Preferences {
  return {
    synced: ['settings', 'library'],
    theme: 'system',
    toolLayout: 'line',
    keepSteps: true,
    fileChanges: 'folded',
    memoOnRelease: true,
    appearance: { 'hqn.sessionStrip': false },
    gatewaySpeech: false,
    approvalActions: false,
    snippets: [],
    wordFixes: [],
  } as unknown as Preferences
}
