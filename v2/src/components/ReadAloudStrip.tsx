import { AudioLines } from 'lucide-react'
import { uiText } from '../shared/localization'
import { useReadAloud } from '../readAloud'
import { useHQ } from '../store'
import { stopSpeaking } from '../voice'
import { Spinner } from './ui'
import './readAloud.css'

/** What is being read, above the message field. A slow voice says that its audio is on the way. A conversation has
 * its own bar. */
export function ReadAloudStrip() {
  const phase = useReadAloud((s) => s.reading?.phase)
  const talking = useHQ((s) => !!s.liveTalkKey || s.modal === 'voice')
  if (!phase || talking) return null
  return (
    <div className="read-strip" data-phase={phase}>
      {phase === 'preparing' ? <Spinner /> : <AudioLines size={16} aria-hidden />}
      <span role="status">{phase === 'preparing' ? uiText('Preparing audio') : uiText('Reading aloud')}</span>
      <button aria-label={uiText('Stop reading reply')} onClick={stopSpeaking}>
        {uiText('Stop')}
      </button>
    </div>
  )
}
