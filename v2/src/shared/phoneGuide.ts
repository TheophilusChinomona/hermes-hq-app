/** Setup & how to use. The words follow PhoneGuideView.swift, with this Mac's own places. */
export type PhoneGuideRow = {
  icon: '1' | '2' | '3' | '4' | 'ask' | 'call' | 'steer' | 'summary'
  title: string
  body: string
}
export const phoneGuideSetup: PhoneGuideRow[] = [
  {
    icon: '1',
    title: 'Add credit & get a samplehost number',
    body: 'Open the samplehost portal, check your available credit under Billing and get an active voice number under Numbers › Buy Numbers.',
  },
  {
    icon: '2',
    title: 'Connect your samplehost API key',
    body: 'Create an API key under Keys & Credentials › API Keys and paste it into Settings › Voice & microphone › Phone calls. Your key stays encrypted on this Mac and is never sent to your gateway.',
  },
  {
    icon: '3',
    title: 'Create your Voice API connection & AI Assistant',
    body: 'Choose your number, a Voice API connection and an assistant, then review the setup. If you need a connection or assistant, HQ can create them here. Linking the number can change incoming call routing.',
  },
  {
    icon: '4',
    title: 'Run Check my setup',
    body: 'Check my setup reads your samplehost account without placing a call. Use Refresh after making changes in the portal.',
  },
]
export const phoneGuideUse: PhoneGuideRow[] = [
  {
    icon: 'ask',
    title: 'Ask your bot in any chat',
    body: 'Ask in plain words, for example “Call Corner Bistro at 212 555 0142 to book a table for two at 7” or “Call me to plan my afternoon.” Your bot prepares a call with the goal and opening line. Nothing dials until you choose Review call and Place call.',
  },
  {
    icon: 'call',
    title: 'Start a call yourself',
    body: 'In a chat, choose + › Phone call. Enter the number and purpose, then review the opening line, recording and sharing before placing the call. samplehost bills your calls.',
  },
  {
    icon: 'steer',
    title: 'Follow & steer live',
    body: 'Keep HQ open to see questions and send instructions. The transcript arrives in batches and can lag. Closing the call window leaves the call running. Open Activity above the message field to return.',
  },
  {
    icon: 'summary',
    title: 'Automatic chat summary',
    body: 'If sharing is on, HQ sends the outcome, answers and transcript to the original chat. If that chat is closed, the result waits until you open it. Manage this in Phone calls settings.',
  },
]
export const phoneGuideHelp = [
  {
    title: 'Use Voice API (Call Control), not TeXML',
    body: 'Choose a Voice API application with an HTTPS webhook and an enabled outbound profile. The TeXML application samplehost creates for an assistant can’t place these outbound calls. Only enter a live webhook address you control. samplehost sends call details there.',
  },
  {
    title: 'If you can only call verified numbers',
    body: 'Check your account verification, available credit and the destination countries allowed by your outbound voice profile. Your number’s country may differ from the country you’re calling.',
  },
]
