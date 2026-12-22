package com.bangumi.classtimetable

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/** The schedule the app left for the widgets, and the taps waiting for the app. */
internal class WidgetStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("btt_widget", Context.MODE_PRIVATE)

    val snapshot: JSONObject?
        get() = prefs.getString("snapshot", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    val made get() = prefs.getLong("made", 0)

    val ticks: Map<Int, WidgetTick>
        get() = runCatching { ticks(prefs.getString("ticks", "[]")!!) }.getOrDefault(emptyList()).associateBy { it.id }

    /** Keeps [snapshot], forgets taps the app has saved and returns those it still has to save. */
    fun publish(snapshot: String, settled: String): List<WidgetTick> = synchronized(lock) {
        JSONObject(snapshot) // Never replaces a good schedule with something unreadable.
        val rest = WidgetPlanner.settle(ticks, ticks(settled))
        prefs.edit().putString("snapshot", snapshot).putLong("made", System.currentTimeMillis()).apply()
        save(rest)
        rest.values.toList()
    }

    fun tick(show: WidgetShow, to: Int) = synchronized(lock) {
        val ticks = ticks
        val next = WidgetPlanner.tick(show, ticks[show.id], to, System.currentTimeMillis())
        save(if (next == null) ticks - show.id else ticks + (show.id to next))
    }

    fun page(id: Int) = prefs.getInt("page.$id", 0)
    fun turn(id: Int, page: Int) = prefs.edit().putInt("page.$id", page).apply()
    fun forget(ids: IntArray) = prefs.edit().apply { ids.forEach { remove("page.$it") } }.apply()

    /** Written at once, as the process may be gone right after a tap. */
    private fun save(ticks: Map<Int, WidgetTick>) {
        val saved = JSONArray(ticks.values.map { JSONObject().put("id", it.id).put("from", it.from).put("to", it.to).put("at", it.at) })
        prefs.edit().putString("ticks", saved.toString()).commit()
    }

    private companion object {
        val lock = Any()
        fun ticks(json: String): List<WidgetTick> = JSONArray(json).objects().map {
            WidgetTick(it.getInt("id"), it.getInt("from"), it.getInt("to"), it.optLong("at"))
        }
    }
}

private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).map { getJSONObject(it) }

private fun JSONObject.shows(): List<WidgetShow> = optJSONArray("shows").objects().map { show ->
    WidgetShow(
        show.getInt("id"), show.optString("title"), show.optString("cover").ifEmpty { null },
        show.optInt("watched"), show.optInt("aired"), show.optLong("airedAt"),
        show.optJSONArray("next").objects().map {
            Airing(it.getLong("t"), it.optInt("ep"), it.optInt("end"), it.optBoolean("day"))
        },
    )
}

