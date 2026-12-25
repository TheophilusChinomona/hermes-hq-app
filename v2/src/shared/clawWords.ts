import { uiText } from './localization'

// A piece of a row’s detail. Text from the gateway is a plain string and stays as it came.
// HQ’s own words are a template with the values that fill its %@ places.
export type ClawWord = string | [template: string, ...values: string[]]

export const fillWords = (template: string, values: string[]) => {
  let next = 0
  return template.replace(/%(?:(\d+)\$)?@/g, (_, place) => values[place ? Number(place) - 1 : next++] ?? '')
}
export const wordText = (word: ClawWord, translate: (key: string) => string = uiText) =>
  typeof word === 'string' ? word : fillWords(translate(word[0]), word.slice(1))
export const wordsText = (words: ClawWord[], translate?: (key: string) => string) =>
  words
    .map((word) => wordText(word, translate))
    .filter(Boolean)
    .join(' · ')
