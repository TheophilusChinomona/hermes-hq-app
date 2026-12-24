package com.hqbot.android.compare

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.hqbot.android.HqApi
import kotlinx.coroutines.launch

/**
 * Mount payments in More → Settings → Shopping & Payments for a signed-in
 * Hermes account. HqApi has no provider discriminator, so the host must hide it
 * on OpenClaw. The other four routes are chat features. Without a source card
 * they offer a comparison request, never a guessed catalogue or order-history API.
 * In demo each opens an interactive local sample. See rememberComparisonSession
 * for mounting real cards. Return true only after inserting the editable draft.
 */
@Composable
fun ComparisonPage(route: String, api: HqApi, onDraft: (String) -> Boolean) {
    if (!ComparisonRoutes.accepts(route)) return
    key(api.accountId, api.profile, api.demo, route) {
        if (api.accountId.isBlank() && !api.demo) {
            Secondary("Choose a Hermes account to continue.")
        } else if (route != ComparisonRoutes.PAYMENTS && api.demo) {
            SamplePage(route, api, onDraft)
        } else {
            val insert: DraftRequest = { text, inserted ->
                onDraft(text).also { accepted -> if (accepted) inserted() }
            }
            PageColumn(route) {
                if (api.demo) Secondary("Fictional example · No services connected")
                if (route == ComparisonRoutes.PAYMENTS) PaymentGuidance(api, insert)
                else RequestComparison(route, api, insert)
                SupportCheck(api, route)
            }
        }
    }
}

/**
 * Mount only a target received from the same session. localPhotos is an optional
 * map of already decoded, trusted images for this conversation, keyed by
 * comparisonPhotoKey. Never start a download to fill it.
 */
@Composable
fun ComparisonPage(
    destination: ComparisonDestination,
    session: ComparisonSession,
    onDraft: (String) -> Boolean,
    localPhotos: Map<String, ImageBitmap> = emptyMap(),
) {
    val card = session.resolve(destination)
    if (card == null) {
        Secondary("This comparison is no longer available. Return to its original chat.")
        return
    }
    key(session, card.key, destination.optionId) {
        val item = if (card.route == ComparisonRoutes.ORDERS) card.content.items.single()
            else card.content.items.firstOrNull { it.id == destination.optionId }
        if (item == null) ComparisonResults(card, session, onDraft, localPhotos)
        else PageColumn(card.route) {
            ChoiceDetails(card, item, session, onDraft, localPhotos)
        }
    }
}

/**
 * Inline assistant card. Default navigation uses an in-place dialog. If the
 * host supplies onOpen it receives only an explicit, scoped destination.
 */
@Composable
fun ComparisonChatCard(
    card: ComparisonCard,
    session: ComparisonSession,
    onDraft: (String) -> Boolean,
    modifier: Modifier = Modifier,
    onOpen: ((ComparisonDestination) -> Unit)? = null,
    localPhotos: Map<String, ImageBitmap> = emptyMap(),
) {
    if (session.destination(card) == null) return
    key(session, card.key) {
        var target by remember { mutableStateOf<ComparisonDestination?>(null) }
        fun open(option: Choice?) {
            val destination = session.destination(card, option?.id) ?: return
            if (onOpen != null) onOpen(destination) else target = destination
        }
        Surface(
            modifier.fillMaxWidth().testTag("comparison.inline.${card.route}"),
            shape = MaterialTheme.shapes.large,
            color = MaterialTheme.colorScheme.surfaceContainerLow,
        ) {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (card.route == ComparisonRoutes.ORDERS) {
                    OrderDetails(card, card.content.items.single(), session, onDraft, localPhotos)
                } else {
                    ComparisonIntro(card, session.demo)
                    CompactChoices(card, session, localPhotos, open = { open(it) })
                    if (card.content.items.size == 1 && card.route == ComparisonRoutes.SHOPPING) {
                        CardActions(session, card, card.content.items.single(), onDraft, primaryOnly = true)
                    }
                    if (card.content.items.size > 1) {
                        OutlinedButton(
                            onClick = { open(null) },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                                .testTag("${card.route}.compare"),
                        ) { Text("Compare all ${card.content.items.size}") }
                    }
                    Suggestions(session, card, onDraft)
                }
            }
        }
        target?.let { selection ->
            ComparisonOverlay(comparisonTitle(selection.route), close = { target = null }) {
                ComparisonPage(selection, session, onDraft, localPhotos)
            }
        }
    }
}

