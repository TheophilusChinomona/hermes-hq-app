import { useEffect, useRef, useState } from 'react'
import { FileImage } from 'lucide-react'
import { observeHistoryImage } from '../historyImage'

export function HistoryImage({ ticket, name, path, open }: { ticket: string; name: string; path?: string; open: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  const [image, show] = useState<{ticket: string; url: string}>()
  useEffect(() => {
    if (button.current) return observeHistoryImage(button.current, ticket, url => show({ticket, url}))
  }, [ticket])
  return (
    <button ref={button} className="photo-tile history-image" data-link={path} onClick={open} aria-label={'Open ' + name}>
      {image?.ticket === ticket ? (
        <img key={ticket} src={image.url} alt={name} onError={() => show(undefined)} />
      ) : (
        <span className="file-chip">
          <FileImage size={21} />
          <strong>{name}</strong>
        </span>
      )}
    </button>
  )
}