/** 追番提醒: the next episode with a countdown, and what is left to watch. */
class ReminderWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) { drawAll(context) }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
        drawAll(context)
    }

    override fun onDeleted(context: Context, ids: IntArray) = WidgetStore(context).forget(ids)

    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action?.substringBefore('/')) {
            TICK -> {
                val store = WidgetStore(context)
                val show = store.snapshot?.shows()?.firstOrNull { it.id == intent.getIntExtra(SHOW, 0) } ?: return
                store.tick(show, intent.getIntExtra(TO, 0))
                drawAll(context)
            }
            PAGE -> {
                WidgetStore(context).turn(intent.getIntExtra(WIDGET, 0), intent.getIntExtra(TO, 0))
                drawAll(context)
            }
            DRAW, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED -> drawAll(context)
            else -> super.onReceive(context, intent)
        }
    }

    companion object {
        private const val DRAW = "draw"
        private const val TICK = "tick"
        private const val PAGE = "page"
        private const val SHOW = "show"
        private const val TO = "to"
        private const val WIDGET = "widget"

        /** Two updates about 10 ms apart make HyperOS stop the countdown for good. */
        private const val GAP = 150L

        private val main = Handler(Looper.getMainLooper())
        /** Marks the one drawing that waits in [main]. */
        private val waiting = Any()
        private var drawnAt = -GAP

        /** Extra of the intent which opens the app at a show. */
        const val OPEN_SHOW = "btt.widget.show"

        private fun ids(context: Context): IntArray =
            AppWidgetManager.getInstance(context)?.getAppWidgetIds(ComponentName(context, ReminderWidget::class.java)) ?: IntArray(0)

        /** Shows what is saved now, and plans the next drawing. */
        fun drawAll(context: Context) {
            if (Looper.myLooper() != main.looper) {
                main.post { drawAll(context) }
                return
            }
            main.removeCallbacksAndMessages(waiting)
            val early = drawnAt + GAP - SystemClock.uptimeMillis()
            if (early > 0) return drawIn(context, early)
            val ids = ids(context)
            if (ids.isEmpty()) return
            val manager = AppWidgetManager.getInstance(context)
            val now = System.currentTimeMillis()
            val face = WidgetFace(context, WidgetStore(context), now)
            for (id in ids) manager.updateAppWidget(id, face.draw(id, manager.getAppWidgetOptions(id)))
            drawnAt = SystemClock.uptimeMillis()
            val next = face.redrawAt ?: return
            // Alarms less than five seconds ahead come late, and the countdown would run below zero.
            if (next - now > 7_000) drawAt(context, now, next) else drawIn(context, next - now + 20)
        }

        /**
         * Never holds the broadcast (goAsync) for this: Android hands an app one
         * broadcast at a time, so every tap made meanwhile would have to wait.
         * The alarm is a spare for when the process has been frozen or is gone.
         */
        private fun drawIn(context: Context, wait: Long) {
            main.postAtTime({ drawAll(context) }, waiting, SystemClock.uptimeMillis() + wait)
            val now = System.currentTimeMillis()
            drawAt(context, now, now + wait + 3_000)
        }

        /** Does not wake a sleeping phone: the alarm is delivered once the screen is used again. */
        private fun drawAt(context: Context, now: Long, target: Long) {
            val alarms = context.getSystemService(AlarmManager::class.java) ?: return
            val exact = Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()
            val at = WidgetPlanner.wakeAt(now, target, exact)
            val draw = broadcast(context, DRAW)
            if (exact) alarms.setExact(AlarmManager.RTC, at, draw) else alarms.set(AlarmManager.RTC, at, draw)
        }

        /** [action] tells the intents apart; Android ignores extras for that. */
        private fun broadcast(context: Context, action: String, extras: Intent.() -> Unit = {}): PendingIntent =
            PendingIntent.getBroadcast(
                context, 0,
                Intent(context, ReminderWidget::class.java).setAction(action).addFlags(Intent.FLAG_RECEIVER_FOREGROUND).apply(extras),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

        internal fun tick(context: Context, show: Int, to: Int) =
            broadcast(context, "$TICK/$show/$to") { putExtra(SHOW, show).putExtra(TO, to) }

        internal fun page(context: Context, widget: Int, to: Int) =
            broadcast(context, "$PAGE/$widget/$to") { putExtra(WIDGET, widget).putExtra(TO, to) }

        /** Opens the app, at [show] unless that is null. */
        internal fun open(context: Context, show: Int?): PendingIntent = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java).setAction("btt.widget/${show ?: ""}")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).apply { if (show != null) putExtra(OPEN_SHOW, show) },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}

private const val DAY = 86_400_000L

/** Draws the widgets as they are at [now]. */
private class WidgetFace(private val context: Context, private val store: WidgetStore, private val now: Long) {
    private val snapshot = store.snapshot
    private val words = snapshot?.optJSONObject("text") ?: JSONObject()
    private val light = colors("light")
    private val dark = colors("dark")
    private val follows = snapshot?.optBoolean("system") == true
    private val zone = snapshot?.optString("zone")?.takeIf { it.isNotEmpty() }
        ?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()
    private val cutoff = snapshot?.optInt("cutoff") ?: 0
    private val today = WidgetPlanner.day(now, zone, cutoff)
    private val plan = snapshot?.let { WidgetPlanner.plan(it.shows(), store.ticks, now, zone, cutoff) }
    private val density = context.resources.displayMetrics.density
    private val scale = context.resources.configuration.fontScale.coerceIn(1f, 2f)
    private val night = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    private val covers = mutableMapOf<String, Bitmap?>()

    val redrawAt get() = plan?.redrawAt

