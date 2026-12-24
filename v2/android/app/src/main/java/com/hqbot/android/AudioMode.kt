package com.hqbot.android

import android.media.AudioManager

/** Android may put the phone into ringing, screening or redirection mode before
 * audio focus changes. Only the active HQ call can keep using its selected route. */
internal fun canUseAudioMode(mode: Int, ownsCommunication: Boolean = false): Boolean =
    mode == AudioManager.MODE_NORMAL || (ownsCommunication && mode == AudioManager.MODE_IN_COMMUNICATION)
