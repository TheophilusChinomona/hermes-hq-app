package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.OpenInNew
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.hqbot.android.support.SupportLink

internal fun communityMatches(query: String): Boolean = query.isNotBlank() &&
    query.trim().split(Regex("\\s+")).all { word ->
        word.length > 1 && "join the hq discord community feedback invitation".contains(word, ignoreCase = true)
    }

@Composable private fun communityAction(m: HqModel, url: String): () -> Unit {
    val context = LocalContext.current
    return {
        if (m.engine == Engine.DEMO) m.notice = "External links stay closed in the sample workspace."
        else if (!external(context, url)) m.notice = "Open this link on a device with a browser."
    }
}

@Composable internal fun CommunityLink(m: HqModel) {
    LinkRow("Join the HQ Discord", "about", "Community and feedback", communityAction(m, SupportLink.Feedback.url),
        trailing = { Icon(Icons.Rounded.OpenInNew, null, tint = muted, modifier = Modifier.size(18.dp)) })
}

@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun CommunityFooter(m: HqModel) {
    FlowRow(Modifier.fillMaxWidth().padding(vertical = 14.dp, horizontal = 10.dp),
        horizontalArrangement = Arrangement.Center) {
        TextButton(communityAction(m, SupportLink.Website.url), Modifier.heightIn(min = 48.dp)) { Text("Website") }
        TextButton(communityAction(m, "https://github.com/mrcharlesiv/hermes-hq-app"), Modifier.heightIn(min = 48.dp)) { Text("GitHub") }
        TextButton(communityAction(m, SupportLink.Feedback.url), Modifier.heightIn(min = 48.dp).testTag("more.link.discord")) {
            Text("Discord")
        }
    }
}