    private fun colors(name: String): Map<String, Int> {
        val saved = snapshot?.optJSONObject(name) ?: return emptyMap()
        return saved.keys().asSequence().associateWith { runCatching { Color.parseColor(saved.getString(it)) }.getOrDefault(Color.GRAY) }
    }

    private fun word(key: String, vararg values: Pair<String, Any>) =
        values.fold(words.optString(key)) { text, (name, value) -> text.replace("{$name}", value.toString()) }

    fun draw(id: Int, options: Bundle): RemoteViews {
        if (plan == null) {
            return RemoteViews(context.packageName, R.layout.widget_waiting).apply {
                setOnClickPendingIntent(android.R.id.background, ReminderWidget.open(context, null))
            }
        }
        if (Build.VERSION.SDK_INT >= 31) {
            @Suppress("DEPRECATION")
            val sizes = options.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES)
            if (!sizes.isNullOrEmpty()) return RemoteViews(sizes.distinct().take(4).associateWith { draw(id, it.width, it.height) })
        }
        fun size(key: String, fallback: Int) = (options.getInt(key).takeIf { it > 0 } ?: fallback).toFloat()
        return RemoteViews(
            draw(id, size(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 320), size(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110)),
            draw(id, size(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250), size(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 180)),
        )
    }

    private fun draw(id: Int, width: Float, height: Float): RemoteViews {
        val root = RemoteViews(context.packageName, R.layout.widget_frame)
        val plan = plan!!
        val ready = plan.ready
        val hero = plan.coming.firstOrNull { !it.airing.dayOnly }
        val narrow = width < 230
        val wide = width >= 520 && height >= 200
        val inside = height - 20
        val bar = maxOf(54f, 42 * scale)
        root.image(R.id.widget_paper, R.drawable.widget_round_20, "bg")
        listOf(R.id.widget_hero, R.id.widget_first, R.id.widget_second).forEach(root::removeAllViews)

        if (ready.isEmpty() && plan.coming.isEmpty()) {
            listOf(R.id.widget_header, R.id.widget_hero, R.id.widget_body).forEach { root.visible(it, false) }
            root.visible(R.id.widget_empty, true)
            root.setTextViewText(R.id.widget_empty, word("empty"))
            root.ink(R.id.widget_empty, "sub")
            root.setOnClickPendingIntent(android.R.id.background, ReminderWidget.open(context, null))
            return root
        }
        root.visible(R.id.widget_empty, false)

        // Two by two cells: one show, large.
        if (narrow && height < 220) {
            listOf(R.id.widget_header, R.id.widget_hero, R.id.widget_second).forEach { root.visible(it, false) }
            root.addView(R.id.widget_first, small(hero, inside))
            return root
        }
        // One cell high: only the next episode, or what came out last.
        if (inside < 28 + bar) {
            listOf(R.id.widget_header, R.id.widget_body).forEach { root.visible(it, false) }
            root.addView(R.id.widget_hero, large(hero, narrow))
            return root
        }

        val stale = WidgetPlanner.stale(store.made, now)
        root.setTextViewText(R.id.widget_title, word("title"))
        root.ink(R.id.widget_title, "fg")
        root.setOnClickPendingIntent(R.id.widget_title, ReminderWidget.open(context, null))

        val head = if (hero != null) bar + 4 else 0f
        root.visible(R.id.widget_hero, hero != null)
        if (hero != null) root.addView(R.id.widget_hero, large(hero, narrow))
        val left = inside - 28 - head - if (wide) 22 else 0
        val rest = plan.coming.filter { it !== hero }
        val fit = WidgetPlanner.rows(left, 40 * scale)
        // Nothing is squeezed in when the first row would not fit.
        root.visible(R.id.widget_body, left >= 34 * scale)
        root.visible(R.id.widget_second, wide)
        val columns = if (wide) listOf(ready.map { row(it, narrow) }, rest.map { row(it, narrow) })
        else listOf(ready.map { row(it, narrow) } + rest.map { row(it, narrow) })
        val pages = columns.maxOf { (it.size + fit - 1) / fit }.coerceAtLeast(1)
        val page = store.page(id).coerceIn(0, pages - 1)
        columns.forEachIndexed { index, rows ->
            val column = if (index == 0) R.id.widget_first else R.id.widget_second
            if (wide) root.addView(column, head(word(if (index == 0) "ready" else "next")))
            val shown = rows.drop(page * fit).take(fit)
            shown.forEach { root.addView(column, it()) }
            repeat(fit - shown.size) { root.addView(column, RemoteViews(context.packageName, R.layout.widget_gap)) }
        }
        val turns = pages > 1 && left >= 34 * scale
        root.visible(R.id.widget_turn, turns)
        // Both do not fit next to each other on two cells.
        root.visible(R.id.widget_title, !(narrow && turns))
        if (turns) {
            root.setTextViewText(R.id.widget_page, "${page + 1}/$pages")
            root.ink(R.id.widget_page, "sub")
            root.arrow(R.id.widget_prev, R.drawable.widget_prev, word("previous"), id, maxOf(page - 1, 0), page > 0)
            root.arrow(R.id.widget_next, R.drawable.widget_next, word("following"), id, minOf(page + 1, pages - 1), page < pages - 1)
        }

        // The date gives way when the title line is full, and the number of episodes to the request to open the app.
        val note = if (stale) word("stale") else "${today.monthValue}/${today.dayOfMonth} ${weekday(today.dayOfWeek.value)}"
        val count = if (plan.unwatched > 0 && !narrow) word("behind", "n" to plan.unwatched) else ""
        val used = 32 + textWidth(word("title"), 14, true) + (if (turns) 96 + textWidth("${page + 1}/$pages", 11) else 0f)
        val fits = used + textWidth(note, 11) + (if (count.isEmpty()) 0f else 12 + textWidth(count, 12, true)) + 4 <= width
        root.setTextViewText(R.id.widget_note, if (stale || fits) note else "")
        root.ink(R.id.widget_note, if (stale) "accent" else "sub")
        root.visible(R.id.widget_count, count.isNotEmpty() && (fits || !stale))
        root.setTextViewText(R.id.widget_count, count)
        root.ink(R.id.widget_count, "accent")
        return root
    }

    /** In dp, for text of [size] sp. */
    private fun textWidth(text: String, size: Int, bold: Boolean = false): Float {
        val paint = Paint().apply {
            textSize = size * context.resources.configuration.fontScale
            typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        }
        return paint.measureText(text)
    }

    private fun RemoteViews.arrow(view: Int, picture: Int, label: String, id: Int, to: Int, active: Boolean) {
        image(view, picture, if (active) "fg" else "card")
        setContentDescription(view, label)
        // At either end the arrow stays on its page instead of opening something behind it.
        setOnClickPendingIntent(view, ReminderWidget.page(context, id, to))
    }

    private fun head(text: String) = RemoteViews(context.packageName, R.layout.widget_head).apply {
        setTextViewText(R.id.head, text)
        ink(R.id.head, "sub")
    }

    private fun large(next: ComingRow?, narrow: Boolean) = RemoteViews(context.packageName, R.layout.widget_hero).apply {
        image(R.id.hero_card, R.drawable.widget_round_12, "card")
        val last = plan!!.ready.firstOrNull()
        val show = next?.show ?: last?.show ?: plan.coming.first().show
        cover(R.id.hero_cover, show.cover, narrow)
        setTextViewText(R.id.hero_title, show.title)
        ink(R.id.hero_title, "fg")
        // Next to the countdown two cells have no room for the time as well.
        val short = next?.takeIf { narrow && it.airing.at - now < DAY }?.let { episode(it.airing) }.orEmpty()
        setTextViewText(R.id.hero_sub, short.ifEmpty { heroLine(next, last, narrow) })
        ink(R.id.hero_sub, "sub")
        countdown(next)
        setOnClickPendingIntent(R.id.hero, ReminderWidget.open(context, show.id))
    }

    private fun small(next: ComingRow?, inside: Float) = RemoteViews(context.packageName, R.layout.widget_small).apply {
        val last = plan!!.ready.firstOrNull()
        val show = next?.show ?: last?.show ?: plan.coming.first().show
        setTextViewText(R.id.hero_label, word(if (next == null && last != null) "ready" else "next"))
        ink(R.id.hero_label, "accent")
        setTextViewText(R.id.hero_title, show.title)
        ink(R.id.hero_title, "fg")
        setInt(R.id.hero_title, "setMaxLines", if (inside >= 130 * scale) 2 else 1)
        setTextViewText(R.id.hero_sub, heroLine(next, last))
        ink(R.id.hero_sub, "sub")
        countdown(next)
        visible(R.id.hero_count, plan.unwatched > 0 && inside >= 108 * scale)
        setTextViewText(R.id.hero_count, word("behind", "n" to plan.unwatched))
        ink(R.id.hero_count, "accent")
        setOnClickPendingIntent(R.id.hero, ReminderWidget.open(context, show.id))
    }

    private fun heroLine(next: ComingRow?, last: ReadyRow?, narrow: Boolean = false): String = when {
        next != null -> join(moment(next.airing), episode(next.airing))
        last != null -> readyLine(last, narrow)
        else -> moment(plan!!.coming.first().airing)
    }

    /** Runs by itself within a day; before that only the number of days matters. */
    private fun RemoteViews.countdown(next: ComingRow?) {
        val wait = next?.let { it.airing.at - now }
        val soon = wait != null && wait < DAY
        visible(R.id.hero_clock, soon)
        visible(R.id.hero_days, wait != null && !soon)
        if (wait == null) return
        if (soon) {
            setChronometerCountDown(R.id.hero_clock, true)
            setChronometer(R.id.hero_clock, SystemClock.elapsedRealtime() + wait, "%s", true)
            ink(R.id.hero_clock, "accent")
        } else {
            val days = ChronoUnit.DAYS.between(today, WidgetPlanner.day(next.airing.at, zone, cutoff))
            setTextViewText(R.id.hero_days, if (days == 1L) word("tomorrow") else word("days", "n" to days))
            ink(R.id.hero_days, "accent")
        }
    }

    private fun row(row: ReadyRow, narrow: Boolean): () -> RemoteViews = {
        RemoteViews(context.packageName, R.layout.widget_row).apply {
            cover(R.id.row_cover, row.show.cover, narrow)
            setTextViewText(R.id.row_title, row.show.title)
            ink(R.id.row_title, if (row.done) "sub" else "fg")
            setTextViewText(R.id.row_sub, readyLine(row, narrow))
            val fresh = !row.done && row.airedAt > 0 && WidgetPlanner.day(row.airedAt, zone, cutoff) == today
            ink(R.id.row_sub, if (fresh) "accent" else "sub")
            visible(R.id.row_time, false)
            visible(R.id.row_check, true)
            image(R.id.row_ring, if (row.done) R.drawable.widget_disc else R.drawable.widget_ring, "accent")
            visible(R.id.row_tick, row.done)
            if (row.done) image(R.id.row_tick, R.drawable.widget_check, "onAccent")
            val to = if (row.done) row.watched - 1 else row.watched + 1
            setContentDescription(R.id.row_check, if (row.done) word("undo") else word("mark", "n" to to))
            setOnClickPendingIntent(R.id.row_check, ReminderWidget.tick(context, row.show.id, to))
            setOnClickPendingIntent(R.id.row_open, ReminderWidget.open(context, row.show.id))
        }
    }

    private fun row(row: ComingRow, narrow: Boolean): () -> RemoteViews = {
        RemoteViews(context.packageName, R.layout.widget_row).apply {
            cover(R.id.row_cover, row.show.cover, narrow)
            setTextViewText(R.id.row_title, row.show.title)
            ink(R.id.row_title, "fg")
            val text = episode(row.airing)
            setTextViewText(R.id.row_sub, if (narrow || text.isEmpty()) join(moment(row.airing), text) else text)
            ink(R.id.row_sub, "sub")
            visible(R.id.row_time, !narrow && text.isNotEmpty())
            setTextViewText(R.id.row_time, moment(row.airing))
            ink(R.id.row_time, if (WidgetPlanner.day(row.airing.at, zone, cutoff) == today) "accent" else "sub")
            visible(R.id.row_check, false)
            setOnClickPendingIntent(R.id.row_open, ReminderWidget.open(context, row.show.id))
        }
    }

    private fun join(vararg parts: String) = parts.filter { it.isNotEmpty() }.joinToString(" · ")
    private fun weekday(day: Int) = snapshot?.optJSONArray("weekdays")?.optString(day - 1).orEmpty()

    private fun episode(airing: Airing) = when {
        airing.ep <= 0 -> ""
        airing.end > airing.ep -> word("episodes", "a" to airing.ep, "b" to airing.end)
        else -> word("episode", "n" to airing.ep)
    }

    /** "今天 25:30", "周三 22:00" or "1/7 22:00". */
    private fun moment(airing: Airing): String {
        val time = if (airing.dayOnly) word("unknown") else WidgetPlanner.clock(airing.at, zone, cutoff)
        return "${date(airing.at)} $time"
    }

    private fun date(at: Long): String {
        val day = WidgetPlanner.day(at, zone, cutoff)
        return when (ChronoUnit.DAYS.between(today, day)) {
            -1L -> word("yesterday")
            0L -> word("today")
            1L -> word("tomorrow")
            in 2L..6L -> weekday(day.dayOfWeek.value)
            else -> "${day.monthValue}/${day.dayOfMonth}"
        }
    }

    private fun readyLine(row: ReadyRow, narrow: Boolean) = when {
        narrow -> if (row.done) word("done") else if (row.left > 1) word("more", "n" to row.left) else word("episode", "n" to row.watched + 1)
        row.done -> join(word("done"), word("episode", "n" to row.watched))
        row.left > 1 -> join(word("episode", "n" to row.watched + 1), word("more", "n" to row.left))
        row.airedAt > 0 -> join(word("episode", "n" to row.watched + 1), "${date(row.airedAt)} ${WidgetPlanner.clock(row.airedAt, zone, cutoff)}")
        else -> word("episode", "n" to row.watched + 1)
    }

    private fun RemoteViews.visible(view: Int, shown: Boolean) = setViewVisibility(view, if (shown) View.VISIBLE else View.GONE)

    private fun RemoteViews.paint(view: Int, method: String, color: String) {
        val day = light[color] ?: Color.GRAY
        val other = dark[color] ?: day
        if (follows && Build.VERSION.SDK_INT >= 31) setColorInt(view, method, day, other)
        else setInt(view, method, if (follows && night) other else day)
    }

    private fun RemoteViews.ink(view: Int, color: String) = paint(view, "setTextColor", color)

    /** Picture and colour always go together: Xiaomi's home screen shares a picture between views, and with it the last colour. */
    private fun RemoteViews.image(view: Int, picture: Int, color: String) {
        setImageViewResource(view, picture)
        paint(view, "setColorFilter", color)
    }

    private fun RemoteViews.cover(view: Int, url: String?, hidden: Boolean) {
        visible(view, !hidden)
        if (hidden) return
        val picture = url?.let { covers.getOrPut(it) { if (covers.size < 40) load(it) else null } }
        if (picture == null) {
            image(view, R.drawable.widget_round_6, "card")
        } else {
            setImageViewBitmap(view, picture)
            setInt(view, "setColorFilter", Color.TRANSPARENT)
        }
    }

    /** A cover the app has already downloaded (see covers.rs), cut to size with round corners. */
    private fun load(url: String): Bitmap? = runCatching {
        val name = MessageDigest.getInstance("SHA-256").digest(url.toByteArray()).joinToString("") { "%02x".format(it) }
        val file = File(File(context.cacheDir, "covers"), name).takeIf { it.isFile } ?: return null
        val width = (32 * density).toInt()
        val height = (43 * density).toInt()
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= width && bounds.outHeight / (sample * 2) >= height) sample *= 2
        val source = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        val zoom = maxOf(width / source.width.toFloat(), height / source.height.toFloat())
        val shader = BitmapShader(source, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
            setLocalMatrix(Matrix().apply {
                setScale(zoom, zoom)
                postTranslate((width - source.width * zoom) / 2, (height - source.height * zoom) / 2)
            })
        }
        Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply { this.shader = shader }
            Canvas(it).drawRoundRect(0f, 0f, width.toFloat(), height.toFloat(), 5 * density, 5 * density, paint)
        }
    }.getOrNull()
}
