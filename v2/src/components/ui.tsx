import { uiText } from '../shared/localization'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type MouseEvent,
  type CSSProperties,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, ChevronRight, LoaderCircle, X, type LucideIcon } from 'lucide-react'
import { modal, toast } from '../store'
import { searchRanges } from '../shared/searchText'
import { errorText } from '../shared/identity'

// Keep result snippets and spreadsheet cells as text even when a match contains markup.
export function highlightMatch(value: string, query: string) {
  const found = query && searchRanges(value, query, true)[0]
  if (!found) return value
  const { from: match, to: end } = found
  return (
    <>
      {value.slice(0, match)}
      <mark className="search-match">{value.slice(match, end)}</mark>
      {value.slice(end)}
    </>
  )
}

export function useMedia(query: string) {
  const [matches, change] = useState(() => matchMedia(query).matches)
  useLayoutEffect(() => {
    const media = matchMedia(query)
    const update = () => change(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])
  return matches
}

export function Button({
  icon: Icon,
  label,
  busy,
  size = 18,
  plain = false,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon
  label: string
  busy?: boolean
  size?: number
  plain?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-busy={busy}
      title={label}
      className={`icon-button ${plain ? 'plain' : ''} ${className}`}
      {...rest}
    >
      {busy ? <Spinner size={size} /> : <Icon size={size} />}
    </button>
  )
}
export function Spinner({ size = 16 }: { size?: number }) {
  return <LoaderCircle size={size} aria-label={uiText("Loading")} className="spin" />
}
export function Toggle({
  on,
  change,
  label,
  disabled,
}: {
  on: boolean
  change: (on: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className="switch"
      onClick={() => change(!on)}
    >
      <span />
    </button>
  )
}
// macOS does not consistently synthesize a contextmenu event for Shift+F10.
export function keyboardContext(e:React.KeyboardEvent<HTMLElement>){
  if(e.defaultPrevented||e.key!=='ContextMenu'&&!(e.shiftKey&&e.key==='F10'))return
  e.preventDefault()
  e.stopPropagation()
  const button=e.currentTarget
  const {left,bottom}=button.getBoundingClientRect()
  button.dispatchEvent(new window.MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:left,clientY:bottom}))
}
export function Row({
  current,
  onContextMenu,
  settingFocus,
  leading,
  label,
  icon: Icon,
  children,
  right,
  action,
  detail,
  className = '',
}: {
  current?: boolean
  onContextMenu?: React.MouseEventHandler<HTMLButtonElement>
  settingFocus?: string
  leading?: ReactNode
  icon?: LucideIcon
  label?: string
  children: ReactNode
  right?: ReactNode
  action?: () => void
  detail?: ReactNode
  className?: string
}) {
  const content = (
    <>
      {leading ?? (Icon && <Icon size={17} />)}
      <span className="row-body">
        <span>{children}</span>
        {detail && <small>{detail}</small>}
      </span>
      {right}
      {action && !right && <ChevronRight className="muted" size={16} />}
    </>
  )
  return action ? (
    <button aria-current={current || undefined} onKeyDown={onContextMenu?keyboardContext:undefined} onContextMenu={onContextMenu} className={'row ' + className} data-setting-focus={settingFocus} aria-label={label} onClick={action}>
      {content}
    </button>
  ) : (
    <div className={'row ' + className}>{content}</div>
  )
}
export function Section({
  title,
  action,
  children,
  className = '',
}: {
  title?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={'section ' + className}>
      {(title || action) && (
        <div className="section-title">
          <span>{title}</span>
          {action}
        </div>
      )}
      <div className="box">{children}</div>
    </section>
  )
}
export function Select({
  label,
  value,
  change,
  options,
  disabled,
  group,
}: {
  disabled?: boolean
  group?: (id:string)=>string
  label: string
  value: string
  change: (s: string) => void
  options: (string | [string, string])[]
}) {
  const pairs = options.map((o) => (typeof o === 'string' ? [o, o] : o))
  const option=([id,name]:string[])=><option key={id} value={id}>{name}</option>
  const groups=new Map<string,string[][]>()
  if(group) for(const pair of pairs){
    const label=group(pair[0])
    if(!groups.has(label))groups.set(label,[])
    groups.get(label)!.push(pair)
  }
  return (
    <label className="select">
      {pairs.find(([v]) => v === value)?.[1] || value}
      <ChevronDown size={13} />
      <select aria-label={label} disabled={disabled} value={value} onChange={(e) => change(e.target.value)}>
        {group ? [...groups].map(([label,items])=><optgroup key={label} label={label}>{items.map(option)}</optgroup>):pairs.map(option)}
      </select>
    </label>
  )
}
export const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text)
    toast(uiText("Copied to clipboard"))
  } catch (e) {
    toast(e)
  }
}
export function useResource<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[], keepPrevious = false) {
  const [response, setResponse] = useState<{ value?: T; error?: string; loading: boolean }>({ loading: true })
  const [tick, refresh] = useState(0)
  const mounted = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    if (mounted.current) {
      setResponse((old) => ({ loading: true, ...(keepPrevious ? { value: old.value } : {}) }))
    }
    mounted.current = true
    load(signal)
      .then((value) => {
        if (!signal.aborted) setResponse({ value, loading: false })
      })
      .catch((error) => {
        if (!signal.aborted)
          setResponse((old) => ({
            error: errorText(error),
            loading: false,
            ...(keepPrevious && old.value !== undefined ? { value: old.value } : {}),
          }))
      })
    return () => {
      controller.abort()
    }
  }, [...deps, tick])
  const reload = useCallback(() => refresh((v) => v + 1), [])
  // With keepPrevious, render an acknowledged write during the next read.
  const reloadWith = useCallback((value: T) => {
    setResponse({ value, loading: true })
    refresh((v) => v + 1)
  }, [])
  return { ...response, reload, reloadWith }
}
export function Feedback({
  loading,
  error,
  reload,
}: {
  loading: boolean
  error?: string
  reload?: () => void
}) {
  if (loading)
    return (
      <div className="progress">
        <Spinner />
      </div>
    )
  if (error)
    return (
      <div className="feedback" role="alert">
        {error}
        {reload && <button onClick={reload}>{uiText("Try again")}</button>}
      </div>
    )
  return null
}
export function Dialog({
  label,
  children,
  className = '',
  onClose,
  header,
  footer,
  style,
}: {
  label: string
  children: ReactNode
  className?: string
  onClose?: () => void
  header?: boolean
  footer?: ReactNode
  style?: CSSProperties
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = useCallback(() => {
    if (onClose) onClose()
    else modal()
  }, [onClose])
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    el.querySelector<HTMLElement>('[data-focus]')?.focus()
    return () => el.close()
  }, [])
  return createPortal(
    <dialog
      ref={dialog}
      aria-label={label}
      className={'dialog ' + className}
      style={style}
      onCancel={(e) => {
        // A portal can still be nested inside a second React dialog.
        // Only the topmost dialog owns this native cancellation.
        e.stopPropagation()
        e.preventDefault()
        close()
      }}
      onMouseDown={(e) => {
        if (e.target === dialog.current) {
          const bounds = dialog.current!.getBoundingClientRect()
          if (
            e.clientX < bounds.left ||
            e.clientX > bounds.right ||
            e.clientY < bounds.top ||
            e.clientY > bounds.bottom
          )
            close()
        }
      }}
    >
      {header ? (
        <div className="dialog-header">
          <h2>{label}</h2>
          <Button icon={X} label={uiText("Close dialog")} plain onClick={close} />
        </div>
      ) : (
        !className.includes('search-dialog') && (
          <Button className="dialog-close" icon={X} label={uiText("Close dialog")} plain onClick={close} />
        )
      )}
      {children}
      {footer && <div className="dialog-footer">{footer}</div>}
    </dialog>,
    document.body,
  )
}
export type Action = {
  leading?: ReactNode
  detail?: string
  label: string
  icon?: LucideIcon
  action?: () => void
  checked?: boolean
  choice?: 'checkbox' | 'radio'
  danger?: boolean
  hint?: string
  disabled?: boolean
  sub?: Action[]
  divider?: boolean
}
export function menuGroups(...groups: Action[][]): Action[] {
  const items: Action[] = []
  for (const [first, ...rest] of groups) {
    if (first) items.push({ ...first, divider: items.length > 0 }, ...rest)
  }
  return items
}
export type MenuPoint = { trigger?: HTMLElement; x: number; y: number; above?: boolean; end?: boolean }
export function anchor(e: MouseEvent<HTMLElement>, above = false, end = false): MenuPoint {
  const r = e.currentTarget.getBoundingClientRect()
  return {
    trigger: e.currentTarget,
    x: end ? r.right : r.left,
    y: above ? r.top - 6 : r.bottom + 6,
    above,
    end,
  }
}
export function ViewMenu({
  title,
  label,
  items,
  as: Tag = 'h2',
}: {
  title: string
  label: string
  items: Action[]
  as?: 'h2' | 'span'
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [at, show] = useState<MenuPoint>()
  function close() {
    show(undefined)
    trigger.current?.focus({ preventScroll: true })
  }
  return (
    <Tag className="view-menu">
      <button
        ref={trigger}
        aria-label={label + ', ' + title}
        title={title}
        aria-expanded={!!at}
        aria-haspopup="menu"
        onClick={(event) => show(at ? undefined : anchor(event))}
      >
        <span className="ellipsis">{title}</span>
        <ChevronDown size={16} />
      </button>
      {at && <Menu at={at} items={items} close={close} trigger={trigger.current} />}
    </Tag>
  )
}
export function Menu({
  at,
  items,
  close,
  quickActions,
  trigger = at.trigger,
}: {
  at: MenuPoint
  items: Action[]
  close: () => void
  quickActions?: [Action, Action, Action]
  trigger?: HTMLElement | null
}) {
  const root = useRef<HTMLDivElement>(null)
  const [sub, setSub] = useState<Action>()
  const origin = useRef<HTMLElement | null>(null)
  const parent = useRef<number | null>(null)
  const quick = !sub && quickActions
  const list = sub?.sub ?? (quick ? [...quick, ...items] : items)
  const hasIcons = list.some((item) => item.icon || item.leading)
  const title = trigger?.getAttribute('aria-label') || 'Actions'
  useLayoutEffect(() => {
    const el = root.current!
    // Replacing the menu items for a submenu can temporarily focus the body.
    if (
      !origin.current &&
      !el.contains(document.activeElement) &&
      document.activeElement instanceof HTMLElement
    )
      origin.current = document.activeElement
    // The entrance animation scales the painted bounds. Position the full-size menu.
    // Computed border-box sizes preserve fractional pixels that offsetHeight rounds away.
    const size = getComputedStyle(el)
    const width = Math.ceil(parseFloat(size.width))
    const height = Math.ceil(parseFloat(size.height))
    let left = Math.max(8, Math.min(at.end ? at.x - width : at.x, innerWidth - width - 8))
    const top = Math.max(8, Math.min(at.above ? at.y - height : at.y, innerHeight - height - 8))
    // If clamping would cover the button, place the menu alongside it when space permits.
    const button = at.trigger?.getBoundingClientRect()
    if (button && top < button.bottom && top + height > button.top) {
      if (button.left - 6 - width >= 8) left = button.left - 6 - width
      else if (button.right + 6 + width <= innerWidth - 8) left = button.right + 6
    }
    el.style.left = left + 'px'
    el.style.top = top + 'px'
    const originX = button
      ? left + width <= button.left
        ? width
        : left >= button.right
          ? 0
          : Math.max(0, Math.min(width, at.x - left))
      : Math.max(0, Math.min(width, at.x - left))
    const originY = button
      ? top + height <= button.top
        ? height
        : top >= button.bottom
          ? 0
          : Math.max(0, Math.min(height, (button.top + button.bottom) / 2 - top))
      : Math.max(0, Math.min(height, at.y - top))
    el.style.transformOrigin = `${Math.round(originX)}px ${Math.round(originY)}px`
    const child = sub
      ? el.querySelector<HTMLElement>('[role^="menuitem"]:enabled:not([data-back])')
      : parent.current != null
        ? el.querySelectorAll<HTMLElement>('[role^="menuitem"]')[parent.current]
        : undefined
    if (!sub) parent.current = null
    if (child) child.focus()
    else el.focus({ preventScroll: true })
  }, [at, sub])
  useEffect(() => {
    const listener = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node) && !trigger?.contains(e.target as Node)) close()
    }
    window.addEventListener('pointerdown', listener, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', listener, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [close, trigger])
  return createPortal(
    <div
      className={quick ? 'menu menu-with-shortcuts' : 'menu'}
      role="menu"
      aria-label={sub?.label ?? title}
      tabIndex={-1}
      ref={root}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          e.preventDefault()
          close()
          ;(trigger ?? origin.current)?.focus({ preventScroll: true })
        }
        if (e.key === 'ArrowLeft' && sub) {
          e.preventDefault()
          e.stopPropagation()
          setSub(undefined)
        }
        if (e.key === 'Tab') close()
        if (quick && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          const tiles = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.menu-shortcut button:enabled')]
          const index = tiles.indexOf(e.target as HTMLButtonElement)
          if (index >= 0) {
            e.preventDefault()
            e.stopPropagation()
            tiles[(index + (e.key === 'ArrowLeft' ? -1 : 1) + tiles.length) % tiles.length].focus()
          }
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          e.stopPropagation()
          const rows = Array.from(root.current!.querySelectorAll<HTMLButtonElement>('button:enabled'))
          const i = rows.indexOf(document.activeElement as HTMLButtonElement)
          rows[(i + (e.key === 'ArrowUp' ? (i < 0 ? 0 : -1) : 1) + rows.length) % rows.length]?.focus()
        }
      }}
    >
      {sub && (
        <>
          <button role="menuitem" data-back aria-label={'Back to ' + title} onClick={() => setSub(undefined)}>
            ‹ {sub.label}
          </button>
          <hr />
        </>
      )}
      {list.map(({ icon: Icon, ...item }, i) => (
        <div key={item.label + i} className={quick && i < quick.length ? 'menu-shortcut' : undefined}>
          {i > 0 && item.divider && <hr />}
          <button
            role={item.choice ? 'menuitem' + item.choice : 'menuitem'}
            aria-checked={item.choice ? !!item.checked : undefined}
            aria-current={item.choice ? undefined : item.checked || undefined}
            aria-haspopup={item.sub ? 'menu' : undefined}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' && item.sub && !item.disabled) {
                e.preventDefault()
                e.stopPropagation()
                parent.current = i
                setSub(item)
              }
            }}
            disabled={item.disabled}
            className={item.danger ? 'danger' : ''}
            onClick={() => {
              if (item.sub) {
                parent.current = i
                setSub(item)
                return
              }
              close()
              item.action?.()
            }}
          >
            {Icon && <Icon size={16} />}
            {item.leading}
            {hasIcons && !Icon && !item.leading && <span className="menu-icon-space" aria-hidden />}
            <span className="menu-label" title={item.detail ? item.label : undefined}>
              {item.label}
              {item.detail && <small className="menu-detail">{item.detail}</small>}
            </span>
            {item.checked && <Check size={15} />}
            {item.hint && <small>{item.hint}</small>}
            {item.sub && <ChevronRight size={14} />}
          </button>
        </div>
      ))}
    </div>,
    document.querySelector('dialog[open]') || document.body,
  )
}
