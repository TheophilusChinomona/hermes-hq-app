package com.hqbot.android.rich

internal val texSymbols = buildMap<String, String> {
    fun add(names: String, symbols: String) {
        val keys = names.split(' ')
        val values = symbols.split(' ')
        for (i in keys.indices) put(keys[i], values[i])
    }
    add("alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa varkappa lambda mu nu xi omicron pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega",
        "α β γ δ ϵ ε ζ η θ ϑ ι κ ϰ λ μ ν ξ ο π ϖ ρ ϱ σ ς τ υ ϕ φ χ ψ ω")
    add("Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega", "Γ Δ Θ Λ Ξ Π Σ Υ Φ Ψ Ω")
    add("sum prod coproduct coprod int iint iiint oint bigcup bigcap bigvee bigwedge bigoplus bigotimes bigsqcup biguplus",
        "∑ ∏ ∐ ∐ ∫ ∬ ∭ ∮ ⋃ ⋂ ⋁ ⋀ ⨁ ⨂ ⨆ ⨄")
    add("times cdot cdotp ast star div pm mp circ bullet oplus ominus otimes oslash odot boxplus boxminus boxtimes",
        "× ⋅ ⋅ ∗ ⋆ ÷ ± ∓ ∘ ∙ ⊕ ⊖ ⊗ ⊘ ⊙ ⊞ ⊟ ⊠")
    add("leq le geq ge neq ne lt gt approx approxeq equiv sim simeq cong propto ll gg prec succ preceq succeq asymp",
        "≤ ≤ ≥ ≥ ≠ ≠ < > ≈ ≊ ≡ ∼ ≃ ≅ ∝ ≪ ≫ ≺ ≻ ≼ ≽ ≍")
    add("subset subseteq supset supseteq nsubseteq nsupseteq subsetneq supsetneq in notin ni owns cap cup setminus smallsetminus uplus sqcap sqcup",
        "⊂ ⊆ ⊃ ⊇ ⊈ ⊉ ⊊ ⊋ ∈ ∉ ∋ ∋ ∩ ∪ ∖ ∖ ⊎ ⊓ ⊔")
    add("infty partial nabla forall exists nexists emptyset varnothing angle measuredangle degree prime hbar hslash ell imath jmath",
        "∞ ∂ ∇ ∀ ∃ ∄ ∅ ∅ ∠ ∡ ° ′ ℏ ℏ ℓ ı ȷ")
    add("top bot perp parallel nparallel mid nmid vert Vert lvert rvert lVert rVert lbrace rbrace langle rangle",
        "⊤ ⊥ ⊥ ∥ ∦ ∣ ∤ | ‖ | | ‖ ‖ { } ⟨ ⟩")
    add("lceil rceil lfloor rfloor lbrack rbrack backslash dots ldots cdots vdots ddots dotsb dotsc dotso dotsm",
        "⌈ ⌉ ⌊ ⌋ [ ] \\ … … ⋯ ⋮ ⋱ ⋯ … … ⋯")
    add("to gets rightarrow leftarrow Rightarrow Leftarrow leftrightarrow Leftrightarrow implies impliedby iff mapsto longmapsto",
        "→ ← → ← ⇒ ⇐ ↔ ⇔ ⇒ ⇐ ⇔ ↦ ⟼")
    add("longrightarrow longleftarrow longleftrightarrow Longrightarrow Longleftarrow Longleftrightarrow hookrightarrow hookleftarrow",
        "⟶ ⟵ ⟷ ⟹ ⟸ ⟺ ↪ ↩")
    add("uparrow downarrow updownarrow Uparrow Downarrow Updownarrow nearrow searrow nwarrow swarrow rightleftharpoons",
        "↑ ↓ ↕ ⇑ ⇓ ⇕ ↗ ↘ ↖ ↙ ⇌")
    add("land lor wedge vee neg lnot therefore because vdash dashv models Vdash aleph Re Im wp empty",
        "∧ ∨ ∧ ∨ ¬ ¬ ∴ ∵ ⊢ ⊣ ⊨ ⊩ ℵ ℜ ℑ ℘ ∅")
    add("surd triangle triangleq square Box diamond checkmark timescolon colon dagger ddagger flat natural sharp",
        "√ △ ≜ □ □ ⋄ ✓ × : † ‡ ♭ ♮ ♯")
    add("AA Angstrom pounds copyright", "Å Å £ ©")
    for (c in "{}%$&#_") put(c.toString(), c.toString())
    put("|", "‖")
}

