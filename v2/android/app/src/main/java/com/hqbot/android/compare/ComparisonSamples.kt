package com.hqbot.android.compare

/** Stand-ins only. Demo confirmation runs in memory, without a transport or intent. */
internal object ComparisonSamples {
    private val products = """
        {
          "note":"Three day packs and a larger overnight bag. All prices are for the colors shown.",
          "follow_ups":["Which fits under a seat?", "Compare the rain covers"],
          "products":[
            {
              "title":"Pebble 18 L day pack","store":"Example Outfitters","brand":"Field Finch",
              "url":"https://example.com/p/pebble","currency":"USD","price":68,"was":84,
              "image":"https://example.com/art/pebble/front",
              "images":["https://example.com/art/pebble/back","https://example.com/art/pebble/detail"],
              "stock":"in","badge":"Lightest","rating":4.7,"reviews":91,"delivery":"Arrives in 3 days",
              "options":[{"name":"Color","value":"Spruce"},{"name":"Fit","value":"Regular"}],
              "specs":[{"label":"Weight","value":"420 g"},{"label":"Capacity","value":"18 L"}],
              "offers":[{"store":"Little Summit Supply","url":"https://example.com/alt/pebble",
                         "price":74,"stock":"in","delivery":"Ships tomorrow"}],
              "why":["Fits a light layer and lunch","Padded shoulder straps"],
              "caution":["Rain cover sold separately"]
            },
            {
              "title":"Wick 20 L day pack","store":"Little Summit Supply","price":62,
              "url":"https://example.com/p/wick","stock":"out","rating":4.3,"reviews":38,
              "image":"https://example.com/art/wick/front","images":["https://example.com/art/wick/back"],
              "options":[{"name":"Color","value":"Clay"}],
              "specs":[{"label":"Weight","value":"505 g"},{"label":"Capacity","value":"20 L"}],
              "why":["Built-in rain cover"],"caution":["No restock date"]
            },
            {
              "title":"Kite 22 L rolltop","store":"Example Outfitters","price":79.50,
              "url":"https://example.com/p/kite","stock":"in","rating":4.8,"reviews":126,
              "image":"https://example.com/art/kite/front","images":["https://example.com/art/kite/detail"],
              "badge":"Rain ready","delivery":"Arrives in 5 days",
              "specs":[{"label":"Weight","value":"590 g"},{"label":"Capacity","value":"22 L"}],
              "why":["Sealed seams","Two bottle pockets"]
            },
            {
              "title":"Bramble 30 L overnight pack","store":"Example Outfitters","price":109,
              "url":"https://example.com/p/bramble","stock":"preorder","rating":4.4,"reviews":16,
              "image":"https://example.com/art/bramble/front","delivery":"Ships in 3 weeks",
              "specs":[{"label":"Weight","value":"810 g"},{"label":"Capacity","value":"30 L"}],
              "caution":["May be too tall for a personal item"]
            }
          ]
        }
    """.trimIndent()

    private val flights = """
        {
          "trip":"QXA → QXB · 14 May · 2 adults · One way",
          "note":"The connecting flight costs less. Both fares include a carry-on.",
          "relaxed_filters":["Departure before 9 AM"],
          "follow_ups":["Compare checked bag costs","Look for an earlier flight"],
          "flights":[
            {
              "airline":"Example Air","flight_number":"EA 18","origin":"QXA","destination":"QXB",
              "depart_time":"08:15","arrive_time":"13:30","duration":"5h 15m","price":286,"was":324,
              "stop_summary":"1 stop · QXC","cabin":"Economy","fare_tier":"Saver","badge":"Lowest fare",
              "carry_on":"One small bag included","checked_bag":"USD 38 for the first bag",
              "change_rule":"USD 65 plus any fare difference","refund_rule":"Nonrefundable",
              "segments":[
                {"airline":"Example Air","flight_number":"EA 18","origin":"QXA","destination":"QXC",
                 "depart_time":"08:15","arrive_time":"10:10","duration":"1h 55m","layover":"55 min connection at QXC"},
                {"airline":"Example Air","flight_number":"EA 24","origin":"QXC","destination":"QXB",
                 "depart_time":"11:05","arrive_time":"13:30","duration":"2h 25m"}
              ],
              "why":["Lowest fare before bags"],"caution":["Short connection between terminals"],
              "url":"https://example.com/f/18"
            },
            {
              "airline":"Fable Wings","flight_number":"FW 62","from":"QXA","to":"QXB",
              "depart":"09:40","arrive":"13:10","duration":"3h 30m","stops":0,
              "cabin":"Economy","fare_tier":"Standard","price":328,"badge":"Fastest",
              "carry_on":"One carry-on and a personal item","checked_bag":"One bag included",
              "change_rule":"Only the fare difference","refund_rule":"Travel credit before departure",
              "url":"https://example.com/f/62","why":["No connection","Includes a checked bag"]
            },
            {
              "airline":"Example Air","flight_number":"EA 89","origin":"QXA","destination":"QXB",
              "depart_time":"15:30","arrive_time":"19:15","duration":"3h 45m","stops":0,"price":370,
              "cabin":"Economy","fare_tier":"Flex","carry_on":"One bag included","checked_bag":"Two bags included",
              "change_rule":"No fee before departure","refund_rule":"Refundable until departure",
              "url":"https://example.com/f/89"
            }
          ]
        }
    """.trimIndent()

