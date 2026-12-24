import { useState } from 'react'
import { Plus } from 'lucide-react'
import { uiText } from '../../shared/localization'
import { composeRule, type RuleVerb, type SafetyRequest, type SafetyView } from '../../shared/toolRules'
import { Feedback, Row, Section, Select, Spinner, Toggle, useResource } from '../ui'
import { useAction } from './Workspace'

const verbs = (): [string, string][] => [['allow', uiText('Allow')], ['ask', uiText('Ask')], ['deny', uiText('Deny')]]
type Change = SafetyRequest extends infer Q ? Q extends { action: 'rule' | 'setting' } ? Omit<Q, 'profile' | 'revision'> : never : never

/** `settings` opens the Safety settings, which list the ordinary fields. Without it, the toggles are here. */
export function SafetyRules({ profile, settings: open }: { profile: string; settings?: () => void }) {
  const saved = useResource<SafetyView>(() => window.hq.call('safetyRules', { profile, action: 'read' }), [profile], true)
  const action = useAction()
  const [tool, setTool] = useState('')
  const [argument, setArgument] = useState('')
  const [match, setMatch] = useState('')
  const [verb, setVerb] = useState<RuleVerb>('ask')
  const view = saved.value
  if (!view) return <Feedback {...saved} />
  const { rules, settings } = view
  const change = (edit: Change) => void action.run(async () => {
    try {
      saved.reloadWith(await window.hq.call('safetyRules', { ...edit, profile, revision: view.revision } as SafetyRequest))
    } catch (error) { saved.reload(); throw error }
  })
  const add = () => void action.run(async () => {
    const key = composeRule(tool, argument, match)
    try { saved.reloadWith(await window.hq.call('safetyRules', { profile, revision: view.revision, action: 'rule', add: true, key, verb })) }
    catch (error) { saved.reload(); throw error }
    setTool(''); setArgument(''); setMatch('')
  })
  const locked = action.busy || saved.loading
  const broken = view.unreadable || rules?.some((rule) => rule.problem)
  const toggle = (name: 'proactive' | 'sharedAlways' | 'privateUsage', label: string, detail: string) => settings[name] !== undefined && (
    <Row detail={uiText(detail)} right={<Toggle label={uiText(label)} on={settings[name]} disabled={locked}
      change={(value) => change({ action: 'setting', name, value })} />}>{uiText(label)}</Row>
  )
  return (
    <>
      {rules && (
        <Section className="inset-copy" title={uiText('Tool rules')}>
          <p className="agent-copy">{uiText('Hermes checks these before a tool runs. Deny wins over Ask, and Ask wins over Allow. Deny still applies when approvals are off.')}</p>
          {broken && <p className="agent-copy danger" role="alert">{view.unreadable || rules.some((rule) => rule.problem === 'rule')
            ? uiText('Hermes blocks every tool while a rule cannot be read. Fix it in the gateway’s config file.')
            : uiText('Hermes blocks every tool while a rule cannot be read. Choose Allow, Ask or Deny for the marked rule.')}</p>}
          {rules.map((rule) => (
            <Row key={rule.key} detail={rule.problem ? uiText('This rule cannot be read.') : undefined} right={
              rule.problem === 'rule' ? undefined : <Select label={uiText('Rule for %@').replace('%@', () => rule.key)} value={rule.verb ?? ''} disabled={locked}
                options={[...(rule.verb ? [] : [['', uiText('Choose…')] as [string, string]]), ...verbs()]}
                change={(value) => value && change({ action: 'rule', key: rule.key, verb: value as RuleVerb })} />
            }><code>{rule.key}</code></Row>
          ))}
          {!rules.length && !view.unreadable && <p className="agent-copy">{uiText('No tool rules yet.')}</p>}
          {!!rules.length && <p className="agent-copy">{uiText('To remove a rule, edit the gateway’s config file. Changing it to Allow has the same effect unless another rule matches.')}</p>}
          {!view.unreadable && (
            <form className="job-clock" onSubmit={(e) => { e.preventDefault(); if (!locked && tool.trim()) add() }}>
              <label className="job-cell">{uiText('Tool name or pattern')}
                <input className="field" value={tool} maxLength={200} spellCheck={false} autoComplete="off" placeholder="send_message" onChange={(e) => setTool(e.target.value)} />
              </label>
              <label className="job-cell">{uiText('Argument')} {uiText('(optional)')}
                <input className="field" value={argument} maxLength={100} spellCheck={false} autoComplete="off" placeholder="target" onChange={(e) => setArgument(e.target.value)} />
              </label>
              <label className="job-cell">{uiText('Value to match')}
                <input className="field" value={match} maxLength={300} spellCheck={false} autoComplete="off" placeholder="telegram:*" onChange={(e) => setMatch(e.target.value)} />
              </label>
              <div className="job-cell">
                <Select label={uiText('New rule')} value={verb} options={verbs()} disabled={locked} change={(value) => setVerb(value as RuleVerb)} />
                <button className="secondary" type="submit" disabled={locked || !tool.trim()}>
                  {action.busy ? <Spinner /> : <Plus size={14} />}{uiText('Add rule')}
                </button>
              </div>
            </form>
          )}
        </Section>
      )}
      {action.feedback}
      {saved.error && !action.feedback && <Feedback {...saved} />}
      {Object.keys(settings).length > 0 && (
        <Section title={uiText('Suggestions & shared chats')}>
          {!open && toggle('proactive', 'Suggest scheduled jobs', 'Bots may offer to schedule something they notice would help. You still approve each job.')}
          {!open && toggle('sharedAlways', 'Allow “Always” in shared chats', 'Let approvers in a group save an approval for later. Off keeps it to the chat.')}
          {!open && toggle('privateUsage', 'Show account usage only in private chats', 'Hide plan, spend and reset times when someone asks for them in a group.')}
          {settings.recall && <Row detail={uiText('Past chats a Bot can search when someone asks in a group.')} right={
            <Select label={uiText('Group chat search')} value={settings.recall} disabled={locked}
              options={[['shared', uiText('Everyone in the group')], ['sender', uiText('Only the person asking')]]}
              change={(value) => change({ action: 'setting', name: 'recall', value: value as 'shared' | 'sender' })} />
          }>{uiText('Group chat search')}</Row>}
          {open && <Row action={open} detail={uiText('Approvals, suggested jobs and account usage')}>{uiText('Safety & privacy')}</Row>}
        </Section>
      )}
      {!rules && !Object.keys(settings).length &&
        <p className="agent-copy">{uiText('This gateway does not offer tool rules. Update Hermes to use them.')}</p>}
    </>
  )
}
