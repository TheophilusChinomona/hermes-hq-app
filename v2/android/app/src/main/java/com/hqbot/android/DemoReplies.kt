package com.hqbot.android

/** Local examples exercise the same Markwon, native table and vector renderers as a gateway response. */
internal fun demoRichReply(command: String) = when (command) {
    "/table" -> """
        | Finish | In stock | Reserved |
        | :--- | ---: | ---: |
        | Oak | 14 | 4 |
        | Brass | 22 | 5 |
        | Slate | 11 | 7 |
        | Linen | 19 | 6 |
        | Maple | 12 | 2 |
    """.trimIndent()
    "/math" -> """
        Each sample has area ${'$'}w \times h$. Here’s how I’d combine the two groups.

        $$
        \begin{pmatrix} a & b \\ c & d \end{pmatrix}
        \begin{pmatrix} u \\ v \end{pmatrix}
        = \begin{pmatrix} au + bv \\ cu + dv \end{pmatrix}
        $$
    """.trimIndent()
    else -> """
        ```mermaid
        flowchart TD
          A[Select finishes] --> B{In stock?}
          B -->|Yes| C[Build samples]
          B -->|No| D[Order materials]
          D --> C
          C --> E[Review with Ivy]
        ```
    """.trimIndent()
}
