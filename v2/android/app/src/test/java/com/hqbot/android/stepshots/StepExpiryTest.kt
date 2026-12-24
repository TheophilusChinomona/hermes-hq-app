package com.hqbot.android.stepshots

import com.hqbot.android.GatewayError
import com.hqbot.android.statusError
import java.io.FileNotFoundException
import java.io.IOException
import org.junit.Assert.*
import org.junit.Test

class StepExpiryTest {
    @Test fun missingAndGoneResponsesAreExpiredRegardlessOfUserFacingCopy() {
        for (code in listOf(404, 410)) {
            assertTrue(missingImage(statusError(code)))
            assertTrue(missingImage(GatewayError("Preview unavailable", code)))
        }
    }

    @Test fun permissionsTimeoutsAndServerErrorsStayRetryable() {
        for (code in listOf(401, 403, 408, 429, 500, 503)) {
            assertFalse(missingImage(statusError(code)))
            assertFalse(missingImage(GatewayError("404 from an earlier attempt", code)))
        }
    }

    @Test fun legacyFailuresRequireAnExplicitStatusOrMissingFile() {
        assertTrue(missingImage(FileNotFoundException()))
        assertTrue(missingImage(IOException("HTTP/1.1 410 Gone")))
        assertTrue(missingImage(IOException("404: Not found")))
        assertFalse(missingImage(IOException("Failed after 410 ms")))
        assertFalse(missingImage(IOException("4040")))
    }
}
