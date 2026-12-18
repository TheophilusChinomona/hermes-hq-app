// Compile the same choices into the pinned native workspace and mobile app.
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { projectStyles, projectEmojis, styleNames } from '../src/icons/projects.ts'

const quote = (s) => JSON.stringify(s)
const styles = styleNames.map((style) => {
  const items = style === 'Emoji' ? [] : projectStyles[style].map(({ name, label }) =>
    `(${quote(name)}, ${quote(label)})`)
  return `        IconStyle(id: ${quote(style)}, symbols: [${items.join(', ')}])`
})
appendFileSync(join(process.argv[2], 'HermesKit/Model/ProjectSettings.swift'), `
// Generated from src/icons/projects.ts.
extension ProjectLook {
    nonisolated struct IconStyle: Identifiable, Sendable {
        let id: String
        let symbols: [(name: String, label: String)]
    }

    nonisolated static let emojis: [String] = ${quote(projectEmojis)}
    nonisolated static let iconStyles: [IconStyle] = [
${styles.join(',\n')}
    ]
    nonisolated static let symbols = iconStyles.flatMap { $0.symbols }
}
`)
