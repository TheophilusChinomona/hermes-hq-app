package com.hqbot.android.memorecorder

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.*
import org.junit.Test

class MemoTakeTest {
    @Test fun waveHasDesktopPcmHeaderAndOnlyTheSamplesActuallyRead() {
        val take = MemoTake(demo = false)
        val source = shortArrayOf(Short.MIN_VALUE, -1, 0, 1, Short.MAX_VALUE, 456)
        take.append(source, 5)
        source.fill(0)
        val wav = take.wave()
        val header = ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN)
        fun tag(offset: Int, length: Int) = String(wav, offset, length, Charsets.US_ASCII)
        assertEquals(54, wav.size)
        assertEquals("RIFF", tag(0, 4))
        assertEquals(wav.size - 8, header.getInt(4))
        assertEquals("WAVEfmt ", tag(8, 8))
        assertEquals(16, header.getInt(16))
        assertEquals(1, header.getShort(20).toInt())
        assertEquals(1, header.getShort(22).toInt())
        assertEquals(16_000, header.getInt(24))
        assertEquals(32_000, header.getInt(28))
        assertEquals(2, header.getShort(32).toInt())
        assertEquals(16, header.getShort(34).toInt())
        assertEquals("data", tag(36, 4))
        assertEquals(10, header.getInt(40))
        assertArrayEquals(
            byteArrayOf(0, -128, -1, -1, 0, 0, 1, 0, -1, 127),
            wav.copyOfRange(44, wav.size)
        )
    }

    @Test fun previewAndWaveAgreeAcrossPartialBlocksAndAfterSeeking() {
        val take = MemoTake(false)
        val original = ShortArray(METER_FRAMES * 3 + 17) { (it - 2_000).toShort() }
        for (start in original.indices step 317) {
            val input = original.copyOfRange(start, minOf(original.size, start + 317))
            take.append(input, input.size)
        }
        val start = METER_FRAMES - 4
        val scratch = ShortArray(2 * METER_FRAMES + 50)
        val n = take.read(start, scratch)
        assertEquals(original.size - start, n)
        assertArrayEquals(original.copyOfRange(start, original.size), scratch.copyOf(n))
        assertEquals(0, take.read(original.size, scratch))
        scratch.fill(0)
        val wav = take.wave()
        ByteBuffer.wrap(wav, 44, wav.size - 44).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
            .get(scratch, 0, 3)
        assertArrayEquals(original.copyOf(3), scratch.copyOf(3))
        val decoded = ShortArray(original.size)
        ByteBuffer.wrap(wav, 44, wav.size - 44).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(decoded)
        assertArrayEquals(original, decoded)
    }

    @Test fun exactEightMiBLimitIncludesHeaderAndTrimsTheLastBlock() {
        val take = MemoTake(false)
        assertEquals(4_194_282, take.limit)
        val samples = ShortArray(16_000) { 4321 }
        repeat(take.limit / samples.size + 1) { take.append(samples, samples.size) }
        take.append(shortArrayOf(111), 1)
        assertEquals(take.limit, take.frames)
        val bytes = take.wave()
        val wave = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals(8 * 1024 * 1024, bytes.size)
        assertEquals(bytes.size - 8, wave.getInt(4))
        assertEquals(bytes.size - 44, wave.getInt(40))
        assertEquals(4321, wave.getShort(bytes.size - 2).toInt())
        assertEquals(48, take.peaks().size)
        assertTrue(take.live().size <= 112)
    }

    @Test fun emptyAndClearedTakesCannotBeHandedOffOrReadBack() {
        val take = MemoTake(false)
        assertTrue(runCatching { take.wave() }.isFailure)
        assertTrue(runCatching { take.append(shortArrayOf(1), 2) }.isFailure)
        take.append(shortArrayOf(8, 9), 2)
        take.clear()
        take.clear()
        assertEquals(0, take.frames)
        assertEquals(0, take.read(0, ShortArray(4)))
        assertTrue(take.live().isEmpty())
        assertTrue(runCatching { take.wave() }.isFailure)
        take.append(shortArrayOf(7), 1)
        assertEquals(46, take.wave().size)
    }

    @Test fun demoHasIllustrativePeaksAndAValidShortEntirelySilentPayload() {
        val demo = MemoTake(true)
        demo.advanceDemo(799)
        demo.advanceDemo(Int.MAX_VALUE)
        assertEquals(12 * 16_000, demo.frames)
        assertTrue(demo.peaks().distinct().size > 10)
        assertTrue(runCatching { demo.append(shortArrayOf(9), 1) }.isFailure)
        assertTrue(runCatching { demo.read(0, ShortArray(1)) }.isFailure)
        val wav = demo.wave()
        assertEquals(44 + 12 * 32_000, wav.size)
        assertEquals("RIFF", String(wav, 0, 4, Charsets.US_ASCII))
        assertEquals("WAVE", String(wav, 8, 4, Charsets.US_ASCII))
        assertEquals(12 * 32_000, ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN).getInt(40))
        assertTrue((44 until wav.size).all { wav[it] == 0.toByte() })
    }

    @Test fun meterUsesDecibelsPerTenthOfASecondIncludingAPartialTail() {
        val take = MemoTake(false)
        take.append(ShortArray(1_600), 1_600)
        take.append(ShortArray(1_600) { 3277 }, 1_600)
        take.append(shortArrayOf(Short.MIN_VALUE), 1)
        val live = take.live()
        assertEquals(3, live.size)
        assertEquals(0f, live.first(), 0f)
        assertEquals(0.6f, live[1], 0.001f)
        assertEquals(1f, live.last(), 0f)
        assertEquals(0f, memoLiveHeight(0.18f), 0.001f)
        assertEquals(1f, memoLiveHeight(0.86f), 0.001f)
        assertTrue(memoLiveHeight(0.5f) in 0.5f..0.6f)
    }

    @Test fun mobilePeaksStretchShortTakesAndKeepBriefSpikes() {
        assertEquals(List(48) { 0f }, memoPeaks(emptyList()))
        assertEquals(List(48) { 0.346f }, memoPeaks(listOf(0.3458f)))
        val peaks = memoPeaks(List(960) { if (it == 19 || it == 959) 1f else 0f })
        assertEquals(1f, peaks.first(), 0f)
        assertEquals(1f, peaks.last(), 0f)
        assertEquals(2, peaks.count { it > 0 })
    }

    @Test fun reviewBarsUseResponsivePeakSamplingAndTheMobileQuietFloor() {
        assertEquals(emptyList<Float>(), memoBars(listOf(1f), 0))
        assertEquals(List(4) { 0.18f }, memoBars(emptyList(), 4))
        assertEquals(List(40) { 0.12f }, memoBars(List(48) { 0f }, 100))
        val bars = memoBars(listOf(0f, 0.4f, 0.9f, 0.1f, 0f), 3)
        assertEquals(3, bars.size)
        assertEquals(1f, bars[1], 0f)
        assertTrue(bars[0] > bars[2])
        assertTrue(bars.all { it in 0.12f..1f })
        val loud = memoBars(listOf(0.8f, 0.9f, 1f), 3)
        assertTrue(loud[0] < loud[1] && loud[1] < loud[2])
    }

    @Test fun clockAndSpeedFollowTheMobileReference() {
        assertEquals("0:00", memoClock(-1))
        assertEquals("0:59", memoClock(60 * MEMO_RATE - 1))
        assertEquals("1:00", memoClock(60 * MEMO_RATE - 1, total = true))
        assertEquals("4:22", memoClock(MEMO_FRAMES))
        val first = MemoSpeed.Normal
        assertEquals(listOf("1×", "1.5×", "2×", "0.75×"), MemoSpeed.entries.map { it.label })
        assertEquals(listOf(1f, 1.5f, 2f, .75f), MemoSpeed.entries.map { it.rate })
        assertEquals(MemoSpeed.Slower, first.next().next().next())
        assertEquals(first, MemoSpeed.Slower.next())
    }
}
