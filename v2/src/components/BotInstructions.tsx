import { uiText } from '../shared/localization'
import { useEffect,useRef,useState } from 'react'
import {useHQ} from '../store'
type Draft={original:string;text:string}
import { errorText } from '../shared/identity'
import { Feedback, Section, Spinner, useResource } from './ui'

// Keep this state in the parent, so changing a Bot Info tab doesn't abandon an edit.
export function useBotInstructions(profile: string, revision = 0) {
  const data = useResource(
    async () => {
      const result = await window.hq.rpc(profile, 'profiles.describe', { name: profile, refresh: true })
      if (result.name !== profile) throw Error('This Bot changed. Reload its instructions.')
      return result
    },
    [profile, revision],
    true,
  )
  const [draft,setDraft]=useState<Draft>()
  const [recovered,offer]=useState<Draft>()
  const [recoveryWarning,warn]=useState('')
  const [compared,compare]=useState(false)
  const readOnly=useHQ(s=>s.host?.readOnly)
  const [recovering,checkRecovery]=useState(!readOnly)
  const edited=useRef(false)
  const sequence=useRef(0)
  useEffect(()=>{
    let open=true
    checkRecovery(!readOnly)
    if(!readOnly)void window.hq.call('instructions',{profile,action:'read'}).then(saved=>{
      if(open&&saved&&!edited.current)offer(saved)
    }).catch(()=>{if(open)warn('Unlock secure storage to recover edits on this device.')})
      .finally(()=>{if(open)checkRecovery(false)})
    return ()=>{open=false}
  },[profile,readOnly])
  function persist(next?:Draft){
    const token=++sequence.current
    void window.hq.call('instructions',next?{profile,action:'remember',draft:next}:{profile,action:'forget'})
      .then(()=>{if(token===sequence.current)warn('')})
      .catch(()=>{if(token===sequence.current)warn(next?'These edits can’t be recovered after closing the app. Unlock secure storage.':'Couldn’t remove the local copy. Unlock secure storage and try again.')})
  }
  useEffect(()=>{
    if(!readOnly&&recovered&&data.value&&recovered.text===(data.value.soul??'')){
      offer(undefined)
      persist()
    }
  },[recovered,data.value,readOnly])
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  // A failed guarded save can reveal an intervening edit. Reuse the same
  // comparison as recovery, keeping the original base until the user agrees.
  useEffect(() => {
    if (error && draft && data.value && (data.value.soul ?? '') !== draft.original) {
      setReview(false)
      compare(true)
    }
  }, [error, draft, data.value])

  function restore(){
    if(!recovered||readOnly||!data.value)return
    const changed=(data.value.soul??'')!==recovered.original
    edited.current=true
    setDraft(recovered);offer(undefined);compare(changed)
  }
  function reconcile(){
    if(!draft||!data.value||readOnly||data.loading)return
    const next={original:data.value.soul??'',text:draft.text}
    // Review is still required and the main process checks this new base
    // against a fresh read immediately before saving.
    if(next.original===next.text)return discard()
    setError('');setReview(false);setDraft(next);compare(false);persist(next)
  }
  function edit(text: string) {
    if(readOnly||recovered||recovering)return
    edited.current=true
    // Refreshing access or connections must never replace the revision we started with.
    const original = draft?.original ?? data.value?.soul ?? ''
    const next=text===original?undefined:{original,text}
    setDraft(next)
    if(!next)compare(false)
    persist(next)
    setSaved(false)
    setError('')
  }
  function discard() {
    edited.current=true;offer(undefined);compare(false);persist()
    setDraft(undefined)
    setReview(false)
    if (error) data.reload()
    setError('')
  }
  async function save() {
    if (!draft || !review || busy || readOnly || compared || !data.value || data.loading) return
    setBusy(true)
    setError('')
    try {
      await window.hq.call('configure', {
        profile,
        expectedSoul: draft.original,
        changes: { soul: draft.text },
      })
      setReview(false)
      setDraft(undefined)
      setSaved(true)
      persist()
      if (data.value) data.reloadWith({ ...data.value, soul: draft.text })
      else data.reload()
    } catch (e) {
      setError(errorText(e))
      data.reload()
    } finally {
      setBusy(false)
    }
  }
  return { profile, data, draft, edit, review, setReview, busy, error, saved, discard, save, recovered,restore,compared,reconcile,recoveryWarning,readOnly,recovering }
}

