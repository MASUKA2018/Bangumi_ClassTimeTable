package com.bangumi.classtimetable

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

class WidgetPlanTest {
    private val tokyo = ZoneId.of("Asia/Tokyo")
    private fun at(text: String) = Instant.parse(text).toEpochMilli()
    private val noon = at("2026-12-20T03:00:00Z") // Sunday 12:00 in Tokyo
    private val hour = 3_600_000L
    private fun show(id: Int, watched: Int = 0, aired: Int = 0, airedAt: Long = 0, vararg next: Airing) =
        WidgetShow(id, "Show $id", null, watched, aired, airedAt, next.toList())
    private fun plan(now: Long, vararg shows: WidgetShow, ticks: List<WidgetTick> = emptyList(), cutoff: Int = 4) =
        WidgetPlanner.plan(shows.toList(), ticks.associateBy { it.id }, now, tokyo, cutoff)

    @Test fun anEpisodeMovesFromComingToReadyWithoutTheApp() {
        val show = show(1, 7, 7, noon - 168 * hour, Airing(noon + hour, 8, 8), Airing(noon + 169 * hour, 9, 9))
        val before = plan(noon, show)
        assertEquals(listOf(8), before.coming.map { it.airing.ep })
        assertTrue(before.ready.isEmpty())
        assertEquals(noon + hour, before.redrawAt)
        val after = plan(noon + hour, show)
        assertEquals(listOf(9), after.coming.map { it.airing.ep })
        assertEquals(listOf(8 to 1), after.ready.map { it.aired to it.left })
        assertEquals(noon + hour, after.ready[0].airedAt)
    }

    @Test fun nightsBelongToThePreviousDay() {
        val night = at("2026-12-20T16:30:00Z") // Monday 01:30
        assertEquals("25:30", WidgetPlanner.clock(night, tokyo, 4))
        assertEquals("01:30", WidgetPlanner.clock(night, tokyo, 0))
        assertEquals(WidgetPlanner.day(noon, tokyo, 4), WidgetPlanner.day(night, tokyo, 4))
        assertFalse(WidgetPlanner.day(noon, tokyo, 0) == WidgetPlanner.day(night, tokyo, 0))
        assertEquals(at("2026-12-20T19:00:00Z"), WidgetPlanner.dayEnd(noon, tokyo, 4))
        assertEquals(at("2026-12-20T19:00:00Z"), plan(noon, show(1, 0, 3, noon)).redrawAt)
    }

    @Test fun showsWithoutATimeStayForTheirDayAndNeverCountAsAired() {
        val show = show(1, 3, 3, 0, Airing(noon, 0, 0, dayOnly = true), Airing(noon + 168 * hour, 0, 0, dayOnly = true))
        val today = plan(noon + 9 * hour, show, show(2, 0, 0, 0, Airing(noon + 10 * hour, 1, 1)))
        assertEquals(listOf(2, 1), today.coming.map { it.show.id })
        assertEquals(noon, today.coming[1].airing.at)
        assertTrue(today.ready.isEmpty())
        assertEquals(noon + 168 * hour, plan(noon + 24 * hour, show).coming.single().airing.at)
    }

    @Test fun aBatchCountsEveryEpisode() {
        val row = plan(noon, show(1, 0, 0, 0, Airing(noon, 1, 8))).ready.single()
        assertEquals(8, row.left)
    }

    @Test fun tapsCountAtOnceAndFinishedRowsSinkAfterAMoment() {
        val a = show(1, 7, 8, noon - hour)
        val b = show(2, 1, 3, noon - 2 * hour)
        val tick = WidgetPlanner.tick(a, null, 8, noon)!!
        assertEquals(WidgetTick(1, 7, 8, noon), tick)
        val just = plan(noon, a, b, ticks = listOf(tick))
        assertEquals(listOf(1 to true, 2 to false), just.ready.map { it.show.id to it.done })
        assertEquals(2, just.unwatched)
        assertEquals(listOf(2, 1), plan(noon + WidgetPlanner.LINGER, a, b, ticks = listOf(tick)).ready.map { it.show.id })
        // Gone the next day, though the app may not have saved it yet.
        assertEquals(listOf(2), plan(noon + 24 * hour, a, b, ticks = listOf(tick)).ready.map { it.show.id })
    }

