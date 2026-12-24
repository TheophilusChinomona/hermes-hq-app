package com.hqbot.android

/** An immutable 17×17 sprite. Consume the shared seed sequence in order even for
 * retired choices so that the same Bot keeps its outline across HQ clients. */
internal class PixelFace(seed: Int, bodies: List<IntArray>) {
    enum class Paint { Edge, Body, Light, Shade, Belly, Eye }
    data class Spot(val column: Int, val row: Int, val paint: Paint)
    val spots: List<Spot>
    val lift: Int
    init {
        val grid = Array(17) { BooleanArray(17) }
        val random = RandomSequence(seed)
        fun put(y: Int, distance: Int) {
            if (y in 0..16 && distance in 0..8) {
                grid[y][8 - distance] = true
                grid[y][8 + distance] = true
            }
        }
        val body = bodies[random.index(bodies.size)]
        body.forEachIndexed { i, radius -> for (x in 0..radius) put(5 + i, x) }
        val width = body[1]
        val reach = body[4]
        val feet = body.last()
        val bottom = 4 + body.size
        when (random.index(5)) {
            0 -> { put(4, 0); put(3, 0); put(2, 0); put(2, 1) }
            1 -> { put(4, 2); put(3, 3); put(2, 3) }
            2 -> { put(4, width); put(4, width - 1); put(3, width) }
            3 -> for (y in 3..4) { put(y, width - 1); put(y, width - 2) }
        }
        when (random.index(4)) {
            0 -> { put(9, reach + 1); put(9, reach + 2) }
            1 -> { put(9, reach + 1); put(8, reach + 2); put(7, reach + 2) }
            2 -> { put(9, reach + 1); put(10, reach + 2) }
        }
        when (random.index(4)) {
            0 -> { put(bottom + 1, 1); put(bottom + 2, 1); put(bottom + 2, 2) }
            1 -> for (x in 0..feet step 2) put(bottom + 1, x)
            2 -> { put(bottom + 1, 0); put(bottom + 1, 2); put(bottom + 1, feet); put(bottom + 2, feet) }
            3 -> { put(bottom + 1, 2); put(bottom + 1, 1) }
        }
        repeat(2) { random.next() }
        val belly = random.next() < .5
        fun at(y: Int, x: Int) = y in 0..16 && x in 0..16 && grid[y][x]
        val occupied = grid.indices.filter { grid[it].any { b -> b } }
        lift = (16 - occupied.first() - occupied.last()) * 24
        spots = buildList {
            for (y in -1..17) for (x in -1..17) {
                if (!at(y, x)) {
                    if ((y - 1..y + 1).any { cy -> (x - 1..x + 1).any { cx -> at(cy, cx) } })
                        add(Spot(x, y, Paint.Edge))
                    continue
                }
                add(Spot(x, y, Paint.Body))
                val left = at(y, x - 1)
                val right = at(y, x + 1)
                val up = at(y - 1, x)
                val down = at(y + 1, x)
                if (left && right || up && down && (left || right)) {
                    when {
                        !up && down || !left && x < 8 && up -> add(Spot(x, y, Paint.Light))
                        !down && up || !right && x > 8 -> add(Spot(x, y, Paint.Shade))
                        belly && y in 10 until bottom && x in 7..9 -> add(Spot(x, y, Paint.Belly))
                    }
                }
            }
            add(Spot(6, 7, Paint.Eye))
            add(Spot(10, 7, Paint.Eye))
        }
    }
}
