package com.hqbot.android.library

import androidx.compose.runtime.Composable
import com.hqbot.android.ActionPage
import com.hqbot.android.LocalActionModel
import com.hqbot.android.PageAction
import com.hqbot.android.PageChatButton
import com.hqbot.android.PageSearchBar
import com.hqbot.android.resting

@Composable
internal fun LibraryField(
    page: ActionPage, finder: LibraryFinder, hint: String, open: () -> Unit,
    canCreate: Boolean = false, capture: @Composable () -> Unit = {},
) {
    val model = LocalActionModel.current
    if (model == null) {
        if (finder.visible) LibSearch(finder, hint, open = open)
        else if (canCreate) capture()
        return
    }
    val action = model.resting(page, canCreate && !model.readOnly && model.online)
    when {
        finder.visible || finder.query.isNotEmpty() || action == PageAction.SEARCH ->
            PageSearchBar(model, hint, finder.query, { finder.query = it.take(240) }, finder.visible,
                onCancel = finder::close, onSubmit = open, tag = "library.search")
        action == PageAction.CHAT -> PageChatButton(page, model)
        action == PageAction.CREATE && canCreate -> capture()
    }
}