internal val largeOperators = "∑∏∐∫∬∭∮⋃⋂⋁⋀⨁⨂⨆⨄".toSet()
internal val limitNames = setOf("lim", "limsup", "liminf", "max", "min", "sup", "inf", "gcd", "argmin", "argmax", "det")
internal val uprightNames = setOf(
    "sin", "cos", "tan", "sec", "csc", "cot", "arcsin", "arccos", "arctan", "arccot",
    "sinh", "cosh", "tanh", "coth", "ln", "log", "lg", "exp", "mod", "bmod", "lcm", "ker",
    "dim", "deg", "hom", "arg", "Pr", "rank", "tr", "sign", "sgn", "erf",
) + limitNames
internal val texAccents = setOf(
    "hat", "widehat", "check", "bar", "vec", "tilde", "widetilde", "dot", "ddot", "dddot",
    "overline", "underline", "overbrace", "underbrace", "overrightarrow", "overleftarrow",
    "overleftrightarrow", "boxed", "fbox", "cancel",
)
internal val texDelimiters = setOf(".", "(", ")", "[", "]", "{", "}", "⟨", "⟩", "⌈", "⌉", "⌊", "⌋", "|", "‖", "/", "\\")

internal fun atomKind(symbol: String): AtomKind {
    val c = symbol.singleOrNull() ?: return AtomKind.Ordinary
    return when (c) {
        in largeOperators -> AtomKind.Operator
        in "+−-×⋅·∗⋆÷±∓∘∙⊕⊖⊗⊘⊙⊞⊟⊠∧∨∪∩∖⊎⊓⊔" -> AtomKind.Binary
        in "=<>≤≥≠≈≊≡∼≃≅∝≪≫≺≻≼≽≍⊂⊆⊃⊇⊈⊉⊊⊋∈∉∋⊥∥∦∣∤→←⇒⇐↔⇔↦⟼⟶⟵⟷⟹⟸⟺↪↩⊢⊣⊨⊩⇌" -> AtomKind.Relation
        in "([{⌈⌊⟨" -> AtomKind.Open
        in ")]}⌉⌋⟩" -> AtomKind.Close
        in ",;:" -> AtomKind.Punctuation
        else -> AtomKind.Ordinary
    }
}

/** Mathematical alphabet characters use the system's own glyph fallback. */
internal fun styledLetter(text: String, face: Face): String {
    val c = text.singleOrNull() ?: return text
    if (face == Face.DoubleStruck) {
        val known = "CHNPQRZ".indexOf(c)
        if (known >= 0) return "ℂℍℕℙℚℝℤ"[known].toString()
    } else if (face == Face.Script) {
        val known = "BEFHILMRego".indexOf(c)
        if (known >= 0) return "ℬℰℱℋℐℒℳℛℯℊℴ"[known].toString()
    } else if (face == Face.Fraktur) {
        val known = "CHIRZ".indexOf(c)
        if (known >= 0) return "ℭℌℑℜℨ"[known].toString()
    } else return text
    val offset = when (face) {
        Face.Script -> 0x1D49C
        Face.DoubleStruck -> 0x1D538
        else -> 0x1D504
    }
    val code = when (c) {
        in 'A'..'Z' -> offset + (c - 'A')
        in 'a'..'z' -> offset + 26 + (c - 'a')
        in '0'..'9' -> if (face == Face.DoubleStruck) 0x1D7D8 + (c - '0') else return text
        else -> return text
    }
    return String(Character.toChars(code))
}