    @Test fun onlyAFinishedRowAsksToBeDrawnAgainSoon() {
        val a = show(1, 7, 8, noon - hour)
        val b = show(2, 1, 3, noon - 2 * hour)
        val dayEnd = WidgetPlanner.dayEnd(noon, tokyo, 4)
        val finished = listOf(WidgetTick(1, 7, 8, noon))
        assertEquals(noon + WidgetPlanner.LINGER, plan(noon, a, b, ticks = finished).redrawAt)
        // The last moment before it sinks still asks for a later one, or the widget would draw without end.
        val last = noon + WidgetPlanner.LINGER - 1
        assertTrue(plan(last, a, b, ticks = finished).redrawAt > last)
        assertEquals(dayEnd, plan(noon + WidgetPlanner.LINGER, a, b, ticks = finished).redrawAt)
        assertEquals(dayEnd, plan(noon, a, b, ticks = listOf(WidgetTick(2, 1, 2, noon))).redrawAt)
        // Two finished one after the other: the first one sinks first.
        val both = finished + WidgetTick(2, 1, 3, noon + 1_000)
        assertEquals(noon + WidgetPlanner.LINGER, plan(noon + 1_000, a, b, ticks = both).redrawAt)
        assertEquals(noon + 1_000 + WidgetPlanner.LINGER, plan(noon + WidgetPlanner.LINGER, a, b, ticks = both).redrawAt)
    }

    @Test fun aSecondTapTakesTheFirstBackAndRepeatsChangeNothing() {
        val show = show(1, 5, 8)
        val first = WidgetPlanner.tick(show, null, 6, noon)
        assertEquals(first, WidgetPlanner.tick(show, first, 6, noon))
        assertNull(WidgetPlanner.tick(show, first, 5, noon))
        val third = WidgetPlanner.tick(show, WidgetPlanner.tick(show, first, 7, noon), 8, noon)
        assertEquals(WidgetTick(1, 5, 8, noon), third)
        assertEquals(7, WidgetPlanner.tick(show, third, 7, noon)?.to)
    }

    @Test fun whatTheAppAlreadyKnowsWins() {
        val tick = WidgetTick(1, 7, 8, noon)
        assertTrue(plan(noon, show(1, 8, 8), ticks = listOf(tick)).ready.isEmpty())
        assertEquals(1, plan(noon, show(1, 8, 9), ticks = listOf(tick)).ready.single().left)
    }

    @Test fun onlySavedTapsAreForgotten() {
        val ticks = listOf(WidgetTick(1, 7, 8), WidgetTick(2, 1, 3), WidgetTick(3, 0, 1)).associateBy { it.id }
        val rest = WidgetPlanner.settle(ticks, listOf(WidgetTick(1, 7, 8), WidgetTick(2, 1, 2), WidgetTick(9, 0, 1)))
        assertEquals(listOf(WidgetTick(2, 2, 3), WidgetTick(3, 0, 1)), rest.values.toList())
    }

    @Test fun inexactAlarmsCloseInWithoutPassingTheMoment() {
        assertEquals(noon + hour, WidgetPlanner.wakeAt(noon, noon + hour, exact = true))
        var now = noon
        var wakes = 0
        while (noon + hour - now > 10_000) {
            val alarm = WidgetPlanner.wakeAt(now, noon + hour, exact = false)
            now = alarm + (alarm - now) * 3 / 4 // As late as Android may deliver it.
            assertTrue(now <= noon + hour)
            wakes++
        }
        assertTrue(wakes < 15)
        assertTrue(WidgetPlanner.wakeAt(noon, noon - hour, exact = true) > noon)
    }

    @Test fun asksForTheAppAfterAWeek() {
        assertFalse(WidgetPlanner.stale(noon - 6 * 24 * hour, noon))
        assertTrue(WidgetPlanner.stale(noon - 8 * 24 * hour, noon))
        assertTrue(WidgetPlanner.stale(noon + 48 * hour, noon))
    }
}
