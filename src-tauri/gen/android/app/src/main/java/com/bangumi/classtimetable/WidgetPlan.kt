package com.bangumi.classtimetable

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/** One release of episodes [ep]..[end]; [dayOnly] when only its date is known. */
internal data class Airing(val at: Long, val ep: Int, val end: Int, val dayOnly: Boolean = false)

/** A show the user is watching, as the app last saved it. */
internal data class WidgetShow(
    val id: Int, val title: String, val cover: String?,
    val watched: Int, val aired: Int, val airedAt: Long, val next: List<Airing>,
)

/** Episodes marked on the widget which the app has not saved yet. */
internal data class WidgetTick(val id: Int, val from: Int, val to: Int, val at: Long = 0)

/** Something to watch now. [done] once a tap today finished it; it [sank] when that was a moment ago. */
internal data class ReadyRow(
    val show: WidgetShow, val watched: Int, val aired: Int, val airedAt: Long,
    val done: Boolean = false, val sank: Boolean = false,
) {
    val left get() = aired - watched
}

internal data class ComingRow(val show: WidgetShow, val airing: Airing)

/** [redrawAt] is always later than the moment of the plan. */
internal class WidgetPlan(val ready: List<ReadyRow>, val coming: List<ComingRow>, val redrawAt: Long) {
    val unwatched get() = ready.sumOf { it.left }
}

/** Turns the saved schedule into what matters at one moment. No Android classes, so it runs in unit tests. */
internal object WidgetPlanner {
    /** After this long the app should be opened once; its reminders are planned a week ahead too. */
    private const val STALE = 7 * 86_400_000L

    /** A finished row keeps its place this long, so a wrong tap can be taken back on the spot. */
    const val LINGER = 4_000L

    /** The date by which the app counts: before [cutoff] o'clock it is still the previous day. */
    fun day(at: Long, zone: ZoneId, cutoff: Int): LocalDate =
        Instant.ofEpochMilli(at).minus(cutoff.toLong(), ChronoUnit.HOURS).atZone(zone).toLocalDate()

    fun dayEnd(now: Long, zone: ZoneId, cutoff: Int): Long =
        day(now, zone, cutoff).plusDays(1).atStartOfDay(zone).toInstant().plus(cutoff.toLong(), ChronoUnit.HOURS).toEpochMilli()

    /** 25:30 for half past one at night, as everywhere in the app. */
    fun clock(at: Long, zone: ZoneId, cutoff: Int): String {
        val time = Instant.ofEpochMilli(at).atZone(zone)
        return "%02d:%02d".format(if (time.hour < cutoff) time.hour + 24 else time.hour, time.minute)
    }

    fun stale(made: Long, now: Long) = now - made !in -86_400_000L..STALE

    fun plan(shows: List<WidgetShow>, ticks: Map<Int, WidgetTick>, now: Long, zone: ZoneId, cutoff: Int): WidgetPlan {
        val today = day(now, zone, cutoff)
        val ready = mutableListOf<ReadyRow>()
        val coming = mutableListOf<ComingRow>()
        for (show in shows) {
            val out = show.next.filter { !it.dayOnly && it.at <= now }
            val aired = maxOf(show.aired, out.maxOfOrNull { it.end } ?: 0)
            val airedAt = out.maxOfOrNull { it.at } ?: show.airedAt
            val tick = ticks[show.id]?.takeIf { it.to > show.watched }
            val watched = minOf(tick?.to ?: show.watched, aired)
            if (aired > watched) {
                ready += ReadyRow(show, watched, aired, airedAt)
            } else if (tick != null && day(tick.at, zone, cutoff) == today) {
                ready += ReadyRow(show, watched, aired, airedAt, done = true, sank = now - tick.at !in 0 until LINGER)
            }
            show.next.firstOrNull { if (it.dayOnly) !day(it.at, zone, cutoff).isBefore(today) else it.at > now }
                ?.let { coming += ComingRow(show, it) }
        }
        // What came out last is on top, finished rows at the end.
        ready.sortWith(compareBy<ReadyRow> { it.sank }.thenByDescending { it.airedAt }.thenBy { it.show.id })
        coming.sortWith(compareBy<ComingRow> { day(it.airing.at, zone, cutoff) }.thenBy { it.airing.dayOnly }.thenBy { it.airing.at }.thenBy { it.show.id })
        val next = coming.filter { !it.airing.dayOnly }.minOfOrNull { it.airing.at }
        val sinks = ready.filter { it.done && !it.sank }.minOfOrNull { ticks.getValue(it.show.id).at + LINGER }
        return WidgetPlan(ready, coming, listOfNotNull(dayEnd(now, zone, cutoff), next, sinks).min())
    }

    /**
     * When to wake for something at [target]. Without permission for exact
     * alarms Android may be late by three quarters of the wait, so the widget
     * closes in by halves instead of letting the countdown run below zero.
     */
    fun wakeAt(now: Long, target: Long, exact: Boolean): Long {
        val wait = target - now
        return if (exact || wait <= 10_000) maxOf(target, now + 1_000) else now + wait / 2
    }

    /** The tap after marking [show] up to [to] episodes, or null when it takes the pending one back. */
    fun tick(show: WidgetShow, pending: WidgetTick?, to: Int, now: Long): WidgetTick? {
        val from = pending?.from ?: show.watched
        return if (to <= from) null else WidgetTick(show.id, from, to, now)
    }

    /** What still waits after the app has saved [saved]: taps made meanwhile stay. */
    fun settle(ticks: Map<Int, WidgetTick>, saved: List<WidgetTick>): Map<Int, WidgetTick> {
        val rest = ticks.toMutableMap()
        for (done in saved) {
            val tick = rest[done.id] ?: continue
            if (tick.to <= done.to) rest.remove(done.id) else rest[done.id] = tick.copy(from = maxOf(tick.from, done.to))
        }
        return rest
    }

    /** Rows that fit in [height] dp, at least one. */
    fun rows(height: Float, row: Float) = maxOf(1, (height / row).toInt())
}
