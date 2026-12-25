import { onThisComputer } from './shared/computer'
import { uiText } from './shared/localization'
import { get } from './store'

/** Interface text that names this device, for the system HQ is running on. */
export const computerText = (text: string) => uiText(onThisComputer(text, get().host?.platform))
/** The same for a sentence with no translation yet. */
export const computerWords = (text: string) => onThisComputer(text, get().host?.platform)