    private val hotels = """
        {
          "location":"Paper Lantern Quay","check_in":"14 May","check_out":"17 May","guests":"2 adults",
          "note":"Stay totals include the quoted fees. Only two stays offer free cancellation.",
          "follow_ups":["Compare quiet rooms","Which is nearest the ferry?"],
          "hotels":[
            {
              "name":"Lark & Lantern","neighborhood":"Upper Quay","address":"Lantern Walk · Upper Quay",
              "lat":0.018,"lng":0.012,"distance":"6 min walk to the ferry","stars":4,"rating":9.4,"reviews":142,
              "price_per_night":148,"was":172,"total_price":486,
              "badge":"Guest favorite","cancellation":"Free cancellation until 10 May",
              "breakfast":"Breakfast included","amenities":["Courtyard","Wi-Fi","Late check-in"],
              "why":["Quiet rooms face the garden"],"caution":["No elevator in the annex"],
              "image":"https://example.com/art/lark/facade",
              "images":["https://example.com/art/lark/room","https://example.com/art/lark/terrace"],
              "url":"https://example.com/h/lark"
            },
            {
              "name":"Cinder House","area":"Lantern Steps","address":"Kite Arcade · Lantern Steps",
              "lat":0.012,"lng":0.006,"distance":"12 min walk to the ferry","stars":3,"rating":4.2,"reviews":73,
              "price_per_night":116,"total_price":392,"cancellation":"Nonrefundable",
              "breakfast":"Breakfast costs extra","amenities":["Kitchenette","Laundry","Wi-Fi"],
              "image":"https://example.com/art/cinder/facade",
              "images":["https://example.com/art/cinder/room"],"url":"https://example.com/h/cinder"
            },
            {
              "name":"Marigold Landing","area":"Lower Quay","address":"Paper Pier · Lower Quay",
              "lat":0.009,"lng":0.015,"distance":"2 min walk to the ferry","stars":4,"rating":4.6,"reviews":84,
              "price_per_night":162,"total_price":511,"cancellation":"Free cancellation until 12 May",
              "amenities":["Pool","Bicycle storage","Terrace"],"breakfast":"Breakfast included",
              "image":"https://example.com/art/marigold/facade",
              "images":["https://example.com/art/marigold/terrace"],"url":"https://example.com/h/marigold"
            }
          ]
        }
    """.trimIndent()

    private val orders = listOf(
        """
        {
          "store":"Example Outfitters","currency":"USD","arrives":"In 3 days",
          "items":[{"title":"Pebble 18 L day pack","qty":1,"price":68,
                    "options":[{"name":"Color","value":"Spruce"},{"name":"Fit","value":"Regular"}]},
                   {"title":"Reflective zip pull","qty":2,"price":8,"detail":"Copper pair"}],
          "charges":[{"label":"Shipping","amount":6},{"label":"Discount","amount":-4},
                     {"label":"Tax","amount":5.46}],"total":83.46
        }
        """.trimIndent(),
        """
        {"store":"Little Summit Supply","items":[{"title":"Foldable rain cover","qty":1,"price":21}],
         "charges":[{"label":"Shipping","amount":3}],"total":24,"arrives":"In 5 days"}
        """.trimIndent(),
        """
        {"store":"Example Outfitters","items":[{"title":"Canvas organizer","qty":1,"price":17}],"total":17}
        """.trimIndent(),
    )

    val orderNames = listOf("Day pack", "Rain cover", "Expired quote", "Provider approval")

    // /orders opens the provider rehearsal. It can never leave the sample workspace.
    fun sampleCall(route: String, id: String, order: Int = if (route == ComparisonRoutes.ORDERS) 3 else 0): org.json.JSONObject {
        val (name, args) = when (route) {
            ComparisonRoutes.SHOPPING -> "show_products" to products
            ComparisonRoutes.FLIGHTS -> "show_flights" to flights
            ComparisonRoutes.HOTELS -> "show_hotels" to hotels
            ComparisonRoutes.ORDERS -> "order_card" to if (order == 3) org.json.JSONObject(orders.first())
                .put("approve_url", "https://app.link.com/activity/approve/fictional_demo").toString()
                else orders[order]
            else -> error("No comparison for this route")
        }
        return org.json.JSONObject().put("id", id).put("name", name).put("argsText", args)
    }

    fun card(route: String, now: Long, order: Int = 0): ComparisonCard {
        val call = sampleCall(route, "card-$order", order)
        val age = if (route == ComparisonRoutes.ORDERS && order == 2) 90_000_000L else 120_000L
        return checkNotNull(parseComparisonCard("assistant", "example-$route", call, now - age, "done"))
    }
}