@Composable
internal fun PageColumn(
    route: String,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = 920.dp).fillMaxWidth().imePadding()
                .verticalScroll(rememberScrollState()).padding(16.dp).testTag("comparison.$route"),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            content = content,
        )
    }
}

@Composable
private fun SamplePage(route: String, api: HqApi, onDraft: (String) -> Boolean) {
    val now = remember { System.currentTimeMillis() }
    var order by remember { mutableIntStateOf(0) }
    val card = remember(route, order) { ComparisonSamples.card(route, now, order) }
    val events = remember(card) {
        if (route == ComparisonRoutes.ORDERS) {
            listOf(ComparisonSamples.card(ComparisonRoutes.SHOPPING, now), ComparisonTurnFinished, card)
        } else listOf(card)
    }
    val session = rememberComparisonSession(api, "fictional-$route", events)
    if (route == ComparisonRoutes.ORDERS) {
        PageColumn(route) {
            Heading("Order review", large = true)
            Secondary("Fictional examples · Each order belongs to a separate sample chat.")
            ChipGroup {
                ComparisonSamples.orderNames.forEachIndexed { index, label ->
                    FilterChip(
                        selected = index == order,
                        onClick = { order = index },
                        modifier = Modifier.testTag("orders.sample.$index"),
                        label = { Text(label) },
                    )
                }
            }
            if (session.destination(card) != null) OrderDetails(card, card.content.items.single(), session, onDraft)
        }
    } else {
        ComparisonResults(card, session, onDraft, emptyMap())
    }
}

@Composable
private fun SupportCheck(api: HqApi, route: String) {
    var busy by remember { mutableStateOf(false) }
    var checked by remember { mutableStateOf(false) }
    var support by remember { mutableStateOf<CardSupport?>(null) }
    val scope = rememberCoroutineScope()
    Group("Chat card support") {
        Secondary("Checks what this gateway reports about comparison cards. Wallets and orders stay private.")
        val result = support
        if (result != null) {
            if (route != ComparisonRoutes.HOTELS && route != ComparisonRoutes.FLIGHTS) {
                Secondary("Products and orders · ${result.shopping.words}", announce = true)
            }
            if (route != ComparisonRoutes.ORDERS && route != ComparisonRoutes.SHOPPING) {
                Secondary("Flights and hotels · ${result.travel.words}", announce = true)
            }
        } else if (checked && !busy) Secondary("Couldn’t check support. Try again when connected.", announce = true)
        OutlinedButton(
            enabled = !busy,
            onClick = {
                if (!busy) {
                    busy = true
                    scope.launch {
                        try {
                            support = if (api.demo) CardSupport(Support.READY, Support.UNCONFIRMED)
                                else checkCardSupport(api)
                            checked = true
                        } finally {
                            busy = false
                        }
                    }
                }
            },
            modifier = Modifier.heightIn(min = 48.dp).testTag("comparison.support"),
        ) {
            Text(when {
                busy -> "Checking…"
                api.demo -> "Show sample support"
                checked -> "Check again"
                else -> "Check card support"
            })
        }
    }
}

/** Loading the destination can fail. Only a successful composer insertion invokes inserted. */
internal typealias DraftRequest = (text: String, inserted: () -> Unit) -> Boolean

