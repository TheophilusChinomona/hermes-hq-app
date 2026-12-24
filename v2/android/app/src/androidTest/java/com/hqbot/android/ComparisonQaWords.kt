package com.hqbot.android

import com.hqbot.android.ComparisonQaData.BIRCH
import com.hqbot.android.ComparisonQaData.CONNECTING
import com.hqbot.android.ComparisonQaData.DIRECT
import com.hqbot.android.ComparisonQaData.DRIFT
import com.hqbot.android.ComparisonQaData.DUSK
import com.hqbot.android.ComparisonQaData.FOLIO
import com.hqbot.android.ComparisonQaData.LAMPS
import com.hqbot.android.ComparisonQaData.PAPER

/** Independent expectations for the entire review and composer, including the limits on each ask. */
internal object ComparisonQaWords {
    private const val alertEnd = "Show the threshold and schedule for my review. Do not create an alert, buy or book anything."
    private const val birch = "product 1 ($BIRCH) — Birch lamp · Folded Leaf · USD 47.25"
    private const val connecting = "flight 1 ($CONNECTING) — Cirrus Finch CF 14 · QAX → QBX · 07:10 – 12:30 · USD 218 · Studio trip in May"
    private const val direct = "flight 2 ($DIRECT) — Glider Atlas GA 28 · QAX → QBX · 09:25 – 12:45 · USD 264 · Studio trip in May"
    private const val stay = "Lantern Reach · 14 May – 16 May · 2 adults"
    private const val drift = "hotel 1 ($DRIFT) — Drift House · USD 138 nightly · USD 312 total · $stay"
    private const val paper = "hotel 2 ($PAPER) — Paper Lodge · USD 121 nightly · USD 278 total · $stay"
    private const val hotelEnd = "Verify availability, room type, taxes, fees and cancellation terms and the current total. " +
        "Do not reserve, book, cancel or pay."

    const val price = "Please propose a one-time alert for $birch, when the price falls below the quoted amount. $alertEnd"
    const val stock = "Please propose a one-time alert for product 2 ($DUSK) — Dusk lamp · Folded Leaf · USD 27, " +
        "when it returns to stock. $alertEnd"
    const val purchase = "Please review $birch. Verify the selected options, stock, delivery and full cost. " +
        "Show an itemized purchase proposal only. Do not start checkout or place an order."
    const val cancel = "Please show how to cancel order $LAMPS — Folded Leaf · USD 104.75 for my review. " +
        "Keep this order on hold. Do not cancel, place or pay for it."
    const val approval = "For order $FOLIO — Skyline Paper · USD 35.50, please verify the items and quoted total " +
        "and explain the separate approval steps. This is not authorization. Do not open checkout, place the order or pay."
    const val refresh = "Please show a fresh itemized total for order o-2d78e219. Leave out personal and payment details. " +
        "Do not place, approve, cancel or pay for anything."
    const val fare = "Please propose a one-time alert for $connecting, when the fare falls below the quoted price. $alertEnd"
    const val flightSwitch = "Please prepare a booking proposal for $direct. " +
        "Consider this instead of the earlier choice ($CONNECTING). Do not act on either selection. " +
        "Verify availability, baggage, change and refund rules and the current total. Do not reserve, book, cancel or pay."
    const val rate = "Please propose a one-time alert for $drift, when the nightly rate drops. $alertEnd"
    const val firstStay = "Please prepare a booking proposal for $drift. $hotelEnd"
    const val hotelSwitch = "Please prepare a booking proposal for $paper. " +
        "Consider this instead of the earlier choice ($DRIFT). Do not act on either selection. $hotelEnd"
}