export function BotInstructions({ editor }: { editor: ReturnType<typeof useBotInstructions> }) {
  const { profile, data, draft, edit, review, setReview, busy, error, saved, discard, save } = editor
  const text = draft?.text ?? data.value?.soul ?? ''
  return (
    <>
      <Feedback {...data} />
      {editor.recoveryWarning&&<small role="status">{editor.recoveryWarning}</small>}
      {editor.recovered&&data.value&&!editor.readOnly&&<Section title={uiText("Unsaved instructions")}>
        <div className="instructions-review">
          <p>This device has an unfinished edit for @{profile}.</p>
          <details><summary>{uiText("Preview draft")}</summary><pre>{editor.recovered.text||'No instructions'}</pre></details>
          <div className="instructions-actions">
            <button className="secondary" onClick={discard}>{uiText("Discard draft")}</button>
            <button className="primary" onClick={editor.restore}>{uiText("Restore draft")}</button>
          </div>
        </div>
      </Section>}
      {editor.compared&&draft&&data.value&&<Section title={uiText("Saved instructions changed")}>
        <div className="instructions-review">
          <p>{uiText("Another client saved a newer version. Compare it with your draft below.")}</p>
          <details open><summary>{uiText("Latest saved instructions")}</summary><pre>{data.value.soul||'No instructions'}</pre></details>
          <details><summary>{uiText("Before your edit")}</summary><pre>{draft.original||'No instructions'}</pre></details>
          <button className="secondary" disabled={editor.readOnly || data.loading} onClick={editor.reconcile}>{uiText("Use latest version for review")}</button>
        </div>
      </Section>}
      {(data.value || draft) && (
        <>
          <Section title={uiText("Bot instructions")} action={<small>SOUL.md</small>}>
            {review && draft ? (
              <div className="instructions-review">
                <h3>
                  {text.trim() ? 'Replace' : uiText("Clear")} the instructions for @{profile}?
                </h3>
                <details>
                  <summary>{uiText("Current instructions")}</summary>
                  <pre>{draft.original || 'No instructions'}</pre>
                </details>
                <pre>{text.trim() ? text : 'No instructions'}</pre>
              </div>
            ) : (
              <textarea
                aria-label={uiText("Bot instructions")}
                spellCheck
                placeholder={uiText("Describe how this Bot should work with you.")}
                className="soul"
                value={text}
                disabled={busy}
                readOnly={editor.readOnly||editor.recovering||!!editor.recovered}
                onChange={(e) => edit(e.target.value)}
              />
            )}
          </Section>
          {error && <Feedback loading={false} error={error} />}
          <div className="instructions-actions">
            <small>{text.length.toLocaleString()} {uiText("characters")}</small>
            {(!review || error) && (
              <button className="secondary" disabled={busy || !draft} onClick={discard}>
                {error ? 'Discard and reload' : uiText("Discard")}
              </button>
            )}
            {review && (
              <button className="secondary" disabled={busy} onClick={() => setReview(false)}>
                {uiText("Back")}
              </button>
            )}
            <button
              className="primary"
              disabled={busy || !draft || editor.readOnly || editor.compared || !data.value || data.loading}
              onClick={review ? () => void save() : () => setReview(true)}
            >
              {busy && <Spinner />}
              {review ? 'Save instructions' : 'Review instructions'}
            </button>
          </div>
          <small>
            {saved && <span role="status">{uiText("Instructions saved.")} </span>}
            New conversations with @{profile} use these instructions across Hermes clients. Keep passwords and
            tokens out of instructions.
          </small>
        </>
      )}
    </>
  )
}
