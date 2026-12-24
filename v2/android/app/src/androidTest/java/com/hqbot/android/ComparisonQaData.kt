package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

/** Wire data only. None of these examples go through the app's sample or card builders. */
internal object ComparisonQaData {
    const val NOTE = "Saved studio note"
    const val PRIVATE = "Unrendered fixture detail"
    const val STREAM_TEXT = "Two options for the studio."
    const val QUESTION = "Compare the two lamps only. Keep all alerts off."
    const val CHAT_REPLY = "The fictional catalog lists two lamps."
    const val DRAFT = "Keep  the blue sketch.\nReview it later."

    // Fixed native protocol IDs, calculated independently of the Android parser.
    const val BIRCH = "p-f218f03f"
    const val DUSK = "p-ddaf8dac"
    const val LAMPS = "o-c9365220"
    const val FOLIO = "o-aba271ef"
    const val CONNECTING = "f-382a5f19"
    const val DIRECT = "f-e6860618"
    const val DRIFT = "h-071bab8a"
    const val PAPER = "h-ab66bd42"

    fun lamps() = JSONObject("""
        {
          "note":"Studio lighting options",
          "products":[
            {"title":"Birch lamp","store":"Folded Leaf","url":"https://example.com/p/birch",
             "image":"https://example.com/art/birch/side.png","images":["https://example.com/art/birch/front.png"],
             "price":"47.25","currency":"USD","stock":"in","delivery":"Ships in two days",
             "specs":[{"label":"Shade","value":"Pleated paper"}]},
            {"title":"Dusk lamp","store":"Folded Leaf","url":"https://example.com/p/dusk",
             "price":27,"currency":"USD","stock":"out","delivery":"No restock date"}
          ]
        }
    """)

    fun lampOrder() = JSONObject("""
        {
          "store":"Folded Leaf","currency":"USD","status":"pending",
          "items":[{"title":"Birch lamp","qty":2,"price":"94.50","url":"https://example.com/p/birch"}],
          "charges":[{"label":"Shipping","amount":7},{"label":"Discount","amount":-2},{"label":"Tax","amount":"5.25"}],
          "total":"104.75","arrives":"Within four days",
          "approve_url":"https://example.com/never-open","ship_to":"$PRIVATE","pay_with":"$PRIVATE"
        }
    """)

    fun folio(total: String = "35.50") = obj(
        "store" to "Skyline Paper", "status" to "pending", "currency" to "USD", "total" to total,
        "items" to JSONArray().put(obj("title" to "Linen folio", "qty" to 1, "price" to 34)),
        "charges" to JSONArray().put(obj("label" to "Tax", "amount" to "1.50")),
        "approve_url" to "https://example.com/no-checkout", "pay_with" to PRIVATE, "ship_to" to PRIVATE,
    )

    fun flights() = JSONObject("""
        {
          "trip":"Studio trip in May",
          "flights":[
            {"airline":"Cirrus Finch","flight_number":"CF 14","origin":"QAX","destination":"QBX",
             "depart_time":"07:10","arrive_time":"12:30","duration":"5h 20m","price":218,"currency":"USD",
             "url":"https://example.com/f/cf14","stops":1,"cabin":"Economy","fare_tier":"Light",
             "carry_on":"One small bag","checked_bag":"First bag costs USD 30",
             "change_rule":"USD 45 plus fare difference","refund_rule":"No refund after departure",
             "segments":[
               {"origin":"QAX","destination":"QCX","depart_time":"07:10","arrive_time":"09:00",
                "layover":"50 min at QCX"},
               {"origin":"QCX","destination":"QBX","depart_time":"09:50","arrive_time":"12:30"}]},
            {"airline":"Glider Atlas","flight_number":"GA 28","origin":"QAX","destination":"QBX",
             "depart_time":"09:25","arrive_time":"12:45","duration":"3h 20m","price":264,"currency":"USD",
             "url":"https://example.com/f/ga28","stops":0,"refund_rule":"Refundable before departure"}
          ]
        }
    """)

    fun stays() = JSONObject("""
        {
          "location":"Lantern Reach","check_in":"14 May","check_out":"16 May","guests":"2 adults",
          "hotels":[
            {"name":"Drift House","neighborhood":"Ferry Quarter","address":"Shell Court",
             "latitude":0.015,"longitude":0.011,"distance":"Five minutes to the pier",
             "cancellation":"Free cancellation until 10 May","price_per_night":138,"total_price":312,
             "currency":"USD","url":"https://example.com/h/drift",
             "image":"https://example.com/art/drift/room.png","images":["https://example.com/art/drift/deck.png"]},
            {"name":"Paper Lodge","neighborhood":"East Quay","address":"Ribbon Steps",
             "latitude":0.025,"longitude":0.011,"cancellation":"No refund",
             "price_per_night":121,"total_price":278,"currency":"USD","url":"https://example.com/h/paper"}
          ]
        }
    """)

    fun user(row: Int, text: String) = obj("row_id" to row, "role" to "user", "content" to text)

    fun call(id: String, name: String, arguments: JSONObject) = obj(
        "id" to id, "type" to "function",
        "function" to obj("name" to name, "arguments" to arguments.toString()),
    )

    fun assistant(row: Int, call: JSONObject, at: Long = timeNow() - 60_000) = obj(
        "role" to "assistant", "row_id" to row, "timestamp" to at,
        "content" to "", "tool_calls" to JSONArray().put(call),
    )

    fun catalog(row: Int = 10) = assistant(row, call("catalog-$row", "show_products", lamps()))

    fun order(row: Int, data: JSONObject, at: Long = timeNow() - 60_000) =
        assistant(row, call("checkout-$row", "order_card", data), at)

    fun rejectedCatalog(): List<JSONObject> {
        val invalid = call("duplicate", "show_products", lamps())
        return listOf(
            assistant(2, call("refused", "show_products", lamps())),
            obj("row_id" to 3, "role" to "tool", "tool_call_id" to "refused", "is_error" to true,
                "content" to PRIVATE),
            assistant(4, call("hidden", "show_products", lamps())).put("model_only", true),
            assistant(5, invalid).apply { getJSONArray("tool_calls").put(invalid.copyObject()) },
            obj("row_id" to 6, "role" to "tool", "name" to "show_products", "tool_call_id" to "orphan",
                "args" to lamps(), "content" to PRIVATE),
            obj("row_id" to 7, "role" to "assistant", "content" to "The catalog needs another look."),
        )
    }
}