@Composable
internal fun PaymentGuidance(api: HqApi, onDraft: DraftRequest) {
    Text("Questions about setup", style = androidx.compose.material3.MaterialTheme.typography.titleMedium)
    Secondary("Review a question in your current chat before sending it. Keep sign-in details on the provider’s site.")
    for (link in listOf(true, false)) {
        val provider = if (link) "Stripe Link" else "Shop Pay"
        val tag = if (link) "link" else "shop-pay"
        Group(provider) {
            Text(
                if (link) "Connect Link above. Manage your saved cards directly with Link."
                else "Shop Pay uses the gateway’s Shop connector. Review its access on the default Bot before signing in.",
            )
            var selected by remember { mutableIntStateOf(0) }
            val topics = listOf("Set up", "Reconnect", "Disconnect")
            ChipGroup {
                topics.forEachIndexed { index, topic ->
                    FilterChip(
                        selected = index == selected, onClick = { selected = index },
                        label = { Text(topic) }, modifier = Modifier.testTag("payments.$tag.$index"),
                    )
                }
            }
            val question = "Explain how I can ${topics[selected].lowercase()} $provider myself in HQ. " +
                "Describe the effect on the default Bot. Do not inspect wallet data, request private details, " +
                "open links, change settings or initiate a payment."
            StarterButton(api, "Review $provider question", question, "payments.$tag.help", onDraft)
        }
    }
    Group("Order approval") {
        Text("Review the current items, fees and final total in the original chat. Ask for a new summary if any amount changes.")
        Secondary("An Android draft never approves an order. Keep sign-in codes and payment details out of chat.")
    }
}

@Composable
private fun RequestComparison(route: String, api: HqApi, onDraft: DraftRequest) {
    if (route == ComparisonRoutes.ORDERS) {
        Text("Order summaries appear in the chat where you requested them. Open a pending card there to inspect its items and total.")
        StarterButton(
            api, "Review summary request",
            "Please show the latest pending order in this chat with item quantities, fees, discounts and the exact total. " +
                "Omit personal and payment details. Do not place, approve, cancel or pay for any order.",
            "orders.summary", onDraft,
        )
        return
    }
    val (label, choices) = when (route) {
        ComparisonRoutes.SHOPPING -> "Product or category" to listOf("In stock", "Compare delivery", "Include alternatives")
        ComparisonRoutes.FLIGHTS -> "Route and travel dates" to listOf("Nonstop", "Include bags", "Flexible fares")
        else -> "Destination and stay dates" to listOf("Free cancellation", "Breakfast included", "Compare total cost")
    }
    var query by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf(emptySet<String>()) }
    var invalid by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    BackHandler(enabled = selected.isNotEmpty() || query.isNotEmpty()) {
        focus.clearFocus()
        query = ""
        selected = emptySet()
        invalid = false
    }
    Text("Prepare a comparison request for your Bot. Results appear in the original chat when the gateway supports cards.")
    OutlinedTextField(
        value = query,
        onValueChange = { value ->
            invalid = value.length > 96 || (value.isNotBlank() && comparisonText(value, 96).isBlank())
            if (!invalid) query = value
        },
        label = { Text(label) },
        modifier = Modifier.fillMaxWidth().testTag("${route}.topic"),
        isError = invalid, singleLine = true,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
    )
    if (invalid) Secondary("Use a short description without links or personal details.", announce = true)
    ChipGroup {
        choices.forEach { choice ->
            FilterChip(
                selected = choice in selected,
                onClick = { selected = if (choice in selected) selected - choice else selected + choice },
                label = { Text(choice) },
            )
        }
    }
    val preferences = selected.joinToString(", ").ifBlank { "Show the key differences" }
    val noun = comparisonTitle(route).lowercase()
    val question = "Please compare $noun for “${comparisonText(query, 96)}”. $preferences. " +
        "Show the current prices and restrictions for review. Do not buy, reserve, book or start an alert."
    StarterButton(api, "Review request", question, "$route.request", onDraft, query.isNotBlank() && !invalid)
}

@Composable
private fun StarterButton(
    api: HqApi,
    title: String,
    text: String,
    tag: String,
    onDraft: DraftRequest,
    enabled: Boolean = true,
) {
    val account = api.accountId
    val profile = api.profile
    val demo = api.demo
    var reviewing by remember(text) { mutableStateOf(false) }
    var handedOff by remember(text) { mutableStateOf(false) }
    if (handedOff) {
        Secondary("Added to your draft. Nothing was sent.", announce = true)
    } else {
        Button(
            onClick = { reviewing = true }, enabled = enabled,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag(tag),
        ) { Text(title) }
    }
    if (reviewing) {
        DraftReviewDialog(title, text, demo, dismiss = { reviewing = false }) {
            if (handedOff || account != api.accountId || profile != api.profile || demo != api.demo) false
            else onDraft(localDraft(demo, text)) { handedOff = true }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ChipGroup(content: @Composable () -> Unit) {
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) { content() }
}
